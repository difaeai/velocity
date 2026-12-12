/**
 * Connecting Instagram without a Facebook account at all.
 *
 * `meta.ts` connects Instagram the way Meta did it first: sign in with
 * Facebook, tick a Page, and read the Instagram Business account linked to it.
 * That works and it stays — it is also what the Ads desk needs, because ads run
 * from a Page identity. But it asks a customer for something most of them do
 * not have. A shop that sells on Instagram has an Instagram account; it very
 * often has no Facebook Page, no Business Manager, and no wish to create either
 * to let Vexa answer its DMs.
 *
 * Meta's own answer is "Instagram API with Instagram Login", and it is a
 * separate API, not a flag on the old one:
 *
 * - Its own login dialog on `instagram.com`, not `facebook.com`.
 * - Its own app id and secret, from the Instagram section of the app dashboard
 *   rather than the Facebook one at the top. They are different values; Meta's
 *   docs name the Instagram ones and say nothing about the secrets matching, so
 *   this file never assumes they do.
 * - Its own four permissions, all `instagram_business_*`, none of them a
 *   `pages_*` permission — which is the point. The docs are explicit: "This API
 *   setup does not require a Facebook Page to be linked to the Instagram
 *   professional account."
 * - Its own host. Every call goes to `graph.instagram.com`, and a token from
 *   here is rejected by `graph.facebook.com` with an error that blames the
 *   token rather than the host. `platforms.ts` keeps the two apart by the
 *   `igLogin` flag this file stores with the credential.
 *
 * The flow is shorter than the Facebook one because there is nothing to choose:
 * one sign-in reaches exactly one Instagram account, so `adminFinishInstagramLogin`
 * connects it rather than handing back a list. No Page step, no Page token, no
 * "which of these is you".
 *
 * The one thing this path costs us is permanence. A Page token minted from a
 * long-lived user token never expires; an Instagram User token lasts sixty days
 * and has to be exchanged for a fresh one before then, or the customer is
 * signed out with no warning and no way back but reconnecting. That is what
 * `instagramTokenRefresh` is for, and it is not optional.
 */
import { onCall, HttpsError } from '../lib/sessionCallable';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

import { db, FieldValue, Timestamp } from '../lib/firebase';
import { requireAdmin, requireAuth } from '../lib/guards';
import { connectVerifiedAccount, loadCredentials } from './accounts';
import { open, seal, tokenVaultReady, type SealedSecret } from './secrets';
import { HOUSE, currentWorkspace, deskCall, inWorkspace, liveWorkspaces, sdb } from './workspace';

const REGION = 'asia-south1';

/** Where the login dialog lives — Instagram's own, not Facebook's. */
const DIALOG = 'https://www.instagram.com/oauth/authorize';
/** Where an authorization code is spent. A different host again from both of the others. */
const TOKEN_HOST = 'https://api.instagram.com';
/** Where everything else happens, token exchanges and refreshes included. */
const GRAPH = 'https://graph.instagram.com';
const VERSION = 'v27.0';

/** Instagram User tokens last sixty days. Meta's number, not a guess. */
const TOKEN_DAYS = 60;
/**
 * How early to replace one. Ten days is enough slack for the daily job to fail
 * a few times — a bad deploy, a Meta outage, a workspace that went quiet — and
 * still beat the deadline, because a token that expires cannot be refreshed at
 * all. It can only be reconnected, by a customer who never asked to be.
 */
const REFRESH_WITHIN_MS = 10 * 86_400_000;

/** A started connection is finished in one sitting or not at all. */
const STATE_TTL_MS = 15 * 60_000;

const stateRef = (state: string) => db.doc(`socialOAuthStates/${state}`);
const appRef = db.doc('system/socialInstagramApp');
const appSecretRef = db.doc('system/socialInstagramApp/secret/credentials');

/**
 * The four permissions, which are the whole of what Vexa does on Instagram.
 *
 * Asked for together, in one dialog, for the reason `meta.ts` gives: Meta
 * re-prompts for a missing scope weeks later, by which time nobody remembers
 * what the desk was meant to be allowed to do. The older names without the
 * `instagram_` prefix are deprecated and must not be used.
 */
const SCOPES = [
  // Required for the other three and for the login itself, and the one the
  // refresh endpoint checks — without it a token cannot be renewed.
  'instagram_business_basic',
  'instagram_business_manage_messages',
  'instagram_business_manage_comments',
  'instagram_business_content_publish',
];

/**
 * The webhook fields this app wants from a connected account.
 *
 * `messages` is the one that matters and not for the reason it looks like:
 * Instagram opens its 24-hour reply window for an app when it DELIVERS the
 * message to it, so without this subscription every reply is refused with
 * "(#10) This message is sent outside of allowed window" however fresh the DM
 * is. Reading the conversation over the API does not open it.
 */
const WEBHOOK_FIELDS = 'messages,comments';

export interface InstagramApp {
  appId: string;
  appSecret: string;
}

/**
 * The Instagram app id and secret.
 *
 * No fallback to the Facebook app's pair, unlike `metaApp()`. The ids are
 * documented as different values and the secrets are undocumented either way;
 * quietly trying the wrong secret turns a missing setting into an OAuth error
 * about the customer's account, which is the hardest kind of bug to find.
 */
export async function instagramApp(): Promise<InstagramApp | null> {
  const envId = process.env.INSTAGRAM_APP_ID?.trim();
  const envSecret = process.env.INSTAGRAM_APP_SECRET?.trim();
  if (envId && envSecret) return { appId: envId, appSecret: envSecret };

  if (!tokenVaultReady()) return null;
  const [pub, sec] = await Promise.all([appRef.get(), appSecretRef.get()]);
  const appId = (pub.data()?.appId as string | undefined)?.trim();
  const sealed = sec.data()?.appSecret as SealedSecret | undefined;
  if (!appId || !sealed) return null;
  try {
    return { appId, appSecret: open(sealed) };
  } catch {
    logger.error('social: the stored Instagram app secret will not decrypt — SOCIAL_TOKEN_KEY rotated?');
    return null;
  }
}

/**
 * One call to Instagram's edge.
 *
 * Separate from the `graph()` in `meta.ts` only because the hosts are separate;
 * the failure shape is the same, and so is the reason the message shown is
 * Meta's own: "Invalid platform app" is a fixable sentence and "connection
 * failed" is not.
 */
async function graph<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    throw new HttpsError('unavailable', `Could not reach Instagram: ${(e as Error).message}`);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // Instagram answers an auth failure with HTML now and then.
  }
  const error = (body as { error?: { message?: string; error_user_msg?: string } } | null)?.error;
  // `error_message` without an `error` object is how the token endpoint fails.
  const flat = (body as { error_message?: string } | null)?.error_message;
  if (!res.ok || error || flat) {
    throw new HttpsError(
      'failed-precondition',
      error?.error_user_msg ?? error?.message ?? flat ?? `Instagram answered ${res.status}.`,
    );
  }
  return body as T;
}

/**
 * The redirect the dialog comes back to.
 *
 * A path of its own, not shared with `/connect/instagram`. The two flows spend
 * their codes at different callables, and when a blocked popup turns the
 * handshake into a full-page redirect the only thing left to tell them apart is
 * where Meta landed. It is also a separate field in the Meta console — Business
 * login settings, not Facebook Login — so it has to be a separate string to
 * whitelist anyway.
 */
export function instagramRedirectUri(): string {
  const base = (process.env.VELOCITY_WEB_ORIGIN ?? 'https://velocityrides.app').replace(/\/+$/, '');
  return `${base}/connect/instagram-login`;
}

// ── what the console needs to draw the button ───────────────────────────────

/** Can this desk offer an Instagram-only connect, and if not, what is missing? */
export const adminGetInstagramLoginState = deskCall('any', async () => {
  const app = await instagramApp();
  return {
    ready: Boolean(app) && tokenVaultReady(),
    vaultReady: tokenVaultReady(),
    appId: app?.appId ?? null,
    redirectUri: instagramRedirectUri(),
    scopes: SCOPES,
    webhookFields: WEBHOOK_FIELDS.split(','),
  };
});

/**
 * Store the Instagram app id and secret typed into the console.
 *
 * Kept without proving them, which `adminSetMetaApp` does not do and would
 * rather: Instagram has no client-credentials grant to check a pair against, so
 * there is no call that can tell a right secret from a wrong one until somebody
 * signs in. The console says as much, and the first Connect is the test.
 */
export const adminSetInstagramApp = onCall(async (req) => {
  const ctx = requireAdmin(req);
  const parsed = z
    .object({ appId: z.string().min(5).max(64), appSecret: z.string().min(10).max(200) })
    .safeParse(req.data);
  if (!parsed.success) {
    throw new HttpsError('invalid-argument', 'An Instagram App ID and an Instagram App Secret are both required.');
  }
  if (!tokenVaultReady()) {
    throw new HttpsError(
      'failed-precondition',
      'SOCIAL_TOKEN_KEY is not configured, so the app secret cannot be stored safely.',
    );
  }

  const appId = parsed.data.appId.trim();
  await db
    .batch()
    .set(appRef, { appId, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid }, { merge: true })
    .set(appSecretRef, { appSecret: seal(parsed.data.appSecret.trim()), updatedAt: FieldValue.serverTimestamp() })
    .commit();

  return { ok: true, appId, redirectUri: instagramRedirectUri() };
});

// ── the two steps of a connect ──────────────────────────────────────────────

/** Step one: where to send the customer, and the one-time state that comes back. */
export const adminStartInstagramLogin = deskCall('any', async (req) => {
  const app = await instagramApp();
  if (!app) {
    throw new HttpsError(
      'failed-precondition',
      'Instagram-only sign-in is not set up yet. Add the Instagram App ID and Secret from the Instagram ' +
        'section of the Meta app dashboard first.',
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
    kind: 'instagram-login',
  });

  const url =
    `${DIALOG}?client_id=${encodeURIComponent(app.appId)}` +
    `&redirect_uri=${encodeURIComponent(instagramRedirectUri())}` +
    `&state=${encodeURIComponent(state)}` +
    `&response_type=code` +
    // Instagram's spelling of `auth_type=rerequest`: show the grant screen even
    // to somebody who has approved before. Without it a permission once
    // declined stays declined silently, and app review cannot watch the grant
    // happen — which is exactly what the last submission was rejected for.
    `&force_reauth=true` +
    `&scope=${encodeURIComponent(SCOPES.join(','))}`;

  return { url, state, redirectUri: instagramRedirectUri() };
});

/** What Instagram answers an authorization code with, in both shapes it is seen in. */
interface TokenGrant {
  data?: { access_token?: string; user_id?: string | number; permissions?: string }[];
  access_token?: string;
  user_id?: string | number;
}

/**
 * The token and the account id out of that answer. Exported for its test.
 *
 * Instagram wraps these fields in a one-item `data` array where every
 * neighbouring Meta endpoint returns them at the top level, so both shapes are
 * read rather than betting on the one the docs show this month. The id is
 * stringified because a numeric id compared against the string on a webhook
 * event never matches, and the DM then lands in no workspace at all.
 *
 * What stringifying cannot fix: a real Instagram id has 17 digits and JavaScript
 * stops counting exactly at 16, so had Meta sent `user_id` as a JSON number it
 * would already be the wrong number before this function saw it. The docs send
 * it as a string ("user_id": "1020..."), which is the only reason this is safe.
 */
export function readTokenGrant(body: TokenGrant | null | undefined): { token: string; igId: string } | null {
  const first = body?.data?.[0];
  const token = first?.access_token ?? body?.access_token;
  const igId = first?.user_id ?? body?.user_id;
  // `0` is not an account id, and nor is an empty string.
  return token && igId ? { token, igId: String(igId) } : null;
}

/**
 * Step two: spend the code and connect the account it reached.
 *
 * One call does the whole of what the Facebook path needs three for, because
 * an Instagram login reaches one account and there is nothing to choose
 * between. The token is stored through `connectVerifiedAccount`, the same
 * function a pasted token goes through, so this path is sealed, audited and
 * proved against the live API in exactly the same way.
 */
export const adminFinishInstagramLogin = deskCall('any', async (req) => {
  const ctx = requireAuth(req);
  const parsed = z
    .object({ code: z.string().min(10).max(2000), state: z.string().min(10).max(200) })
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');

  const app = await instagramApp();
  if (!app) throw new HttpsError('failed-precondition', 'Instagram-only sign-in is not set up.');

  const snap = await stateRef(parsed.data.state).get();
  const state = snap.data();
  if (
    !snap.exists ||
    state?.uid !== ctx.uid ||
    state?.kind !== 'instagram-login' ||
    (state?.wid ?? HOUSE) !== currentWorkspace()
  ) {
    throw new HttpsError('permission-denied', 'That sign-in did not start here. Press Connect again.');
  }
  if (((state.expiresAt as Timestamp | undefined)?.toMillis() ?? 0) < Date.now()) {
    throw new HttpsError('deadline-exceeded', 'That sign-in took too long. Press Connect again.');
  }

  // Instagram appends a literal "#_" to the code in the browser's address bar.
  // A fragment never reaches a server, so this is belt and braces for the day
  // the console starts reading the code from `location.hash` instead.
  const code = parsed.data.code.replace(/#_$/, '');

  // Short-lived token — one hour.
  const exchanged = await graph<TokenGrant>(`${TOKEN_HOST}/oauth/access_token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: app.appId,
      client_secret: app.appSecret,
      grant_type: 'authorization_code',
      redirect_uri: instagramRedirectUri(),
      code,
    }).toString(),
  });
  const grant = readTokenGrant(exchanged);
  if (!grant) throw new HttpsError('failed-precondition', 'Instagram returned a sign-in without an account on it.');
  const { token: shortToken, igId } = grant;

  // Sixty days, from an hour. This exchange is the only reason the connect is
  // worth more than one afternoon.
  const long = await graph<{ access_token: string; expires_in?: number }>(
    `${GRAPH}/access_token?grant_type=ig_exchange_token` +
      `&client_secret=${encodeURIComponent(app.appSecret)}` +
      `&access_token=${encodeURIComponent(shortToken)}`,
  );
  const days = Math.max(1, Math.round((long.expires_in ?? TOKEN_DAYS * 86_400) / 86_400));

  // Proves the token against the live API and seals it. `igLogin` is what sends
  // every later call to graph.instagram.com instead of graph.facebook.com.
  await connectVerifiedAccount(
    'instagram',
    { accessToken: long.access_token, externalId: igId, igLogin: true },
    ctx.uid,
    days,
  );

  // Subscribe this app to the account's own webhooks. It must never cost the
  // connection: an account that will not subscribe still posts and still reads
  // comments on the poll — it just cannot answer a DM, which the console says
  // rather than leaving somebody to wonder.
  let dms = true;
  try {
    await graph(`${GRAPH}/${VERSION}/${encodeURIComponent(igId)}/subscribed_apps`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        subscribed_fields: WEBHOOK_FIELDS,
        access_token: long.access_token,
      }).toString(),
    });
  } catch (e) {
    dms = false;
    logger.warn('instagram login: the account would not subscribe to webhooks; DM replies will be refused', {
      igId,
      error: (e as Error).message,
    });
  }

  // Root level, like `vexaNumbers`: the webhook has no workspace, and the id on
  // the event is the only thing that says whose account it is. Same index as
  // the Facebook path writes, because a DM arrives under the Instagram id
  // either way and the handler must not care which way it was connected.
  await db.doc(`vexaPages/${igId}`).set({ wid: currentWorkspace(), atMs: Date.now() });

  await stateRef(parsed.data.state).delete().catch(() => undefined);

  return {
    ok: true,
    instagramId: igId,
    dms,
    note: dms
      ? null
      : 'Connected, but Instagram would not let this app receive your messages, so Vexa cannot answer DMs yet. ' +
        'Check that the account is a professional account and press Connect again.',
  };
});

// ── keeping it connected ────────────────────────────────────────────────────

/**
 * Due for a refresh? Exported for its test: the arithmetic is the whole job.
 *
 * A null expiry means we do not know, which for this path can only be a token
 * stored before the expiry was recorded — so it is treated as due rather than
 * as forever, because the one thing it certainly is not is permanent.
 */
export function refreshDue(expiresAtMs: number | null, nowMs: number): boolean {
  return expiresAtMs === null || expiresAtMs - nowMs < REFRESH_WITHIN_MS;
}

/** Swap one workspace's Instagram token for a fresh sixty days. Nothing if it is not due. */
async function refreshOne(): Promise<'refreshed' | 'not-due' | 'skipped'> {
  const creds = await loadCredentials('instagram');
  // Nothing connected, or connected the Facebook way — a Page token does not
  // expire and there is nothing here to renew.
  if (!creds?.igLogin) return 'skipped';

  const expiresAt = (await sdb.doc('socialAccounts/instagram').get()).get('tokenExpiresAt') as Timestamp | null;
  if (!refreshDue(expiresAt?.toMillis() ?? null, Date.now())) return 'not-due';

  const fresh = await graph<{ access_token: string; expires_in?: number }>(
    `${GRAPH}/refresh_access_token?grant_type=ig_refresh_token` +
      `&access_token=${encodeURIComponent(creds.accessToken)}`,
  );
  await connectVerifiedAccount(
    'instagram',
    { accessToken: fresh.access_token, externalId: creds.externalId, igLogin: true },
    'system',
    Math.max(1, Math.round((fresh.expires_in ?? TOKEN_DAYS * 86_400) / 86_400)),
  );
  return 'refreshed';
}

/**
 * Renew every Instagram-Login token before it dies.
 *
 * Daily, and deliberately not through `forEachWorkspace`: that helper skips a
 * workspace with no model left to run, which is right for a job that writes
 * posts and catastrophic for this one. A customer who spends their allowance
 * and goes quiet for two months would come back signed out of Instagram, and
 * nothing in the product would say why.
 *
 * Meta's rules make the timing unforgiving: a token must be at least 24 hours
 * old to be refreshed, and one that has gone 60 days without a refresh "can no
 * longer be refreshed" at all. There is no recovery from that but asking the
 * customer to connect again, so this job failing quietly is the thing to watch.
 */
export const instagramTokenRefresh = onSchedule(
  { schedule: '20 4 * * *', timeZone: 'Asia/Karachi', region: REGION, timeoutSeconds: 540 },
  async () => {
    const wids = [HOUSE, ...(await liveWorkspaces('any').catch(() => []))];
    let refreshed = 0;
    for (const wid of wids) {
      try {
        if ((await inWorkspace(wid, refreshOne)) === 'refreshed') {
          refreshed += 1;
          logger.info('instagram login: token refreshed for another sixty days', { wid });
        }
      } catch (e) {
        // Loud, and never fatal to the other workspaces. There are days of
        // slack left when this first fires, which is the point of the ten.
        logger.error('instagram login: could not refresh a token — it will expire if this keeps failing', {
          wid,
          error: (e as Error).message,
        });
      }
    }
    logger.info('instagram login: refresh sweep done', { workspaces: wids.length, refreshed });
  },
);
