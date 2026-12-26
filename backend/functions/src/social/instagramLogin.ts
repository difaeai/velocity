/**
 * Connecting Instagram when the customer has no Facebook Page.
 *
 * `meta.ts` connects Instagram the way Meta did it first: sign in with
 * Facebook, tick a Page, read the Instagram Business account linked to it. It
 * stays, because the Ads desk needs it — every creative runs from a Page
 * identity. But it asks for a Page, and a shop that sells on Instagram usually
 * has none and does not want one.
 *
 * The obvious answer, "Instagram API with Instagram Login", is not available:
 * the app dashboard says so in as many words — *"API setup with Instagram login
 * is not available for newer apps. Your app uses API setup with Unified login
 * instead."* Tokens from that API live on `graph.instagram.com`, and Meta's own
 * docs say those "don't work with the Instagram API with Unified Login". So
 * this file is the Unified Login flow instead, and the difference from
 * `meta.ts` is smaller than it looks:
 *
 * - Same dialog host, same app id and secret, same code exchange, same
 *   `graph.facebook.com` afterwards. Every adapter call in `platforms.ts` is
 *   untouched.
 * - The dialog carries `config_id` **instead of** `scope`. A configuration is a
 *   saved set of assets and permissions, built once in the app dashboard; ours
 *   asks for an Instagram account and nothing else, which is the whole point.
 * - What comes back is a Business Integration System User access token, and the
 *   configuration says it never expires. Nothing to refresh, ever.
 * - The granted account is read from `/me/assigned_instagram_accounts`, not
 *   from `/me/accounts`. `/me` is the system user, not the Instagram account.
 *
 * Two things follow that are worth knowing before changing any of it:
 *
 * - **No new app review.** The configuration asks for the `instagram_*`
 *   permissions this app already holds. Meta: *"If your app already has
 *   Advanced Access to these permissions, for example from the Instagram API
 *   with Facebook Login, you don't need to request it again."*
 * - **The customer needs a business portfolio, not a Page.** A system-user
 *   token is issued to a portfolio, so the login asks them to pick one. Meta
 *   creates one during the flow for somebody who has none.
 */
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { HttpsError } from '../lib/sessionCallable';
import { logger } from 'firebase-functions';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

import { db, FieldValue, Timestamp } from '../lib/firebase';
import { requireAuth } from '../lib/guards';
import { connectVerifiedAccount } from './accounts';
import { assertLive } from './approvals';
import { metaApp, subscribeAsset } from './meta';
import { clearCopies } from './reference';
import { tokenVaultReady } from './secrets';
import { HOUSE, currentWorkspace, deskCall } from './workspace';

const GRAPH = 'https://graph.facebook.com/v21.0';
const DIALOG = 'https://www.facebook.com/v21.0/dialog/oauth';

/**
 * The login configuration this flow signs in against: "Instagram only (no
 * Page)" on the Vexa app — system-user token, never expires, one required
 * asset (an Instagram account), and the five `instagram_*` permissions the
 * desk uses.
 *
 * Not a secret: it travels in the login URL in plain sight, exactly like the
 * app id. It is in the source rather than a setting because it belongs to the
 * same Meta app as the app id does; the override is there for a deployment
 * pointed at a different app, where every other Meta value differs too.
 */
const CONFIG_ID = process.env.INSTAGRAM_LOGIN_CONFIG_ID?.trim() || '1194929573059392';

/**
 * What the configuration asks a customer for. Shown in the console so the card
 * can say what the dialog will say, and nowhere used to build the dialog — the
 * configuration decides that, which is the point of a configuration.
 */
const ASKS = [
  'instagram_basic',
  'instagram_manage_messages',
  'instagram_manage_comments',
  'instagram_content_publish',
  'instagram_manage_insights',
];

/**
 * The webhook fields this app wants from a connected account.
 *
 * `messages` is the one that matters, and not for the reason it looks like:
 * Instagram opens its 24-hour reply window for an app when it DELIVERS the
 * message, so without this subscription every reply is refused with "(#10)
 * This message is sent outside of allowed window" however fresh the DM is.
 * Reading the conversation over the API does not open it.
 */
const WEBHOOK_FIELDS = 'comments,messages';

/** A started connection is finished in one sitting or not at all. */
const STATE_TTL_MS = 15 * 60_000;

const stateRef = (state: string) => db.doc(`socialOAuthStates/${state}`);

/**
 * The redirect the dialog comes back to.
 *
 * A path of its own, not shared with `/connect/instagram`. The two flows spend
 * their codes at different callables, and when a blocked popup turns the
 * handshake into a full-page redirect the landing path is the only thing left
 * that says which flow it was. Meta registers it per configuration, so it has
 * to be its own string there anyway.
 */
export function instagramRedirectUri(): string {
  const base = (process.env.VELOCITY_WEB_ORIGIN ?? 'https://velocityrides.app').replace(/\/+$/, '');
  return `${base}/connect/instagram-login`;
}

/** One Graph call, with Meta's own sentence kept for the error. */
async function graph<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    throw new HttpsError('unavailable', `Could not reach Meta: ${(e as Error).message}`);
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
      error?.error_user_msg ?? error?.message ?? `Meta answered ${res.status}.`,
    );
  }
  return body as T;
}

// ── what the console needs to draw the button ───────────────────────────────

/** Can this desk offer an Instagram-only connect, and if not, what is missing? */
export const adminGetInstagramLoginState = deskCall('any', async () => {
  const app = await metaApp();
  return {
    ready: Boolean(app) && Boolean(CONFIG_ID) && tokenVaultReady(),
    vaultReady: tokenVaultReady(),
    appId: app?.appId ?? null,
    configId: CONFIG_ID || null,
    redirectUri: instagramRedirectUri(),
    asks: ASKS,
    webhookFields: WEBHOOK_FIELDS.split(','),
  };
});

// ── the two steps of a connect ──────────────────────────────────────────────

/** Step one: where to send the customer, and the one-time state that comes back. */
export const adminStartInstagramLogin = deskCall('any', async (req) => {
  await assertLive('instagram');
  const app = await metaApp();
  if (!app || !CONFIG_ID) {
    throw new HttpsError(
      'failed-precondition',
      'The Instagram-only sign-in is not configured on this deployment.',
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

  return { url: loginDialogUrl(app.appId, state), state, redirectUri: instagramRedirectUri() };
});

/**
 * The dialog URL, parameter for parameter as the app dashboard generates it for
 * this configuration. Pure, and exported for its test: every parameter here is
 * load-bearing and a missing one fails as a working-looking sign-in that grants
 * nothing.
 *
 * - `config_id` REPLACES `scope`. Meta's docs on a system-user configuration:
 *   scope "should not be used". Sending scopes instead would ask for
 *   permissions the configuration does not carry and reach no Instagram asset.
 * - `override_default_response_type=true` is what makes a system-user
 *   configuration hand back a code rather than a user token.
 * - `prompt=login` asks again rather than handing back a stale grant silently,
 *   the way `auth_type=rerequest` does on the Facebook flow. App review has to
 *   be able to watch the grant happen.
 */
export function loginDialogUrl(appId: string, state: string, configId = CONFIG_ID): string {
  return (
    `${DIALOG}?client_id=${encodeURIComponent(appId)}` +
    `&config_id=${encodeURIComponent(configId)}` +
    `&redirect_uri=${encodeURIComponent(instagramRedirectUri())}` +
    `&state=${encodeURIComponent(state)}` +
    `&response_type=code` +
    `&override_default_response_type=true` +
    `&display=popup` +
    `&prompt=login`
  );
}

/**
 * Step two: spend the code and connect the Instagram account it reached.
 *
 * One call does what the Facebook path needs three for, because a configuration
 * with one required asset reaches one account and there is nothing to choose
 * between. The token is stored through `connectVerifiedAccount`, the same
 * function a pasted token goes through, so it is sealed, audited and proved
 * against the live API in exactly the same way.
 */
export const adminFinishInstagramLogin = deskCall('any', async (req) => {
  const ctx = requireAuth(req);
  const parsed = z
    .object({ code: z.string().min(10).max(2000), state: z.string().min(10).max(200) })
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');

  const app = await metaApp();
  if (!app) throw new HttpsError('failed-precondition', 'No Meta app is configured.');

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

  // The system-user token. No second exchange: a configuration that says "never
  // expires" hands back the long-lived token directly, which is why this flow
  // has no refresh anywhere in it.
  const token = await graph<{ access_token: string }>(
    `${GRAPH}/oauth/access_token?client_id=${encodeURIComponent(app.appId)}` +
      `&client_secret=${encodeURIComponent(app.appSecret)}` +
      `&redirect_uri=${encodeURIComponent(instagramRedirectUri())}` +
      `&code=${encodeURIComponent(parsed.data.code)}`,
  );

  // Which Instagram account they granted. Not `/me/accounts`: that lists Pages,
  // and the whole point here is that there are none. `/me` on this token is the
  // system user itself, not the account.
  const granted = await graph<{ data?: { id: string; username?: string }[] }>(
    `${GRAPH}/me/assigned_instagram_accounts?fields=id,username` +
      `&access_token=${encodeURIComponent(token.access_token)}`,
  );
  const accounts = granted.data ?? [];
  if (!accounts.length) {
    throw new HttpsError(
      'failed-precondition',
      'That sign-in did not include an Instagram account. Make sure the account is a professional ' +
        'account (Business or Creator) and that you ticked it while signing in, then press Connect again.',
    );
  }
  // One required asset means one account in all but the odd case of somebody
  // ticking several; the first is the one the dialog listed first.
  const igId = accounts[0].id;

  // Proves the token against the live API and seals it. `noPage` is a label for
  // the console, not a switch: the host and endpoints are a Page token's.
  await connectVerifiedAccount('instagram', { accessToken: token.access_token, externalId: igId, noPage: true }, ctx.uid);

  // Subscribe this app to the account's webhooks. It must never cost the
  // connection: an account that will not subscribe still posts and still reads
  // comments on the poll — it just cannot answer a DM, which the console says
  // rather than leaving somebody to wonder.
  let dms = true;
  try {
    await subscribeAsset(igId, WEBHOOK_FIELDS, token.access_token);
  } catch (e) {
    dms = false;
    logger.warn('instagram login: the account would not subscribe to webhooks; DM replies will be refused', {
      igId,
      error: (e as Error).message,
    });
  }

  // Root level, like `vexaNumbers`: the webhook has no workspace, and the id on
  // the event is the only thing that says whose account it is. The same index
  // the Facebook path writes, because a DM arrives under the Instagram id
  // either way and the handler must not care how it was connected.
  await db.doc(`vexaPages/${igId}`).set({ wid: currentWorkspace(), atMs: Date.now() });

  await stateRef(parsed.data.state).delete().catch(() => undefined);

  return {
    ok: true,
    instagramId: igId,
    handle: accounts[0].username ? `@${accounts[0].username}` : null,
    extra: accounts.length - 1,
    dms,
    note: dms
      ? null
      : 'Connected, but Instagram would not let this app receive your messages, so Vexa cannot answer DMs yet. ' +
        'Check that the account is a professional account and press Connect again.',
  };
});

/**
 * Sweep away the sign-ins nobody finished.
 *
 * A started connect writes a document with the workspace and the uid in it, and
 * a customer who closes the popup leaves it there. Nothing reads an expired one
 * — both callables check the clock — so this is housekeeping, not a guard, and
 * it covers the other flow's states as well since they share the collection.
 * The copies of videos that Vexa in Chrome uploaded for nothing go on the same round.
 */
export const socialOAuthStateSweep = onSchedule(
  { schedule: '40 3 * * *', timeZone: 'Asia/Karachi', region: 'asia-south1' },
  async () => {
    await clearCopies().catch((e: Error) => logger.warn('social: could not clear old copies', { error: e.message }));
    const stale = await db
      .collection('socialOAuthStates')
      .where('expiresAt', '<', Timestamp.fromMillis(Date.now() - 86_400_000))
      .limit(400)
      .get();
    if (stale.empty) return;
    const batch = db.batch();
    stale.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    logger.info('social: cleared abandoned sign-ins', { count: stale.size });
  },
);
