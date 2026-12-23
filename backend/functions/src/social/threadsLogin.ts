/**
 * Connecting Threads.
 *
 * The desk has been able to *post* to Threads for a while — `platforms.ts`
 * holds the whole adapter: containers, carousels, comments, replies. What it
 * never had was a way in. The only route was pasting a long-lived token into
 * the console, which is fine for Velocity's own account and useless for a
 * customer, who has no idea what a long-lived token is. This file is the
 * sign-in.
 *
 * Threads is NOT Instagram with another name, and four differences decide
 * everything here:
 *
 * - **Its own app id and secret.** Meta's docs: *"When you create your app, it
 *   has 2 app IDs and app secrets. For Threads API implementation purposes,
 *   use the Threads app ID and its corresponding app secret."* So this flow
 *   does not touch `metaApp()` — the Facebook app id would be rejected.
 * - **Its own hosts.** `threads.com/oauth/authorize` and `graph.threads.com`,
 *   not `facebook.com` and not `graph.facebook.com`.
 * - **Plain scopes, no configuration.** The Instagram-only flow sends a
 *   `config_id` instead of a scope list (see `instagramLogin.ts`); Threads is
 *   the ordinary OAuth shape, so the scopes are here in the source.
 * - **Tokens expire.** 1 hour, then exchanged for 60 days, then refreshable —
 *   which is why this file has a cron and `instagramLogin.ts` does not. Meta:
 *   *"Tokens that have not been refreshed in 60 days expire and can no longer
 *   be refreshed."* A customer whose token dies has to sign in again, so the
 *   cron is the feature, not housekeeping.
 *
 * Before this can work for anybody but a tester, Meta has to approve the
 * scopes AND the app has to be published: *"For app users without a role on
 * your app to grant your app these permissions, each permission must first be
 * approved through the App Review process, and your app must be published."*
 * Until then the console still draws the button and a tester can finish it,
 * which is what app review wants to watch.
 */
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { HttpsError } from '../lib/sessionCallable';
import { logger } from 'firebase-functions';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

import { db, FieldValue, Timestamp } from '../lib/firebase';
import { requireAuth } from '../lib/guards';
import { connectVerifiedAccount, loadCredentials } from './accounts';
import { assertLive } from './approvals';
import { tokenVaultReady } from './secrets';
import { HOUSE, currentWorkspace, deskCall, inWorkspace, liveWorkspaces, sdb } from './workspace';

const AUTHORIZE = 'https://threads.com/oauth/authorize';
const GRAPH = 'https://graph.threads.com';

/** How long a long-lived Threads token lasts, straight from Meta's docs. */
const TOKEN_DAYS = 60;

/**
 * What the sign-in asks for — exactly the four the adapter in `platforms.ts`
 * actually calls, and not one more.
 *
 * `threads_basic` is required by Meta and cannot be removed. The other three
 * map one-to-one onto code that exists: `publishThreads`, `threadsComments`
 * (a GET, so `threads_read_replies`) and `threadsReply` (a POST, so
 * `threads_manage_replies`). Insights is deliberately absent: the adapter has
 * no insights call, and every extra permission is another thing app review
 * can reject.
 */
const SCOPES = ['threads_basic', 'threads_content_publish', 'threads_read_replies', 'threads_manage_replies'];

/** A started connection is finished in one sitting or not at all. */
const STATE_TTL_MS = 15 * 60_000;

const stateRef = (state: string) => db.doc(`socialOAuthStates/${state}`);

/**
 * The Threads app, from the environment only.
 *
 * `metaApp()` also reads a console-stored secret, because it predates the
 * deploy pipeline injecting one. Nothing here needs that: these two values are
 * set once per deployment beside `META_APP_ID`, and a half-configured pair is
 * treated as no pair at all rather than as a confusing auth failure later.
 */
export function threadsApp(): { appId: string; appSecret: string } | null {
  const appId = process.env.THREADS_APP_ID?.trim();
  const appSecret = process.env.THREADS_APP_SECRET?.trim();
  return appId && appSecret ? { appId, appSecret } : null;
}

/**
 * The redirect the dialog comes back to. Its own path, like every other
 * connect: when a blocked popup turns the handshake into a full-page redirect,
 * the landing path is the only thing left that says which flow it was.
 */
export function threadsRedirectUri(): string {
  const base = (process.env.VELOCITY_WEB_ORIGIN ?? 'https://velocityrides.app').replace(/\/+$/, '');
  return `${base}/connect/threads`;
}

/**
 * The sign-in URL, parameter for parameter as Meta documents it. Pure, and
 * exported for its test: a missing parameter here fails as a working-looking
 * sign-in that grants nothing.
 */
export function authorizeUrl(appId: string, state: string, scopes = SCOPES): string {
  return (
    `${AUTHORIZE}?client_id=${encodeURIComponent(appId)}` +
    `&redirect_uri=${encodeURIComponent(threadsRedirectUri())}` +
    `&scope=${encodeURIComponent(scopes.join(','))}` +
    `&response_type=code` +
    `&state=${encodeURIComponent(state)}`
  );
}

/** One Threads API call, with Meta's own sentence kept for the error. */
async function threads<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    throw new HttpsError('unavailable', `Could not reach Threads: ${(e as Error).message}`);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // Meta answers an auth failure with HTML now and then.
  }
  const error = (body as { error?: { message?: string; error_user_msg?: string } } | null)?.error;
  if (!res.ok || error) {
    throw new HttpsError(
      'failed-precondition',
      error?.error_user_msg ?? error?.message ?? `Threads answered ${res.status}.`,
    );
  }
  return body as T;
}

/**
 * Short-lived code → 60-day token, both halves, because one is useless without
 * the other: the short-lived token lasts an hour and cannot be exchanged once
 * it has expired.
 */
async function longLivedToken(
  app: { appId: string; appSecret: string },
  code: string,
): Promise<{ accessToken: string; expiresInDays: number }> {
  // Meta's example posts form fields. The content type is set by hand on
  // purpose: left to `fetch`, a URLSearchParams body arrives as
  // `...;charset=UTF-8`, which is the exact thing TikTok rejects as
  // "parameters malformed" — no reason to find out the hard way whether
  // Threads is as fussy.
  const short = await threads<{ access_token: string }>(`${GRAPH}/oauth/access_token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: app.appId,
      client_secret: app.appSecret,
      grant_type: 'authorization_code',
      redirect_uri: threadsRedirectUri(),
      code,
    }).toString(),
  });

  // `user_id` also comes back here, as a JSON *number* that Meta's own docs
  // warn can lose precision. It is ignored: `verifyThreads` reads the id from
  // `/me` as a string, and that is the one that gets stored.
  const long = await threads<{ access_token: string; expires_in?: number }>(
    `${GRAPH}/access_token?grant_type=th_exchange_token` +
      `&client_secret=${encodeURIComponent(app.appSecret)}` +
      `&access_token=${encodeURIComponent(short.access_token)}`,
  );
  return {
    accessToken: long.access_token,
    expiresInDays: long.expires_in ? Math.floor(long.expires_in / 86_400) : TOKEN_DAYS,
  };
}

// ── what the console needs to draw the button ───────────────────────────────

/** Can this desk offer a Threads sign-in, and if not, what is missing? */
export const adminGetThreadsLoginState = deskCall('any', async () => {
  const app = threadsApp();
  return {
    ready: Boolean(app) && tokenVaultReady(),
    vaultReady: tokenVaultReady(),
    appId: app?.appId ?? null,
    redirectUri: threadsRedirectUri(),
    asks: SCOPES,
    tokenDays: TOKEN_DAYS,
  };
});

// ── the two steps of a connect ──────────────────────────────────────────────

/** Step one: where to send the customer, and the one-time state that comes back. */
export const adminStartThreadsLogin = deskCall('any', async (req) => {
  await assertLive('threads');
  const app = threadsApp();
  if (!app) {
    throw new HttpsError(
      'failed-precondition',
      'Threads sign-in is not configured on this deployment (THREADS_APP_ID and THREADS_APP_SECRET).',
    );
  }

  const state = randomBytes(24).toString('base64url');
  await stateRef(state).set({
    uid: req.auth?.uid ?? null,
    // The connect lands in the workspace it started from, never another.
    wid: currentWorkspace(),
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + STATE_TTL_MS),
    stage: 'started',
    kind: 'threads-login',
  });

  return { url: authorizeUrl(app.appId, state), state, redirectUri: threadsRedirectUri() };
});

/**
 * Step two: spend the code and connect the Threads account it reached.
 *
 * The token is stored through `connectVerifiedAccount`, the same function a
 * pasted token goes through, so it is sealed, audited and proved against the
 * live API in exactly the same way — and `verifyThreads` is what fills in the
 * handle and the canonical account id.
 */
export const adminFinishThreadsLogin = deskCall('any', async (req) => {
  const ctx = requireAuth(req);
  const parsed = z
    .object({ code: z.string().min(10).max(2000), state: z.string().min(10).max(200) })
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');

  const app = threadsApp();
  if (!app) throw new HttpsError('failed-precondition', 'Threads sign-in is not configured.');

  const snap = await stateRef(parsed.data.state).get();
  const state = snap.data();
  if (
    !snap.exists ||
    state?.uid !== ctx.uid ||
    state?.kind !== 'threads-login' ||
    (state?.wid ?? HOUSE) !== currentWorkspace()
  ) {
    throw new HttpsError('permission-denied', 'That sign-in did not start here. Press Connect again.');
  }
  if (((state.expiresAt as Timestamp | undefined)?.toMillis() ?? 0) < Date.now()) {
    throw new HttpsError('deadline-exceeded', 'That sign-in took too long. Press Connect again.');
  }

  // Meta appends "#_" to the redirect and says it is not part of the code. A
  // browser keeps a fragment to itself, so this is belt and braces — but a
  // code with a stray "#_" on it fails as "invalid code", which reads like a
  // configuration problem and is not one.
  const code = parsed.data.code.replace(/#_$/, '');

  const { accessToken, expiresInDays } = await longLivedToken(app, code);

  // externalId is left empty on purpose: `verifyThreads` calls /me and
  // `verifyAndStore` keeps the id the network confirmed, not one we guessed.
  const record = await connectVerifiedAccount('threads', { accessToken, externalId: '' }, ctx.uid, expiresInDays);

  await stateRef(parsed.data.state).delete().catch(() => undefined);

  return {
    ok: true,
    handle: (record.handle as string | null) ?? null,
    threadsId: (record.externalId as string | undefined) ?? null,
    expiresInDays,
  };
});

// ── keeping the token alive ─────────────────────────────────────────────────

/**
 * Refresh one workspace's Threads token if it is due.
 *
 * Meta's window is narrow at both ends: a token "can be refreshed as long as
 * [it is] at least 24 hours old but [has] not expired", and one left for 60
 * days is dead for good. So this refreshes from the halfway mark, which leaves
 * a month of daily retries before anything is lost — a few failed days in a row
 * then cost nothing.
 *
 * Exported for its test, and returns what it did so the test can assert it
 * without reaching into Firestore.
 */
export async function refreshThreadsTokenIfDue(nowMs = Date.now()): Promise<'refreshed' | 'not-due' | 'none' | 'expired'> {
  const snap = await sdb.doc('socialAccounts/threads').get();
  if (!snap.exists || snap.get('status') !== 'connected') return 'none';

  const expiresAt = (snap.get('tokenExpiresAt') as Timestamp | null | undefined)?.toMillis() ?? null;
  if (expiresAt === null) return 'not-due';
  if (expiresAt <= nowMs) return 'expired';
  // Halfway through its 60 days. Also the only guard needed at the young end:
  // a token minted today is 60 days out, far past half.
  if (expiresAt - nowMs > (TOKEN_DAYS / 2) * 86_400_000) return 'not-due';

  const creds = await loadCredentials('threads');
  if (!creds) return 'none';

  const app = threadsApp();
  if (!app) return 'none';

  const fresh = await threads<{ access_token: string; expires_in?: number }>(
    `${GRAPH}/refresh_access_token?grant_type=th_refresh_token` +
      `&access_token=${encodeURIComponent(creds.accessToken)}`,
  );
  const days = fresh.expires_in ? Math.floor(fresh.expires_in / 86_400) : TOKEN_DAYS;

  // Re-verify and re-seal through the same path a connect takes. `connectedBy`
  // becomes the account's own id rather than a person, which is true: nobody
  // pressed anything.
  await connectVerifiedAccount(
    'threads',
    { accessToken: fresh.access_token, externalId: (snap.get('externalId') as string | undefined) ?? '' },
    'system:threadsTokenRefresh',
    days,
  );
  return 'refreshed';
}

/**
 * Walk every desk that could have a Threads account and refresh what is due.
 *
 * Deliberately NOT `forEachWorkspace`: that helper skips a customer whose AI
 * model allowance is spent, which is the right call for a job that writes
 * posts and the wrong one for a job that keeps a connection alive. A token is
 * not worth losing over an unpaid model bill.
 */
export const threadsTokenRefresh = onSchedule(
  { schedule: '20 4 * * *', timeZone: 'Asia/Karachi', region: 'asia-south1' },
  async () => {
    const others = await liveWorkspaces('content').catch(() => []);
    for (const wid of [HOUSE, ...others]) {
      try {
        const did = await inWorkspace(wid, () => refreshThreadsTokenIfDue());
        if (did === 'refreshed') logger.info('threads: token refreshed', { wid });
        if (did === 'expired') logger.warn('threads: token expired — the account must sign in again', { wid });
      } catch (e) {
        logger.error('threads: token refresh failed', { wid, error: (e as Error).message });
      }
    }
  },
);
