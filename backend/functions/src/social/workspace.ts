/**
 * Whose desk this is.
 *
 * Velocity Studio sells the desk to other businesses, so every document and
 * file the desk keeps belongs to one workspace. Velocity's own desk is the
 * **house** workspace and keeps exactly the paths it always had — no migration
 * of a live desk with a 157k account on it — and every other workspace lives
 * under `workspaces/{id}/`.
 *
 * The workspace rides in AsyncLocalStorage, set once where a request or a
 * scheduled pass begins (`deskCall`, `forEachWorkspace`), so the pipeline reads
 * its own documents through `sdb` and `wsPath` without a workspace id threaded
 * through forty signatures. Code outside a scope is the house, which is what
 * every caller was before this file existed.
 *
 * Shared on purpose, never scoped: the Meta app (`system/socialMetaApp`), the
 * OAuth hand-off states, the Pixabay search cache and the starter music.
 */
import { onCall, HttpsError, type CallableOptions, type CallableRequest } from '../lib/sessionCallable';
import { logger } from 'firebase-functions';

import { overBudget, warmAi } from '../ai/config';
import { letIn } from '../ai/fiveHours';
import { db } from '../lib/firebase';
import { isDocId, requireAuth } from '../lib/guards';
import { wake } from '../lib/jobSleep';
import { canUse, refusal, type Needs, type Workspace } from '../studio/plans';
import { creditDue, spendCreditDay } from '../studio/credits';
import { forReader, isEngineError, modelReady } from './engine';
import { refuseContent } from './safeContent';
import { HOUSE, currentWorkspace, scope, type Asked } from './scope';

export { HOUSE, currentWorkspace, isHouse, workspaceBrand } from './scope';

/** A desk path for the current workspace: unchanged in the house, under `workspaces/{id}/` otherwise. */
export function wsPath(path: string): string {
  const wid = currentWorkspace();
  return wid === HOUSE ? path : `workspaces/${wid}/${path}`;
}

/** `db.doc` / `db.collection` for the current workspace's own documents. */
export const sdb = {
  doc: (path: string) => db.doc(wsPath(path)),
  collection: (path: string) => db.collection(wsPath(path)),
};

export const workspaceRef = (wid: string) => db.doc(`workspaces/${wid}`);

/** Run `fn` as workspace `wid`; `asked` when a person asked for it. */
export async function inWorkspace<T>(wid: string, fn: () => Promise<T>, asked?: Asked): Promise<T> {
  // Its keys and this month's AI spend, so the engine's sync checks see them.
  await warmAi(wid);
  if (wid === HOUSE) return scope.run({ wid, brand: null }, fn);
  const ws = (await workspaceRef(wid).get()).data() as Workspace | undefined;
  if (!ws || ws.deleting) throw new HttpsError('not-found', 'That Vexa workspace no longer exists.');
  return scope.run({ wid, brand: ws.brand, asked }, fn);
}

/**
 * Who is calling, and which workspace they act on — or refuse.
 *
 * A Velocity admin acts on the house desk. Anyone else acts only on the
 * workspace in their `ws` claim (set by the backend when they sign up), and only
 * for what their plan includes, and only while the trial or a paid month runs.
 */
async function ownedDesk(req: CallableRequest): Promise<{ wid: string; ws?: Workspace }> {
  const ctx = requireAuth(req);
  const wid = ctx.token.ws;
  if (ctx.role === 'admin' && wid === undefined) return { wid: HOUSE };
  if (typeof wid !== 'string' || !isDocId(wid) || wid === HOUSE) {
    // Read on a phone as much as in a browser: an app customer has no /studio
    // to go to, and a reviewer who sees a URL here reads the app as broken.
    throw new HttpsError('permission-denied', 'Your Vexa workspace is not open yet. Start your free day on the Subscription screen and this works straight away — nothing is charged and no card is asked for.');
  }
  const ws = (await workspaceRef(wid).get()).data() as Workspace | undefined;
  if (!ws || ws.deleting || ws.ownerUid !== ctx.uid) throw new HttpsError('permission-denied', 'This workspace is not yours.');
  return { wid, ws };
}

/** Read or disconnect accounts even when the model is offline or a subscription expired. */
export function accountCall<T>(handler: Handler<T>, options: Pick<CallableOptions, 'memory' | 'timeoutSeconds'> = {}) {
  return onCall({ invoker: 'public', ...options }, async (req) => {
    const { wid, ws } = await ownedDesk(req);
    return scope.run({ wid, brand: ws?.brand ?? null }, () => handler(req));
  });
}

export async function deskWorkspace(req: CallableRequest, need: Needs, asks = false): Promise<string> {
  const owned = await ownedDesk(req);
  await refuseUnsafe(req);
  const { wid } = owned;
  if (wid === HOUSE) return wid;
  let ws = owned.ws!;
  await warmAi(wid);
  // A plan run out, or a month's AI used up, with credits left: today goes on credit now, not at the next sweep.
  if (creditDue(ws, Date.now(), overBudget(wid)) && (await spendCreditDay(wid))) {
    ws = (await workspaceRef(wid).get()).data() as Workspace;
  }
  const no = refusal(ws, need, Date.now());
  if (no) throw new HttpsError('failed-precondition', no);
  // The key-free local engine only knows Velocity; a customer's desk needs a model.
  if (!modelReady(wid, asks)) {
    throw new HttpsError(
      'unavailable',
      !asks && overBudget(wid)
        ? 'This month’s work allowance for your workspace is used up. Buy credits on the Billing page to carry on today — or it starts again on the 1st.'
        : 'Vexa is offline for a moment. Try again shortly.',
    );
  }
  return wid;
}

/** Not a request of theirs: the page she has before her and what she did on it, a file's name, a list they bring in, and what they want left out. */
const NOT_ASKED = new Set(['page', 'steps', 'name', 'lines', 'rows', 'csv', 'avoid']);
/** Every piece of text in there that a person, or Vexa, wrote. */
export const wordsIn = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => (NOT_ASKED.has(k) ? [] : wordsIn(x))) : [];

/**
 * What Vexa must not write is refused before anything is thought about, kept or paid for, on every screen that takes their
 * words. The request is on record.
 * shortcut: the first 60,000 letters are read; raise it when a screen takes more than that.
 */
export async function refuseUnsafe(req: CallableRequest): Promise<void> {
  const { uid } = requireAuth(req);
  // Forty letters without a space are a key, a link or a file's address.
  const text = wordsIn(req.data).join('\n').slice(0, 60_000).replace(/\S{40,}/g, ' ');
  const no = refuseContent(text);
  if (!no) return;
  logger.warn('vexa: a prompt was refused', { uid, rule: no.rule });
  const refusals = db.collection(`studioUsers/${uid}/refusals`);
  // The phone sends a request again under the same id: one row, not two.
  const id = (req.data as { requestId?: unknown }).requestId;
  await (isDocId(id) ? refusals.doc(id) : refusals.doc()).set({ rule: no.rule, atMs: Date.now(), text: text.slice(0, 500), where: process.env.K_SERVICE ?? 'desk' });
  throw new HttpsError('invalid-argument', no.told);
}

type Handler<T> = (req: CallableRequest) => Promise<T>;
/**
 * `asks` marks what a person asks Vexa for and she has to think about, with what it usually costs, USD of AI. It is counted
 * on their five hours, and refused once those are used up (`ai/fiveHours.ts`). Whatever approves, connects, stops or saves
 * something has none, so it works at any hour.
 */
type DeskOptions = CallableOptions & { asks?: number };

/**
 * `onCall` for the desk: checks the caller's plan for `need`, then runs the
 * handler inside their workspace. Handlers only need `requireAuth` for the uid.
 */
export function deskCall<T>(need: Needs, handler: Handler<T>): ReturnType<typeof onCall>;
export function deskCall<T>(need: Needs, opts: DeskOptions, handler: Handler<T>): ReturnType<typeof onCall>;
export function deskCall<T>(need: Needs, a: DeskOptions | Handler<T>, b?: Handler<T>): ReturnType<typeof onCall> {
  const [{ asks, ...opts }, handler] = typeof a === 'function' ? [{} as DeskOptions, a] : [a, b as Handler<T>];
  return onCall(opts, async (req) => {
    const wid = await deskWorkspace(req, need, Boolean(asks));
    // Somebody is working in the desk: its sleeping jobs must be running.
    await wake('desk');
    const asked = asks ? await letIn(wid, asks) : undefined;
    return inWorkspace(wid, async () => {
      try {
        return await handler(req);
      } catch (e) {
        const told = forReader(e);
        // Let through, it would reach them as a bare "INTERNAL".
        throw isEngineError(told) ? new HttpsError('unavailable', told.message.slice(0, 300)) : told;
      }
    }, asked);
  });
}

/** The customer workspaces a scheduler should visit for `need` right now. */
export async function liveWorkspaces(need: Needs, nowMs = Date.now()): Promise<string[]> {
  const snap = await db.collection('workspaces').where('accessUntilMs', '>', nowMs).get();
  return snap.docs.filter((d) => canUse(d.data() as Workspace, need, nowMs)).map((d) => d.id);
}

/**
 * Run a scheduled job once per workspace: the house first, then every customer
 * whose plan covers `need`. One workspace failing never stops the rest.
 */
// shortcut: workspaces run one after another inside one invocation; past ~20 live customers per job, fan out through a job queue.
export async function forEachWorkspace(need: Needs, fn: () => Promise<void>): Promise<void> {
  const others = await liveWorkspaces(need).catch(() => []);
  for (const wid of [HOUSE, ...others]) {
    try {
      // The key-free local engine only knows Velocity: a customer with no model
      // left (none configured, or this month's allowance spent) waits.
      await inWorkspace(wid, async () => (wid === HOUSE || modelReady() ? fn() : undefined));
    } catch (e) {
      logger.error('studio: a workspace job failed', { wid, error: (e as Error).message });
    }
  }
}
