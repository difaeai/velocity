/**
 * The Gemini keys and the monthly AI budgets, as an admin sets them on
 * Manage social → AI keys & usage.
 *
 * Three key slots, because three kinds of spend want three bills:
 *  - `house` — Velocity's own desk, support desk and sales agent.
 *  - `customers` — every Velocity Studio workspace. A key in its own Google
 *    project is a bill that is only customers, which is the number a price is
 *    set against. Empty means customers use the house key.
 *  - `voice` — the phone helpline and the AI calling agents (Gemini Live).
 *
 * A key typed in the console is sealed with `SOCIAL_TOKEN_KEY` under
 * `system/aiKeys/secret/credentials` — a path no client rule opens — and beats
 * the deploy secrets (`GEMINI_KEY_RESEARCH`, `GEMINI_LIVE_KEY`), which stay as
 * the fallback so a console with nothing typed in works exactly as before.
 *
 * Budgets are USD a month (Pakistan months), per workspace. Spent → Gemini sits
 * out for that workspace until the 1st and the engine falls through to the free
 * model or the local writer, so the desk slows down rather than the bill
 * running on. 0 means no cap.
 *
 * A customer's month is two parts that never touch each other: what the person
 * asks for, let in five hours at a time (`fiveHours.ts`), and what the desk does
 * by itself, which is what the checks here are about.
 *
 * Everything the engine asks here is synchronous (`modelReady()` is), so the
 * async part is `warmAi()`, which `inWorkspace` runs on the way in. Cached a
 * minute per instance: a new key or budget reaches every instance within one.
 */
import { logger } from 'firebase-functions';

import { db } from '../lib/firebase';
import { open, type SealedSecret } from '../social/secrets';
import { HOUSE, askedNow, currentWorkspace } from '../social/scope';
import { PLANS, type PlanId } from '../studio/plans';

export type KeySlot = 'house' | 'customers' | 'voice';
export const KEY_SLOTS: readonly KeySlot[] = ['house', 'customers', 'voice'];

/** Admin-readable: budgets and each slot's status. Never a key. */
export const AI_CONFIG = 'adminConfig/aiKeys';
/** The sealed keys. No rule opens it to a client. */
export const AI_SECRET = 'system/aiKeys/secret/credentials';

export interface AiBudgets {
  /** Velocity's own desk, USD a month. 0 = no cap. */
  houseUsd: number;
  /** Every customer workspace without its own figure. */
  customerUsd: number;
  /** One customer's own figure, by workspace id. */
  perWorkspace: Record<string, number>;
}

/**
 * A customer's month is their plan's `aiUsd` (Content $3, Meta Ad Expert $5).
 * `customerUsd` is only what a customer gets while their plan cannot be read.
 * The house is uncapped until an admin says otherwise.
 */
export const DEFAULT_BUDGETS: AiBudgets = { houseUsd: 0, customerUsd: 3, perWorkspace: {} };

/** The Pakistan month a moment falls in, `YYYY-MM`. */
export const monthKey = (ms = Date.now()): string => new Date(ms + 5 * 3600_000).toISOString().slice(0, 7);
/** The day of that month, `DD`. */
export const dayOfMonth = (ms = Date.now()): string => new Date(ms + 5 * 3600_000).toISOString().slice(8, 10);
/** One workspace's month of AI spend lives at `aiUsage/{id}`. */
export const usageId = (wid: string, month = monthKey()): string => `${month}_${wid}`;
/** The five hours a customer's asking is counted in right now (`fiveHours.ts`). It has no `month`, so no page counts it as one. */
export const fiveHoursPath = (wid: string): string => `aiUsage/now_${wid}`;

const TTL_MS = 60_000;

let loaded: { keys: Partial<Record<KeySlot, string>>; budgets: AiBudgets; atMs: number } | null = null;
/** One workspace's month: what is spent and what credits added, each with the part of it that was asked for, and the plan. */
interface Month {
  usd: number;
  askedUsd: number;
  extraUsd: number;
  askedExtraUsd: number;
  plan?: PlanId;
  month: string;
  atMs: number;
}
const spent = new Map<string, Month>();

const env = (name: string): string => (process.env[name] ?? '').trim();

/** Keys and budgets, at most a minute old. Never throws: a failed read keeps what was there. */
export async function loadAi(force = false): Promise<void> {
  if (!force && loaded && Date.now() - loaded.atMs < TTL_MS) return;
  try {
    const [pub, sec] = await Promise.all([db.doc(AI_CONFIG).get(), db.doc(AI_SECRET).get()]);
    const sealed = (sec.data() ?? {}) as Partial<Record<KeySlot, SealedSecret>>;
    const keys: Partial<Record<KeySlot, string>> = {};
    for (const slot of KEY_SLOTS) {
      const box = sealed[slot];
      if (!box) continue;
      try {
        keys[slot] = open(box);
      } catch (e) {
        logger.error('ai: a stored key could not be opened', { slot, error: (e as Error).message });
      }
    }
    const stored = (pub.data()?.budgets ?? {}) as Partial<AiBudgets>;
    loaded = {
      keys,
      budgets: { ...DEFAULT_BUDGETS, ...stored, perWorkspace: { ...(stored.perWorkspace ?? {}) } },
      atMs: Date.now(),
    };
  } catch (e) {
    logger.warn('ai: could not read the key settings; using what this instance had', { error: (e as Error).message });
    loaded = { keys: loaded?.keys ?? {}, budgets: loaded?.budgets ?? DEFAULT_BUDGETS, atMs: Date.now() };
  }
}

/** This month's spend for one workspace, and its plan, at most a minute old. */
async function warmSpend(wid: string): Promise<void> {
  const month = monthKey();
  const have = spent.get(wid);
  if (have && have.month === month && Date.now() - have.atMs < TTL_MS) return;
  try {
    const [row, ws] = await Promise.all([
      db.doc(`aiUsage/${usageId(wid, month)}`).get(),
      wid === HOUSE ? null : db.doc(`workspaces/${wid}`).get(),
    ]);
    const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const plan = ws?.get('plan') as PlanId | undefined;
    spent.set(wid, {
      // What counts against the month: everything but what is paid for apart (AI calls).
      usd: allowanceUsd(row.data()),
      askedUsd: num(row.get('askedUsd') ?? 0),
      extraUsd: num(row.get('extraUsd') ?? 0),
      askedExtraUsd: num(row.get('askedExtraUsd') ?? 0),
      plan: plan && PLANS[plan] ? plan : undefined,
      month,
      atMs: Date.now(),
    });
  } catch (e) {
    logger.warn('ai: could not read this month’s spend', { wid, error: (e as Error).message });
  }
}

/** Everything the sync checks below need, for `wid`. Never throws. */
export async function warmAi(wid: string = currentWorkspace()): Promise<void> {
  await Promise.all([loadAi(), warmSpend(wid)]);
}

/** This month's cached row for `wid`, or a blank one that keeps the known plan. */
function thisMonth(wid: string, month = monthKey()): Month {
  const have = spent.get(wid);
  return have && have.month === month ? have : { usd: 0, askedUsd: 0, extraUsd: 0, askedExtraUsd: 0, plan: have?.plan, month, atMs: 0 };
}

/** Count a call against the cached spend at once, so a cap bites before the next read. */
export function noteSpend(wid: string, usd: number, asked = false): void {
  const have = thisMonth(wid);
  spent.set(wid, { ...have, usd: have.usd + usd, askedUsd: have.askedUsd + (asked ? usd : 0) });
}

/** Count a credit's AI dollars at once, so the work resumes before the next read. */
export function noteExtra(wid: string, usd: number, asked = false): void {
  const have = thisMonth(wid);
  spent.set(wid, { ...have, extraUsd: have.extraUsd + usd, askedExtraUsd: have.askedExtraUsd + (asked ? usd : 0) });
}

export function budgets(): AiBudgets {
  return loaded?.budgets ?? DEFAULT_BUDGETS;
}

/**
 * One workspace's own month before credits, USD; 0 = none: an admin's figure
 * for it, else its plan's allowance, else the fallback. Pure over its inputs.
 */
export function baseBudget(wid: string, b: AiBudgets = budgets(), plan: PlanId | undefined = thisMonth(wid).plan): number {
  if (wid === HOUSE) return b.houseUsd;
  return b.perWorkspace[wid] ?? (plan ? PLANS[plan].aiUsd : b.customerUsd);
}

/** The monthly cap, USD; 0 = none: the base plus the credits spent this month. Pure over its inputs. */
export function budgetFor(
  wid: string,
  b: AiBudgets = budgets(),
  plan: PlanId | undefined = thisMonth(wid).plan,
  extraUsd = wid === HOUSE ? 0 : thisMonth(wid).extraUsd,
): number {
  const base = baseBudget(wid, b, plan);
  return base > 0 ? base + extraUsd : 0;
}

/**
 * What of a customer's month is for what they ask, USD: their plan's part of the cap, what credits added to it, and what
 * is used. `shareUsd` is 0 where nobody counts: Velocity's own desk, and a workspace without a cap.
 */
export function askedMonth(wid: string, nowMs = Date.now()): { shareUsd: number; extraUsd: number; usedUsd: number } {
  const have = thisMonth(wid, monthKey(nowMs));
  const { aiUsd, askedUsd } = PLANS[have.plan ?? 'content'];
  return { shareUsd: wid === HOUSE ? 0 : (baseBudget(wid) * askedUsd) / aiUsd, extraUsd: have.askedExtraUsd, usedUsd: have.askedUsd };
}

/** The desk's own month, USD: its cap before credits, what credits added, and what the work that runs by itself has spent. */
function ownMonth(wid: string, nowMs = Date.now()): { baseUsd: number; extraUsd: number; usedUsd: number } {
  const have = thisMonth(wid, monthKey(nowMs));
  return {
    baseUsd: baseBudget(wid) - askedMonth(wid, nowMs).shareUsd,
    extraUsd: wid === HOUSE ? 0 : have.extraUsd - have.askedExtraUsd,
    usedUsd: have.usd - have.askedUsd,
  };
}

/** What is left of the desk's own month, USD; Infinity when it is uncapped. */
function ownLeft(wid: string, nowMs = Date.now()): number {
  const own = ownMonth(wid, nowMs);
  return own.baseUsd > 0 ? own.baseUsd + own.extraUsd - own.usedUsd : Number.POSITIVE_INFINITY;
}

/** A month's usage row as it counts against the allowance: the meter total less what is paid apart. Pure. */
export function allowanceUsd(row: { usd?: unknown; apartUsd?: unknown } | undefined): number {
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return Math.max(0, num(row?.usd) - num(row?.apartUsd));
}

/**
 * Held back from every cap: the dearest single thing the desk does (a grounded
 * read, a picture) costs a few cents, and the spend each instance sees can be a
 * minute old. Stopping this far short means the month's figure is a ceiling the
 * bill never crosses, not a line it crosses by one call.
 */
export const CAP_RESERVE_USD = 0.1;

/**
 * True when the desk has spent its own month — or is close enough that the next call could cross it. Never for something
 * a person asked for: that was let in at the door (`fiveHours.ts`), and what is let in is finished.
 */
export function overBudget(wid: string = currentWorkspace()): boolean {
  return !askedNow() && ownLeft(wid) <= CAP_RESERVE_USD;
}

/**
 * What a day of the calendar costs to write, USD: a piece, its story, the
 * morning read and the replies, rounded up from what was measured.
 */
export const WRITING_DAY_USD = 0.08;

/**
 * Whether the desk's own month still covers the writing of every day left in it
 * once `more` is spent. A post every day is what the customer pays for, so it
 * comes first: a picture is drawn only while this holds (after that it is a
 * stock photo), and while it holds no day's piece is held back.
 */
export function calendarSafe(more = 0, wid: string = currentWorkspace(), nowMs = Date.now()): boolean {
  const { day, days } = monthDays(nowMs);
  return ownLeft(wid, nowMs) - CAP_RESERVE_USD - more >= WRITING_DAY_USD * (days - day + 1);
}

/**
 * The share of the desk's own month a batch of content may use. The rest is kept for
 * the month's management — comment replies, a change asked for — so making the
 * calendar never leaves the desk unable to answer anyone.
 */
export const BATCH_SHARE = 0.85;

/** Whether the desk may go on making the calendar ahead now. Always, when uncapped. */
export function batchAllows(wid: string = currentWorkspace()): boolean {
  const own = ownMonth(wid);
  return own.baseUsd <= 0 || own.usedUsd < (own.baseUsd + own.extraUsd) * BATCH_SHARE;
}

/** The Pakistan day of the month, and how many days that month has. */
export function monthDays(ms = Date.now()): { day: number; days: number } {
  const pkt = new Date(ms + 5 * 3600_000);
  return { day: pkt.getUTCDate(), days: new Date(Date.UTC(pkt.getUTCFullYear(), pkt.getUTCMonth() + 1, 0)).getUTCDate() };
}

/**
 * A month's budget spread evenly: by day d of D, at most budget × d / D may be
 * spent, so the content lasts the whole month instead of running out in week
 * three. Unused days carry forward. Credit days' dollars (`extraUsd`) were
 * bought for today, so they are not spread. No budget, no pacing. Pure.
 */
export function withinPace(spentUsd: number, capUsd: number, nowMs: number, extraUsd = 0): boolean {
  if (capUsd <= 0) return true;
  const { day, days } = monthDays(nowMs);
  return spentUsd < (capUsd * day) / days + extraUsd;
}

/** Whether the desk may make an automatic piece now, on this instance's cached spend. */
export function paceAllows(wid: string = currentWorkspace(), nowMs = Date.now()): boolean {
  const own = ownMonth(wid, nowMs);
  return withinPace(own.usedUsd, own.baseUsd, nowMs, own.extraUsd) || calendarSafe(0, wid, nowMs);
}

/** The slot a text call made now draws on. */
export function textSlot(): KeySlot {
  return currentWorkspace() === HOUSE ? 'house' : 'customers';
}

/**
 * The key for `slot`, with the deploy secrets behind the console's. Empty when
 * there is none at all.
 */
export function geminiKey(slot: KeySlot = textSlot()): string {
  const k = loaded?.keys ?? {};
  const house = k.house || env('GEMINI_KEY_RESEARCH');
  if (slot === 'voice') return k.voice || env('GEMINI_LIVE_KEY') || house;
  if (slot === 'customers') return k.customers || house;
  return house;
}

/** Where a slot's key comes from, for the console. */
export function keySource(slot: KeySlot): 'console' | 'deploy' | 'house' | 'missing' {
  const k = loaded?.keys ?? {};
  if (k[slot]) return 'console';
  if (slot === 'house') return env('GEMINI_KEY_RESEARCH') ? 'deploy' : 'missing';
  if (slot === 'voice' && env('GEMINI_LIVE_KEY')) return 'deploy';
  return geminiKey('house') ? 'house' : 'missing';
}

/** The last four characters, which is all the console ever shows of a key. */
export const last4 = (key: string): string => (key ? key.slice(-4) : '');

const notedAt = new Map<KeySlot, number>();

/**
 * Put a refusal that needs a person ("prepayment credits are depleted", a
 * revoked key) on the slot, where the console shows it. Ten minutes apart at
 * most per instance; never throws.
 */
export function noteKeyError(slot: KeySlot, message: string): void {
  const now = Date.now();
  if (now - (notedAt.get(slot) ?? 0) < 600_000) return;
  notedAt.set(slot, now);
  db.doc(AI_CONFIG)
    .set({ slots: { [slot]: { lastError: message.slice(0, 300), lastErrorAtMs: now } } }, { merge: true })
    .catch(() => undefined);
}

/** Tests only. */
export function resetAiCache(): void {
  loaded = null;
  spent.clear();
  notedAt.clear();
}
