/**
 * Five hours at a time, the way Claude has it.
 *
 * What a customer asks Vexa to do is counted in windows of five hours. The
 * first thing asked starts one. When it is used up she pauses until the five
 * hours are over — unless there is a credit, which carries on where it ends.
 *
 * Only asking is held back (`deskCall`'s `asks`). The calendar, the replies and
 * every sweep have a month of their own (`config.ts`), so nobody's daily post
 * waits because they talked to her all afternoon.
 *
 * What a window holds is worked out when it starts, from what the month has
 * left for asking: somebody who asks a lot has smaller windows, not an empty
 * last week.
 *
 * It is kept in `aiUsage/now_{workspace}`, in real dollars, so like the rest of
 * the meter only an admin can read it. A customer is shown a percentage and a
 * time.
 */
import { HttpsError } from '../lib/sessionCallable';
import { db, FieldValue } from '../lib/firebase';
import type { Asked } from '../social/scope';
import { CREDIT_DAY_AI_USD, CREDIT_DAY_USD } from '../studio/plans';
import { askedMonth, dayOfMonth, fiveHoursPath, monthDays, monthKey, noteExtra, usageId } from './config';

const HOUR_MS = 3_600_000;
export const WINDOW_MS = 5 * HOUR_MS;
/** The most and the least a window holds, as parts of the month's asking: a busy afternoon, and a job or two. */
const MOST = 0.06;
const LEAST = 0.008;
/** The month's asking opens evenly, hour by hour, and this many days ahead, so that a month starts with room. */
const AHEAD_DAYS = 4;

interface Window {
  startedAtMs: number;
  /** What it holds of the plan, USD. */
  capUsd: number;
  /** What credits added to it, USD. */
  creditUsd: number;
  usd: number;
}

/** What a window that starts now holds of the plan, once `usedUsd` of the month's `shareUsd` is gone. Pure. */
export function windowUsd(shareUsd: number, usedUsd: number, nowMs: number): number {
  const pkt = new Date(nowMs + 5 * HOUR_MS);
  const passed = (pkt.getTime() - Date.UTC(pkt.getUTCFullYear(), pkt.getUTCMonth(), 1)) / 86_400_000;
  const open = shareUsd * Math.min(1, (passed + AHEAD_DAYS) / monthDays(nowMs).days) - usedUsd;
  return Math.max(0, Math.min(shareUsd - usedUsd, Math.max(shareUsd * LEAST, Math.min(shareUsd * MOST, open))));
}

/** The first moment from `fromMs` on at which a new window holds `needUsd`: a big job can take longer than five hours to fit again. Pure. */
export function fitsAtMs(fromMs: number, shareUsd: number, usedUsd: number, needUsd: number, nowMs = fromMs): number {
  const month = monthKey(nowMs);
  let at = fromMs;
  while (windowUsd(shareUsd, monthKey(at) === month ? usedUsd : 0, at) < needUsd) at += HOUR_MS;
  return at;
}

const leftOf = (w: Window) => w.capUsd + w.creditUsd - w.usd;
const runs = (w: Window | undefined, nowMs: number): w is Window => Boolean(w && nowMs < w.startedAtMs + WINDOW_MS);
const askedOf = (w: Window): Asked => ({ holdsUsd: w.capUsd + w.creditUsd, leftUsd: leftOf(w), endsAtMs: w.startedAtMs + WINDOW_MS });

/** "2 h 15 min", the same in every time zone. */
function inWords(ms: number): string {
  const min = Math.max(1, Math.ceil(ms / 60_000));
  if (min >= 48 * 60) return `${Math.round(min / 1440)} days`;
  return [min >= 60 ? `${Math.floor(min / 60)} h` : '', min % 60 ? `${min % 60} min` : ''].filter(Boolean).join(' ');
}

/**
 * Let in one thing a person asks for, or refuse it and say when it fits again.
 * `costUsd` is what it usually costs. It is let in while half of that is left,
 * and is then finished, so a reel is never begun on the last cent.
 * Undefined where nobody counts: Velocity's own desk, and a month with no cap.
 */
export async function letIn(wid: string, costUsd: number, nowMs = Date.now()): Promise<Asked | undefined> {
  const { shareUsd, extraUsd, usedUsd } = askedMonth(wid, nowMs);
  if (shareUsd <= 0) return undefined;
  // Never more than a full window, or it would never fit into a small month.
  const need = Math.min(costUsd / 2, shareUsd * MOST);
  const ref = db.doc(fiveHoursPath(wid));
  const seen = (await ref.get()).data() as Window | undefined;
  if (runs(seen, nowMs) && leftOf(seen) >= need) return askedOf(seen);

  const month = monthKey(nowMs);
  const wsRef = db.doc(`workspaces/${wid}`);
  const door = await db.runTransaction(async (tx) => {
    const [row, ws] = await tx.getAll(ref, wsRef);
    const had = row.data() as Window | undefined;
    // What a credit has left comes along into a new window. All else that credits added this month is used.
    const over = had ? Math.max(0, Math.min(had.creditUsd, leftOf(had))) : 0;
    const ofPlan = usedUsd - Math.max(0, extraUsd - over);
    let win: Window = runs(had, nowMs) ? had : { startedAtMs: nowMs, capUsd: windowUsd(shareUsd, ofPlan, nowMs), creditUsd: over, usd: 0 };
    // Bought last month and not used up: it is this month's as well.
    let addUsd = had && monthKey(had.startedAtMs) !== month && !runs(had, nowMs) ? over : 0;
    let creditsLeft: number | undefined;
    if (leftOf(win) < need) {
      const credits = Number(ws.get('creditDays') ?? 0);
      // Nothing is written: five hours do not start with a refusal.
      if (!(credits >= 1)) return { fitsAtMs: fitsAtMs(runs(had, nowMs) ? had.startedAtMs + WINDOW_MS : nowMs, shareUsd, ofPlan, need, nowMs) };
      creditsLeft = credits - 1;
      addUsd += CREDIT_DAY_AI_USD;
      win = { ...win, creditUsd: win.creditUsd + CREDIT_DAY_AI_USD };
      tx.update(wsRef, { creditDays: creditsLeft });
      // The customer's own record: what they see spent, never what it cost.
      tx.set(wsRef.collection('creditLog').doc(), { atMs: nowMs, day: `${month}-${dayOfMonth(nowMs)}`, days: -1, usd: -CREDIT_DAY_USD, why: 'asked' });
    }
    if (addUsd > 0) {
      const add = FieldValue.increment(addUsd);
      const opened = creditsLeft === undefined ? {} : { creditDays: FieldValue.increment(1) };
      tx.set(db.doc(`aiUsage/${usageId(wid, month)}`), { month, wid, extraUsd: add, askedExtraUsd: add, ...opened, updatedAtMs: nowMs }, { merge: true });
    }
    tx.set(ref, { wid, startedAtMs: win.startedAtMs, capUsd: win.capUsd, creditUsd: win.creditUsd, usd: win.usd, updatedAtMs: nowMs });
    return { win, creditsLeft, addUsd };
  });
  if (!door.win) {
    throw new HttpsError(
      'resource-exhausted',
      `That is more than Vexa has left for these five hours. She can do it in ${inWords(door.fitsAtMs - nowMs)}, or now with credits from the Billing page. Your daily posts and replies go on.`,
      { fitsAtMs: door.fitsAtMs },
    );
  }
  noteExtra(wid, door.addUsd, true);
  return { ...askedOf(door.win), creditsLeft: door.creditsLeft };
}

/** What a customer is shown of their five hours. Never a dollar of real cost. */
export const sessionOf = ({ holdsUsd, leftUsd, endsAtMs, creditsLeft }: Asked) => ({
  usedPct: Math.max(0, Math.min(100, Math.round((1 - leftUsd / holdsUsd) * 100))),
  endsAtMs,
  // Only when one was just opened, so that it is not a surprise.
  ...(creditsLeft === undefined ? {} : { creditsLeft }),
});

/** The five hours that run now, as a customer is shown them. Null when none do. */
export async function sessionNow(wid: string, nowMs = Date.now()): Promise<ReturnType<typeof sessionOf> | null> {
  const win = (await db.doc(fiveHoursPath(wid)).get()).data() as Window | undefined;
  return runs(win, nowMs) ? sessionOf(askedOf(win)) : null;
}
