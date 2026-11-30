/**
 * Connecting the social accounts.
 *
 * A connection is a paste, not a redirect: the admin gives the desk a token
 * (and whatever id that network needs), and the backend immediately spends it
 * on a read call. If the network answers with a profile, the credential is
 * real and we store it sealed; if it doesn't, nothing is written and the admin
 * sees the network's own complaint. That means the console can never show
 * "connected" for a credential that would fail at publish time.
 *
 * The profile half of the record lives at `socialAccounts/{platform}` and the
 * console reads it live. The credential half lives one level down at
 * `socialAccounts/{platform}/secret/credentials`, encrypted, and the security
 * rules deny every client read of it — see firestore.rules.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import { z } from 'zod';

import { db, FieldValue, Timestamp } from '../lib/firebase';
import { requireAuth } from '../lib/guards';
import { deskCall, sdb } from './workspace';
import { ADAPTERS, PlatformError } from './platforms';
import { fingerprint, open, seal, tokenVaultReady, type SealedSecret } from './secrets';
import {
  PLATFORMS,
  VIDEO_CAPABLE,
  supports,
  type ContentFormat,
  type Platform,
  type PlatformCredentials,
} from './types';

const platformSchema = z.enum(PLATFORMS);

const connectSchema = z.object({
  platform: platformSchema,
  accessToken: z.string().min(10).max(5000),
  externalId: z.string().max(200).optional(),
  clientId: z.string().max(500).optional(),
  clientSecret: z.string().max(500).optional(),
  /** Optional manual expiry, for networks that don't report one. */
  expiresInDays: z.number().int().min(1).max(3650).optional(),
});

const accountRef = (platform: Platform) => sdb.doc(`socialAccounts/${platform}`);
const credentialRef = (platform: Platform) => sdb.doc(`socialAccounts/${platform}/secret/credentials`);

/** Read back the sealed credential for a connected account. */
export async function loadCredentials(platform: Platform): Promise<PlatformCredentials | null> {
  if (!tokenVaultReady()) return null;
  const snap = await credentialRef(platform).get();
  if (!snap.exists) return null;
  const data = snap.data() as {
    accessToken: SealedSecret;
    clientSecret?: SealedSecret;
    externalId?: string;
    clientId?: string;
  };
  try {
    return {
      accessToken: open(data.accessToken),
      externalId: data.externalId,
      clientId: data.clientId,
      clientSecret: data.clientSecret ? open(data.clientSecret) : undefined,
      rotate: async (refreshToken) => {
        await credentialRef(platform).set({ accessToken: seal(refreshToken), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      },
    };
  } catch (e) {
    logger.error('social: could not decrypt credentials — has SOCIAL_TOKEN_KEY been rotated?', {
      platform,
      e,
    });
    return null;
  }
}

/** Every platform with a working credential right now. */
export async function connectedPlatforms(): Promise<Platform[]> {
  const snap = await sdb.collection('socialAccounts').where('status', '==', 'connected').get();
  return snap.docs.map((d) => d.id as Platform).filter((p) => PLATFORMS.includes(p));
}

/** The connected platforms that can take this particular format. */
export async function publishableAccounts(format?: ContentFormat): Promise<Platform[]> {
  const connected = await connectedPlatforms();
  if (!format) return connected.filter((p) => VIDEO_CAPABLE.includes(p));
  return connected.filter((p) => supports(p, format));
}

/** Record a failure on the account so the console stops claiming it works. */
export async function markAccountError(platform: Platform, message: string): Promise<void> {
  await accountRef(platform)
    .set({ status: 'error', lastError: message.slice(0, 500), updatedAt: FieldValue.serverTimestamp() }, { merge: true })
    .catch(() => undefined);
}

/**
 * A failed call takes the account offline only when the credential itself
 * fails its own profile read.
 *
 * Meta answers "does not exist, cannot be loaded due to missing permissions, or
 * does not support this operation" about ONE story or deleted post too. Read as
 * an account problem, that single reply flagged a working Instagram account on
 * 2026-10-24 and every post after it skipped Instagram. A network hiccup on the
 * re-check proves nothing either way, so it flags nothing.
 */
export async function flagIfDead(platform: Platform, credentials: PlatformCredentials, message: string): Promise<void> {
  if (!/token|expired|permission|oauth|scope|session/i.test(message)) return;
  try {
    await ADAPTERS[platform].verify(credentials);
  } catch (e) {
    if (e instanceof PlatformError && !e.message.startsWith('Network error')) await markAccountError(platform, e.message);
  }
}

/**
 * Hourly: an account marked broken whose stored credential answers again goes
 * back to connected by itself. Connect once and it stays connected — only a
 * credential the network itself refuses (password changed, app removed, Page
 * role lost) keeps the red badge, and that one needs a person anyway.
 */
export async function healAccounts(): Promise<void> {
  const snap = await sdb.collection('socialAccounts').where('status', '==', 'error').get();
  for (const doc of snap.docs) {
    const platform = doc.id as Platform;
    if (!PLATFORMS.includes(platform)) continue;
    const credentials = await loadCredentials(platform);
    if (!credentials) continue;
    try {
      await verifyAndStore(platform, credentials, { persist: false, uid: (doc.get('connectedBy') as string) ?? 'system' });
      logger.info('social: an account answered again and is connected', { platform });
    } catch {
      /* still refused — the red badge and its reason stay */
    }
  }
}

/**
 * Verify a credential against the live network and write the profile it
 * returns. Shared by connect (with freshly pasted values) and re-verify (with
 * the stored ones).
 */
async function verifyAndStore(
  platform: Platform,
  credentials: PlatformCredentials,
  opts: { persist: boolean; uid: string; expiresInDays?: number },
): Promise<Record<string, unknown>> {
  const adapter = ADAPTERS[platform];
  const profile = await adapter.verify(credentials);

  const now = Timestamp.now();
  const publicRecord = {
    platform,
    status: 'connected' as const,
    displayName: profile.displayName,
    handle: profile.handle,
    externalId: profile.externalId,
    followers: profile.followers,
    avatarUrl: profile.avatarUrl,
    canPublishVideo: Boolean(adapter.publish),
    tokenHint: fingerprint(credentials.accessToken),
    tokenExpiresAt: opts.expiresInDays
      ? Timestamp.fromMillis(now.toMillis() + opts.expiresInDays * 86_400_000)
      : null,
    lastVerifiedAt: now,
    lastError: null,
    connectedBy: opts.uid,
    updatedAt: FieldValue.serverTimestamp(),
  };

  const batch = db.batch();
  batch.set(accountRef(platform), publicRecord, { merge: true });
  if (opts.persist) {
    // A full overwrite, not a merge: reconnecting with fewer fields (say a
    // YouTube refresh token without the client secret) must not silently keep
    // the previous run's values around.
    batch.set(credentialRef(platform), {
      accessToken: seal(credentials.accessToken),
      ...(credentials.clientSecret ? { clientSecret: seal(credentials.clientSecret) } : {}),
      ...(credentials.clientId ? { clientId: credentials.clientId } : {}),
      // The id the network *confirmed*, not the one that was typed — Instagram
      // and Facebook both echo back the canonical id, and publishing must use it.
      externalId: profile.externalId,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();

  return publicRecord;
}

/**
 * Prove a credential, seal it, write the audit line — the whole of "connect",
 * minus the parsing.
 *
 * Pulled out of the callable below so the one-click Instagram flow in `meta.ts`
 * lands in exactly the same place a pasted token does. A second storage path
 * would be a second way to end up with a credential that was never verified.
 */
export async function connectVerifiedAccount(
  platform: Platform,
  credentials: PlatformCredentials,
  uid: string,
  expiresInDays?: number,
): Promise<Record<string, unknown>> {
  if (!tokenVaultReady()) {
    throw new HttpsError(
      'failed-precondition',
      'The SOCIAL_TOKEN_KEY secret is not configured, so access tokens cannot be stored safely.',
    );
  }

  try {
    const record = await verifyAndStore(platform, credentials, { persist: true, uid, expiresInDays });
    await db.collection('auditLogs').add({
      type: 'social.connected',
      actor: uid,
      platform,
      displayName: record.displayName,
      createdAt: FieldValue.serverTimestamp(),
    });
    return record;
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    const message = e instanceof PlatformError ? e.message : (e as Error).message;
    logger.warn('social: connect rejected', { platform, message });
    throw new HttpsError('failed-precondition', `${ADAPTERS[platform].label} rejected the credential: ${message}`);
  }
}

/** Paste a credential, prove it, keep it. */
export const adminConnectSocialAccount = deskCall('any', async (req) => {
  const ctx = requireAuth(req);
  const parsed = connectSchema.safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');
  const { platform, expiresInDays, ...rest } = parsed.data;

  const credentials: PlatformCredentials = {
    accessToken: rest.accessToken.trim(),
    externalId: rest.externalId?.trim() || undefined,
    clientId: rest.clientId?.trim() || undefined,
    clientSecret: rest.clientSecret?.trim() || undefined,
  };

  const record = await connectVerifiedAccount(platform, credentials, ctx.uid, expiresInDays);
  return { ok: true, account: { ...record, lastVerifiedAt: Date.now(), updatedAt: Date.now() } };
});

/** Re-check a stored credential — the console's "is this still good?" button. */
export const adminVerifySocialAccount = deskCall('any', async (req) => {
  const ctx = requireAuth(req);
  const parsed = z.object({ platform: platformSchema }).safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');
  const { platform } = parsed.data;

  const credentials = await loadCredentials(platform);
  if (!credentials) throw new HttpsError('not-found', 'That account is not connected.');

  try {
    await verifyAndStore(platform, credentials, { persist: false, uid: ctx.uid });
    return { ok: true };
  } catch (e) {
    const message = e instanceof PlatformError ? e.message : (e as Error).message;
    await markAccountError(platform, message);
    throw new HttpsError('failed-precondition', message);
  }
});

/**
 * Everything we hold that came from the YouTube Data API, gone.
 *
 * The YouTube API Services Developer Policies (III.D.2.c, III.E.4.g) give us
 * seven calendar days from the moment someone disconnects, so this runs there
 * and then rather than on a sweep. The other networks keep the channel name and
 * picture until the workspace is deleted, which is what their own terms and our
 * privacy policy say; YouTube is the one that may not.
 *
 * What survives is the record that a piece was published and the video's own id,
 * because that is the business's own content on its own channel — the privacy
 * policy says so in the same breath.
 */
export async function forgetYouTubeData(): Promise<void> {
  const comments = await sdb.collection('socialComments').where('platform', '==', 'youtube').get();
  // 500 writes is a batch's ceiling, and a busy channel can pass it.
  for (let i = 0; i < comments.docs.length; i += 400) {
    const batch = db.batch();
    for (const doc of comments.docs.slice(i, i + 400)) batch.delete(doc.ref);
    await batch.commit();
  }
  // The video id a publish returned is YouTube API Data too — Google said so
  // explicitly on 2026-11-29, after we had tried to keep it as the business's
  // own record of what it posted. So the whole YouTube result goes with it; the
  // piece, its words and its picture stay, because those were never YouTube's.
  const posts = await sdb.collection('socialPosts').get();
  const withVideo = posts.docs.filter((d) => d.get('results.youtube') !== undefined);
  for (let i = 0; i < withVideo.length; i += 400) {
    const batch = db.batch();
    for (const doc of withVideo.slice(i, i + 400)) {
      batch.update(doc.ref, { 'results.youtube': FieldValue.delete() });
    }
    await batch.commit();
  }

  await accountRef('youtube').set(
    { displayName: '', handle: null, externalId: '', followers: null, avatarUrl: null },
    { merge: true },
  );
  logger.info('social: youtube data forgotten on disconnect', {
    comments: comments.size,
    videos: withVideo.length,
  });
}

/** Forget a credential entirely. The profile row stays, marked disconnected. */
export const adminDisconnectSocialAccount = deskCall('any', async (req) => {
  const ctx = requireAuth(req);
  const parsed = z.object({ platform: platformSchema }).safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');
  const { platform } = parsed.data;

  const batch = db.batch();
  batch.delete(credentialRef(platform));
  batch.set(
    accountRef(platform),
    {
      status: 'disconnected',
      tokenHint: null,
      tokenExpiresAt: null,
      lastError: null,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await batch.commit();
  if (platform === 'youtube') await forgetYouTubeData();

  await db.collection('auditLogs').add({
    type: 'social.disconnected',
    actor: ctx.uid,
    platform,
    createdAt: FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

/**
 * What the connect form should ask for, per network — kept on the backend so
 * the console never gets out of step with what the adapters actually need.
 */
export const adminGetSocialConnectSchema = deskCall('any', async () => {
  return {
    vaultReady: tokenVaultReady(),
    platforms: PLATFORMS.map((p) => ({
      platform: p,
      label: ADAPTERS[p].label,
      canPublishVideo: Boolean(ADAPTERS[p].publish),
      fields: ADAPTERS[p].fields,
    })),
  };
});
