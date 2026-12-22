/**
 * YouTube, TikTok, TikTok Ads and LinkedIn, connected the way Instagram and
 * Google Ads are: press Continue, sign in on the network's own page, done. No
 * pasted tokens.
 *
 * All four share one public return page, `/connect/video`, so the owner registers
 * one address. The mark on the front of the state says whose sign-in came back.
 *
 * YouTube borrows the Google OAuth client saved for Google Ads (`googleApp`): one
 * Cloud project, one set-up. TikTok needs two apps, because its posting API and
 * its ads API live on separate developer portals. An admin stores those once,
 * here, for every workspace.
 *
 * A connected account lands in the same `socialAccounts` record a pasted one did,
 * through `connectVerifiedAccount`. YouTube and LinkedIn go straight on the list
 * of networks the team posts to; TikTok waits for a person's yes on each post.
 *
 * **LinkedIn is the one with a clock on it.** `openid profile w_member_social`
 * is self-serve — the "Share on LinkedIn" and "Sign In with LinkedIn" products
 * need no review — but LinkedIn hands a self-serve app an access token that
 * lasts 60 days and *no refresh token*: programmatic refresh is a partner
 * privilege. So there is nothing to renew in the background, and the honest
 * thing is to store the token with its 60 days (`connectVerifiedAccount`'s
 * `expiresInDays`) so the console can ask for one more sign-in before it dies
 * rather than after. Posting as a company Page is the other half, and LinkedIn
 * puts it behind both a review and a rule: Community Management is granted
 * only to an app holding no other product. So LinkedIn here is two apps, not
 * one — the member app above, and a Pages app stored beside it (`pagesClientId`)
 * whose sign-in asks for the organization scopes alone. Whichever is stored
 * last is the one a sign-in uses. Ads (Marketing Developer Platform) remain
 * out of reach from here, and should not be faked.
 */
import { onCall, HttpsError } from '../lib/sessionCallable';
import { logger } from 'firebase-functions';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

import { db, FieldValue, Timestamp } from '../lib/firebase';
import { requireAdmin, requireAuth } from '../lib/guards';
import { connectVerifiedAccount, loadCredentials } from './accounts';
import { googleApp } from './googleAds';
import { tiktokCreatorInfo, youtubeChannels, type YouTubeChannel } from './platforms';
import { open, seal, tokenVaultReady, type SealedSecret } from './secrets';
import { getSocialSettings, patchSettings } from './settings';
import { TIKTOK_SECRET_PATH, tiktokAds, type TikTokAdsLink } from './videoAds';
import { X_ADS_SECRET } from './xAds';
import { currentWorkspace, deskCall, sdb } from './workspace';

const PROVIDERS = ['youtube', 'tiktok', 'tiktok-ads', 'linkedin', 'x'] as const;
export type VideoProvider = (typeof PROVIDERS)[number];

/** On the front of every state: which card's sign-in this is, without reading anything. */
const MARK: Record<VideoProvider, string> = { youtube: 'yt', tiktok: 'tt', 'tiktok-ads': 'ta', linkedin: 'li', x: 'xx' };

const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const STATE_TTL_MS = 15 * 60_000;

/** The app an admin stores once, per developer portal. LinkedIn and X have their own. */
const appDoc = (provider: VideoProvider) =>
  provider === 'linkedin' ? 'system/linkedinApp' : provider === 'x' ? 'system/xApp' : 'system/tiktokApp';
const appRef = (provider: VideoProvider) => db.doc(appDoc(provider));
const appSecretRef = (provider: VideoProvider) => db.doc(`${appDoc(provider)}/secret/credentials`);
/** Which two fields on that document hold this provider's id and secret. */
const APP_FIELDS: Record<Exclude<VideoProvider, 'youtube'>, [string, string]> = {
  tiktok: ['clientKey', 'clientSecret'],
  'tiktok-ads': ['adsAppId', 'adsSecret'],
  linkedin: ['clientId', 'clientSecret'],
  x: ['clientId', 'clientSecret'],
};
/**
 * LinkedIn's second app. Community Management — posting as a company Page — is
 * only granted to an application that holds no other product (LinkedIn's own
 * words on the Products tab, 2026-12-16), and the first app already holds Share
 * on LinkedIn, Sign In and the Advertising API. So the Page half lives in its
 * own app, stored beside the first on the same document, and the sign-in uses
 * it when it is there. Nothing else changes: a post is made with the stored
 * token, which carries its own app with it.
 */
const LINKEDIN_PAGES_FIELDS: [string, string] = ['pagesClientId', 'pagesClientSecret'];
const stateRef = (state: string) => db.doc(`socialOAuthStates/${state}`);
const CONFIG_PATH = 'system/socialAds';

interface App {
  id: string;
  secret: string;
  /** X only: the app has been approved for the Ads API, so the sign-in may ask for the ads scopes. */
  ads?: boolean;
  /** LinkedIn only: these are the Pages app's credentials, so the sign-in asks for the organization scopes. */
  pages?: boolean;
}

interface AdvertiserChoice {
  advertiserId: string;
  name: string;
  currency: string;
}

async function appFor(provider: VideoProvider): Promise<App | null> {
  if (provider === 'youtube') {
    const google = await googleApp();
    return google ? { id: google.clientId, secret: google.clientSecret } : null;
  }
  if (!tokenVaultReady()) return null;
  const [pub, sec] = await Promise.all([appRef(provider).get(), appSecretRef(provider).get()]);
  if (provider === 'linkedin') {
    const [pagesId, pagesSecret] = LINKEDIN_PAGES_FIELDS;
    const id = pub.get(pagesId) as string | undefined;
    const sealed = sec.get(pagesSecret) as SealedSecret | undefined;
    if (id && sealed) {
      try {
        return { id, secret: open(sealed), pages: true };
      } catch {
        logger.error('video connect: the stored LinkedIn Pages app will not decrypt — SOCIAL_TOKEN_KEY rotated?');
        return null;
      }
    }
  }
  const [idField, secretField] = APP_FIELDS[provider];
  const id = pub.get(idField) as string | undefined;
  const sealed = sec.get(secretField) as SealedSecret | undefined;
  if (!id || !sealed) return null;
  try {
    return { id, secret: open(sealed), ads: pub.get('adsApproved') === true };
  } catch {
    logger.error('video connect: the stored app will not decrypt — SOCIAL_TOKEN_KEY rotated?', { provider });
    return null;
  }
}

/** The one address all three networks send people back to. Must match their consoles to the character. */
function redirectUri(): string {
  return `${(process.env.VELOCITY_WEB_ORIGIN ?? 'https://velocityrides.app').replace(/\/+$/, '')}/connect/video`;
}

/**
 * The network's own sign-in page for this provider. Pure. `challenge` is X's
 * PKCE challenge, and `ads` adds X's ads scopes — only once X has approved the
 * app for the Ads API, because X refuses a sign-in that asks for a scope the
 * app does not hold, and that would take the working connect down with it.
 */
export function consentUrl(provider: VideoProvider, appId: string, state: string, redirect: string, challenge?: string, ads = false, adsOnly = false, pages = false): string {
  const q = (params: Record<string, string>) => new URLSearchParams(params).toString();
  if (provider === 'youtube') {
    return `https://accounts.google.com/o/oauth2/v2/auth?${q({
      client_id: appId,
      redirect_uri: redirect,
      response_type: 'code',
      // consent: needed for a refresh token from someone who has granted access before.
      // select_account: always show Google's account and channel pickers, or a signed-in person skips them.
      access_type: 'offline',
      prompt: 'select_account consent',
      scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl',
      state,
    })}`;
  }
  if (provider === 'tiktok') {
    return `https://www.tiktok.com/v2/auth/authorize/?${q({
      client_key: appId,
      response_type: 'code',
      // All three the portal lists, because the portal will not let any of them
      // go and TikTok reads a scope declared but never requested as a mismatch
      // — which is what the app was turned down for on 2026-12-04. video.upload
      // is the drafts destination on the Post to TikTok screen; without it the
      // inbox call comes back `scope_not_authorized`.
      scope: 'user.info.basic,video.publish,video.upload',
      redirect_uri: redirect,
      state,
    })}`;
  }
  if (provider === 'linkedin') {
    return `https://www.linkedin.com/oauth/v2/authorization?${q({
      response_type: 'code',
      client_id: appId,
      redirect_uri: redirect,
      // Only what the app in use actually holds: LinkedIn refuses a sign-in
      // that asks for a scope the app was never granted, and that would take
      // the working connect down with it.
      //
      // The Pages app holds Community Management alone, so it asks for the two
      // organization scopes and nothing else: rw_organization_admin lists the
      // Pages this member administers, w_organization_social posts as one.
      // LinkedIn grants rw_organization_admin, not the read-only
      // r_organization_admin, and refuses the whole sign-in with "Scope
      // ... is not authorized for your application" when asked for a name it
      // never issued. It
      // cannot ask for openid, profile or w_member_social, because Sign In and
      // Share on LinkedIn are products it is not allowed to hold.
      //
      // The first app holds Share on LinkedIn and Sign In, so it asks for
      // openid + profile (so /v2/userinfo can name the account on the card) and
      // w_member_social, which posts as the person. It never held the
      // organization scopes — the Advertising API did not bring them, whatever
      // the comment here used to say, which is why no Page ever came back.
      scope: pages ? 'rw_organization_admin w_organization_social' : 'openid profile w_member_social',
      state,
    })}`;
  }
  if (provider === 'x') {
    return `https://x.com/i/oauth2/authorize?${q({
      response_type: 'code',
      client_id: appId,
      redirect_uri: redirect,
      // tweet.write posts, media uploads the reel, users.read names the account
      // on the card, and offline.access is the only reason the connection
      // outlives the afternoon: without it X issues no refresh token and the
      // access token is dead in two hours.
      // ads.read/ads.write are what the Ads API needs; X says to regenerate
      // every user token after it approves an app, which is this sign-in again.
      scope: adsOnly ? 'ads.read ads.write offline.access' : `tweet.read tweet.write users.read media offline.access${ads ? ' ads.read ads.write' : ''}`,
      state,
      code_challenge: challenge ?? '',
      code_challenge_method: 'S256',
    })}`;
  }
  return `https://business-api.tiktok.com/portal/auth?${q({ app_id: appId, state, redirect_uri: redirect })}`;
}

/** X is the one provider that wants PKCE: a verifier it never sees, and its hash. */
export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/** The provider a state was minted for, from its mark. Pure. */
export function providerOf(state: string): VideoProvider | null {
  if (state.startsWith('xa.')) return 'x';
  return PROVIDERS.find((p) => state.startsWith(`${MARK[p]}.`)) ?? null;
}

/** The state this person started, here, not expired — or a refusal. */
async function ownState(state: string, uid: string) {
  const snap = await stateRef(state).get();
  const s = snap.data();
  if (!snap.exists || s?.uid !== uid || s?.provider !== providerOf(state) || (s?.wid ?? 'velocity') !== currentWorkspace()) {
    throw new HttpsError('permission-denied', 'That sign-in did not start here. Press Continue again.');
  }
  if (((s.expiresAt as Timestamp | undefined)?.toMillis() ?? 0) < Date.now()) {
    throw new HttpsError('deadline-exceeded', 'That sign-in took too long. Press Continue again.');
  }
  return s;
}

/** Exported for its one test: the header here is what made TikTok work. */
export async function exchange(url: string, form: Record<string, string>, headers?: Record<string, string>) {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      // Set by hand, because fetch labels a URLSearchParams body
      // "application/x-www-form-urlencoded;charset=UTF-8" and TikTok answers
      // that with "The request parameters are malformed" — the same body with
      // the plain type is read fine. It is why no TikTok account could ever be
      // connected. Google accepts either.
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    throw new HttpsError('unavailable', `The sign-in could not be finished: ${(e as Error).message}`);
  }
  return (await res.json().catch(() => ({}))) as {
    refresh_token?: string;
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
}

/** Finishing a YouTube or LinkedIn connect means the team posts there from now on. */
async function postThereFromNowOn(platform: 'youtube' | 'linkedin' | 'x') {
  const { platforms } = await getSocialSettings();
  if (!platforms.includes(platform)) await patchSettings({ platforms: [...platforms, platform] });
}

const NO_LASTING_ACCESS = 'The sign-in gave no lasting access. Remove Velocity from the account’s connected apps and try again.';

async function finishTikTok(app: App, code: string, uid: string): Promise<string> {
  const grant = await exchange('https://open.tiktokapis.com/v2/oauth/token/', {
    grant_type: 'authorization_code',
    code,
    client_key: app.id,
    client_secret: app.secret,
    redirect_uri: redirectUri(),
  });
  if (!grant.refresh_token) throw new HttpsError('failed-precondition', grant.error_description || grant.error || NO_LASTING_ACCESS);
  const record = await connectVerifiedAccount('tiktok', { accessToken: grant.refresh_token, clientId: app.id, clientSecret: app.secret }, uid);
  return String(record.displayName ?? '');
}

/** One LinkedIn company Page the signed-in member administers. */
export type LinkedInPage = { id: string; name: string };

/**
 * The Pages this member administers, newest API shape first.
 *
 * An empty list is a real answer, not an error: a member with no Page gets
 * asked whether to post from their personal profile instead. So a refusal here
 * (no organization scope, Development Tier, a revoked admin role) also returns
 * empty rather than failing the whole connect.
 */
export async function linkedinPages(token: string): Promise<LinkedInPage[]> {
  const url =
    'https://api.linkedin.com/v2/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED' +
    '&projection=(elements*(organization~(id,localizedName)))';
  try {
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${token}`, 'x-restli-protocol-version': '2.0.0' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      logger.info('linkedin: no Pages listed', { status: res.status });
      return [];
    }
    const body = (await res.json()) as {
      elements?: { organization?: string; 'organization~'?: { id?: number; localizedName?: string } }[];
    };
    const pages: LinkedInPage[] = [];
    for (const e of body.elements ?? []) {
      const detail = e['organization~'];
      const id = e.organization ?? (detail?.id ? `urn:li:organization:${detail.id}` : '');
      if (id.startsWith('urn:li:organization:')) pages.push({ id, name: detail?.localizedName || id });
    }
    return pages.slice(0, 20);
  } catch (e) {
    logger.info('linkedin: Pages could not be listed', { error: (e as Error).message });
    return [];
  }
}

/**
 * Spend a LinkedIn code. There is no refresh token to ask for — a self-serve
 * app does not get one — so what is stored is the 60-day access token itself,
 * with its own expiry, which is what makes the card able to say "reconnect by
 * the 9th" instead of failing silently on the 61st day.
 *
 * Nothing connects here. The owner's rule (2026-12-13): posts and ads go out
 * from the company Page, never from somebody's personal profile by accident. So
 * the token waits in the state while the Pages come back, exactly as YouTube's
 * channels do — one Page connects itself, several are picked, and none asks the
 * person whether their personal profile is really what they want.
 */
async function finishLinkedIn(app: App, code: string, state: string): Promise<LinkedInPage[]> {
  const grant = await exchange('https://www.linkedin.com/oauth/v2/accessToken', {
    grant_type: 'authorization_code',
    code,
    client_id: app.id,
    client_secret: app.secret,
    redirect_uri: redirectUri(),
  });
  if (!grant.access_token) {
    throw new HttpsError('failed-precondition', grant.error_description || grant.error || 'LinkedIn gave no access.');
  }
  const days = Math.max(1, Math.round((grant.expires_in ?? 60 * 86400) / 86400));
  const pages = await linkedinPages(grant.access_token);
  // shortcut: an unfinished pick leaves this sealed token behind, as YouTube's does; one TTL sweep would clear both.
  await stateRef(state).set({ token: seal(grant.access_token), days, pages }, { merge: true });
  return pages;
}

/** Keep the Page the person chose — or their personal profile, if they said so. */
async function keepLinkedInPage(state: string, uid: string, pageId: string): Promise<string> {
  const s = await ownState(state, uid);
  const pages = (s.pages as LinkedInPage[] | undefined) ?? [];
  const page = pages.find((o) => o.id === pageId);
  if (!s.token || (pageId !== 'personal' && !page)) {
    throw new HttpsError('failed-precondition', 'Pick one of the Pages that sign-in reached.');
  }
  // The Pages app cannot hold Share on LinkedIn, so its token posts nowhere but
  // a Page. Storing it against a personal profile would fail on the first post.
  if (pageId === 'personal' && (await appFor('linkedin'))?.pages) {
    throw new HttpsError('failed-precondition', 'This LinkedIn app posts as a company Page only. Pick the Page.');
  }
  const record = await connectVerifiedAccount(
    'linkedin',
    { accessToken: open(s.token as SealedSecret), externalId: page?.id },
    uid,
    Number(s.days ?? 60),
  );
  await postThereFromNowOn('linkedin');
  await stateRef(state).delete();
  return page?.name ?? String(record.displayName ?? '');
}

/**
 * Spend an X code. X's user access token lasts two hours, so the refresh token
 * is what gets stored, with the app beside it; `offline.access` is what makes
 * one exist at all. The verifier never left our own state document.
 */
async function finishX(app: App, code: string, verifier: string, uid: string, adsOnly: boolean): Promise<string> {
  if (!verifier) throw new HttpsError('failed-precondition', 'That sign-in is missing its proof. Press Continue with X again.');
  const grant = await exchange('https://api.x.com/2/oauth2/token', {
    grant_type: 'authorization_code',
    code,
    client_id: app.id,
    redirect_uri: redirectUri(),
    code_verifier: verifier,
  }, { authorization: `Basic ${Buffer.from(`${app.id}:${app.secret}`).toString('base64')}` });
  if (!grant.refresh_token) {
    throw new HttpsError('failed-precondition', grant.error_description || grant.error || NO_LASTING_ACCESS);
  }
  if (adsOnly) {
    if (!grant.access_token) throw new HttpsError('failed-precondition', 'X did not grant ads access.');
    await db.batch()
      .set(sdb.doc(X_ADS_SECRET), {
        access: seal(grant.access_token), refresh: seal(grant.refresh_token), expiresMs: Date.now() + (grant.expires_in ?? 7200) * 1000,
        clientId: app.id, secret: seal(app.secret),
      })
      .set(sdb.doc(CONFIG_PATH), { x: null, xAdsAuthorized: true }, { merge: true }).commit();
    return 'X Ads';
  }
  const record = await connectVerifiedAccount('x', { accessToken: grant.refresh_token, clientId: app.id, clientSecret: app.secret }, uid);
  await db.batch().delete(sdb.doc(X_ADS_SECRET))
    .set(sdb.doc(CONFIG_PATH), { xAdsAuthorized: app.ads === true }, { merge: true }).commit();
  await postThereFromNowOn('x');
  return String(record.displayName ?? '');
}

/** Spend a Google code and hold the access until the person says which channel: nothing connects by itself. */
async function finishYouTube(app: App, code: string, state: string): Promise<YouTubeChannel[]> {
  const grant = await exchange(GOOGLE_TOKEN, { grant_type: 'authorization_code', code, client_id: app.id, client_secret: app.secret, redirect_uri: redirectUri() });
  if (!grant.refresh_token) throw new HttpsError('failed-precondition', grant.error_description || grant.error || NO_LASTING_ACCESS);
  const channels = await youtubeChannels({ accessToken: grant.refresh_token, clientId: app.id, clientSecret: app.secret });
  if (!channels.length) throw new HttpsError('failed-precondition', 'That Google account has no YouTube channel. Choose the account that owns it.');
  // shortcut: a pick nobody finishes leaves this sealed token behind, as Meta and TikTok Ads do; add a TTL on socialOAuthStates if these pile up.
  await stateRef(state).set({ token: seal(grant.refresh_token), channels }, { merge: true });
  return channels;
}

async function keepChannel(state: string, uid: string, channelId: string): Promise<string> {
  const s = await ownState(state, uid);
  const app = await appFor('youtube');
  if (!app) throw new HttpsError('failed-precondition', 'This connection is not set up yet.');
  if (!s.token || !(s.channels as YouTubeChannel[] | undefined)?.some((c) => c.channelId === channelId)) {
    throw new HttpsError('failed-precondition', 'Pick one of the channels that sign-in reached.');
  }
  const record = await connectVerifiedAccount('youtube', { accessToken: open(s.token as SealedSecret), clientId: app.id, clientSecret: app.secret, externalId: channelId }, uid);
  await postThereFromNowOn('youtube');
  await stateRef(state).delete();
  return String(record.displayName ?? '');
}

/** Spend a TikTok ads code on its long-lived token, and list the ad accounts it reaches. */
async function finishTikTokAds(app: App, code: string, state: string): Promise<AdvertiserChoice[]> {
  const grant = await tiktokAds<{ access_token?: string }>(null, '/oauth2/access_token/', { json: { app_id: app.id, secret: app.secret, auth_code: code } });
  if (!grant.access_token) throw new HttpsError('failed-precondition', 'TikTok gave no lasting access.');
  const listed = await tiktokAds<{ list?: { advertiser_id: string; advertiser_name?: string }[] }>(grant.access_token, '/oauth2/advertiser/get/', {
    query: { app_id: app.id, secret: app.secret },
  });
  const ids = (listed.list ?? []).slice(0, 20);
  if (!ids.length) throw new HttpsError('failed-precondition', 'That TikTok account has no ad accounts.');
  const info = await tiktokAds<{ list?: { advertiser_id: string; name?: string; currency?: string }[] }>(grant.access_token, '/advertiser/info/', {
    query: { advertiser_ids: JSON.stringify(ids.map((a) => a.advertiser_id)), fields: JSON.stringify(['advertiser_id', 'name', 'currency']) },
  });
  const choices = ids.map((a) => {
    const more = info.list?.find((i) => i.advertiser_id === a.advertiser_id);
    return { advertiserId: a.advertiser_id, name: more?.name || a.advertiser_name || a.advertiser_id, currency: more?.currency || 'USD' };
  });
  await stateRef(state).set({ token: seal(grant.access_token), choices }, { merge: true });
  return choices;
}

async function keepAdvertiser(state: string, uid: string, advertiserId: string): Promise<string> {
  const s = await ownState(state, uid);
  const pick = (s.choices as AdvertiserChoice[] | undefined)?.find((c) => c.advertiserId === advertiserId);
  if (!pick || !s.token) throw new HttpsError('failed-precondition', 'Pick one of the ad accounts that sign-in reached.');
  const tiktok: TikTokAdsLink = { ...pick, connectedBy: uid, connectedAtMs: Date.now(), identityId: null, lastError: null };
  await db
    .batch()
    .set(sdb.doc(CONFIG_PATH), { tiktok }, { merge: true })
    .set(sdb.doc(TIKTOK_SECRET_PATH), { token: s.token, updatedAt: FieldValue.serverTimestamp() })
    .delete(stateRef(state))
    .commit();
  return pick.name;
}

const providerSchema = z.enum(PROVIDERS);
const stateSchema = z.string().min(10).max(200);

/** Every step of a connect, one callable: what is set up, start, finish, and (TikTok Ads) pick or leave. */
export const adminVideoConnect = deskCall('any', { timeoutSeconds: 60 }, async (req) => {
  const ctx = requireAuth(req);
  const parsed = z
    .discriminatedUnion('action', [
      z.object({ action: z.literal('state'), provider: providerSchema }),
      z.object({ action: z.literal('start'), provider: providerSchema, xAds: z.boolean().optional() }),
      z.object({ action: z.literal('finish'), code: z.string().min(6).max(3000), state: stateSchema }),
      z.object({ action: z.literal('choose'), state: stateSchema, advertiserId: z.string().min(3).max(40) }),
      z.object({ action: z.literal('channel'), state: stateSchema, channelId: z.string().min(3).max(60) }),
      z.object({ action: z.literal('page'), state: stateSchema, pageId: z.string().min(8).max(80) }),
      z.object({ action: z.literal('disconnect') }),
      z.object({ action: z.literal('creator') }),
    ])
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');
  const input = parsed.data;

  try {
    switch (input.action) {
      case 'state': {
        const app = await appFor(input.provider);
        return { ready: Boolean(app), adsEnabled: app?.ads === true, pagesReady: app?.pages === true, vaultReady: tokenVaultReady(), redirectUri: redirectUri() };
      }
      case 'start': {
        const app = await appFor(input.provider);
        if (!app) throw new HttpsError('failed-precondition', 'This connection is not set up yet.');
        if (input.xAds && (input.provider !== 'x' || !app.ads)) throw new HttpsError('failed-precondition', 'X Ads is not enabled for this Vexa app yet.');
        const state = `${input.xAds ? 'xa' : MARK[input.provider]}.${randomBytes(24).toString('base64url')}`;
        const proof = input.provider === 'x' ? pkce() : null;
        // Preserve a previously connected publishing profile. New ads-only customers need no paid profile lookup.
        const adsOnly = !!input.xAds && (await sdb.doc('socialAccounts/x').get()).get('status') !== 'connected';
        await stateRef(state).set({
          provider: input.provider, adsOnly,
          uid: ctx.uid,
          wid: currentWorkspace(),
          ...(proof ? { verifier: proof.verifier } : {}),
          createdAt: FieldValue.serverTimestamp(),
          expiresAt: Timestamp.fromMillis(Date.now() + STATE_TTL_MS),
        });
        return { url: consentUrl(input.provider, app.id, state, redirectUri(), proof?.challenge, app.ads, adsOnly, app.pages), state };
      }
      case 'finish': {
        const started = await ownState(input.state, ctx.uid);
        const provider = providerOf(input.state)!;
        const app = await appFor(provider);
        if (!app) throw new HttpsError('failed-precondition', 'This connection is not set up yet.');
        if (provider === 'tiktok-ads') {
          const choices = await finishTikTokAds(app, input.code, input.state);
          if (choices.length === 1) return { connected: await keepAdvertiser(input.state, ctx.uid, choices[0].advertiserId), choices: [] };
          return { connected: null, choices };
        }
        if (provider === 'youtube') return { connected: null, choices: [], channels: await finishYouTube(app, input.code, input.state) };
        if (provider === 'linkedin') {
          const pages = await finishLinkedIn(app, input.code, input.state);
          if (app.pages && !pages.length) {
            throw new HttpsError(
              'failed-precondition',
              'That sign-in reached no company Page. On Development Tier LinkedIn only lists Pages administered by this app’s own developers.',
            );
          }
          // One Page and no question: that Page is where the work goes.
          if (pages.length === 1) {
            return { connected: await keepLinkedInPage(input.state, ctx.uid, pages[0]!.id), choices: [], pages: [] };
          }
          return { connected: null, choices: [], pages };
        }
        const connected =
          provider === 'x'
            ? await finishX(app, input.code, String(started.verifier ?? ''), ctx.uid, started.adsOnly === true)
            : await finishTikTok(app, input.code, ctx.uid);
        await stateRef(input.state).delete();
        return { connected, choices: [] };
      }
      case 'choose':
        return { connected: await keepAdvertiser(input.state, ctx.uid, input.advertiserId), choices: [] };
      case 'channel':
        return { connected: await keepChannel(input.state, ctx.uid, input.channelId), choices: [] };
      case 'page':
        return { connected: await keepLinkedInPage(input.state, ctx.uid, input.pageId), choices: [] };
      case 'creator': {
        const credentials = await loadCredentials('tiktok');
        if (!credentials) throw new HttpsError('failed-precondition', 'Connect TikTok first, on Connected accounts.');
        return { ...await tiktokCreatorInfo(credentials), accountId: credentials.externalId };
      }
      case 'disconnect':
        await db.batch().set(sdb.doc(CONFIG_PATH), { tiktok: null }, { merge: true }).delete(sdb.doc(TIKTOK_SECRET_PATH)).commit();
        return { ok: true };
    }
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('failed-precondition', (e as Error).message);
  }
});

/** Store a TikTok, LinkedIn or X app once, for every workspace. Admins only. */
export const adminSetVideoApp = onCall(async (req) => {
  const ctx = requireAdmin(req);
  if (req.data?.action === 'enableXAds') {
    if (!(await appFor('x'))) throw new HttpsError('failed-precondition', 'Set up the X OAuth app first.');
    await appRef('x').set({ adsApproved: true, updatedBy: ctx.uid, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { ok: true, redirectUri: redirectUri() };
  }
  const parsed = z
    .object({
      provider: z.enum(['tiktok', 'tiktok-ads', 'linkedin', 'linkedin-pages', 'x']),
      id: z.string().trim().min(3).max(200),
      secret: z.string().trim().min(8).max(300),
      /** X only: tick once X has approved this app for the Ads API. */
      ads: z.boolean().optional(),
    })
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'The app ID and the secret are both required.');
  if (!tokenVaultReady()) throw new HttpsError('failed-precondition', 'SOCIAL_TOKEN_KEY is not configured.');
  const { provider, id, secret, ads } = parsed.data;
  // The Pages app shares LinkedIn's document — two apps, one card to set up.
  const target: VideoProvider = provider === 'linkedin-pages' ? 'linkedin' : provider;
  const [idField, secretField] = provider === 'linkedin-pages' ? LINKEDIN_PAGES_FIELDS : APP_FIELDS[provider];
  await db
    .batch()
    .set(
      appRef(target),
      { [idField]: id, ...(provider === 'x' ? { adsApproved: ads === true } : {}), updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid },
      { merge: true },
    )
    .set(appSecretRef(target), { [secretField]: seal(secret), updatedAt: FieldValue.serverTimestamp() }, { merge: true })
    .commit();
  return { ok: true, redirectUri: redirectUri() };
});
