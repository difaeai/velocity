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
import { createHash } from 'node:crypto';
import { HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import { z } from 'zod';

import { db, FieldValue, Timestamp } from '../lib/firebase';
import { requireAuth, requireRole } from '../lib/guards';
import { accountCall, deskCall, isHouse, sdb } from './workspace';
import { assertLive, liveNow } from './approvals';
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

// Additional profiles exist only on the admin desk. Existing workers keep reading
// the active profile at the original path, including accounts connected before this feature.
const savedProfiles = (platform: Platform) => sdb.collection(`socialAccountAlternates/${platform}/profiles`);
const profileKey = (id: string) => createHash('sha256').update(id).digest('hex');

async function storeConnection(platform: Platform, profile: FirebaseFirestore.DocumentData, secret: FirebaseFirestore.DocumentData) {
  await db.runTransaction(async (tx) => {
    const active = accountRef(platform);
    const credential = credentialRef(platform);
    const xChanged = platform === 'x' && (await tx.get(active)).get('externalId') !== profile.externalId;
    if (isHouse()) {
      const [old, token] = await tx.getAll(active, credential);
      const oldId = (old.get('externalId') || token.get('externalId')) as string | undefined;
      if (old.get('multipleProfiles') || (oldId && token.exists && oldId !== profile.externalId)) profile = { ...profile, multipleProfiles: true };
      if (oldId && token.exists && oldId !== profile.externalId) {
        const saved = savedProfiles(platform).doc(profileKey(oldId));
        tx.set(saved, old.data()!);
        tx.set(saved.collection('secret').doc('credentials'), token.data()!);
      }
      // Re-authorising an already saved identity moves it back to active.
      const returning = savedProfiles(platform).doc(profileKey(profile.externalId));
      tx.delete(returning);
      tx.delete(returning.collection('secret').doc('credentials'));
    }
    if (xChanged) tx.set(sdb.doc('system/socialAds'), { x: null }, { merge: true });
    tx.set(active, profile);
    tx.set(credential, secret);
  });
}

/** Read back the sealed credential for a connected account. */
export async function loadCredentials(platform: Platform, externalId?: string): Promise<PlatformCredentials | null> {
  if (!tokenVaultReady()) return null;
  let snap = await credentialRef(platform).get();
  if (externalId && snap.get('externalId') !== externalId) {
    if (!isHouse()) return null;
    snap = await savedProfiles(platform).doc(profileKey(externalId)).collection('secret').doc('credentials').get();
  }
  if (!snap.exists) return null;
  const data = snap.data() as {
    accessToken: SealedSecret;
    clientSecret?: SealedSecret;
    externalId?: string;
    clientId?: string;
    noPage?: boolean;
  };
  try {
    return {
      accessToken: open(data.accessToken),
      externalId: data.externalId,
      clientId: data.clientId,
      clientSecret: data.clientSecret ? open(data.clientSecret) : undefined,
      // Absent on every credential connected through a Page, which is correct.
      noPage: data.noPage,
      rotate: async (refreshToken) => {
        await db.runTransaction(async (tx) => {
          const active = credentialRef(platform);
          const current = await tx.get(active);
          const target = current.get('externalId') === data.externalId ? active
            : isHouse() && data.externalId ? savedProfiles(platform).doc(profileKey(data.externalId)).collection('secret').doc('credentials') : null;
          if (!target) return;
          const existing = target === active ? current : await tx.get(target);
          if (existing.exists && open(existing.get('accessToken')) === open(data.accessToken)) {
            tx.update(target, { accessToken: seal(refreshToken), updatedAt: FieldValue.serverTimestamp() });
          }
        });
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

export const vexaListSocialProfiles = accountCall(async (req) => {
  const multiple = isHouse() && requireAuth(req).role === 'admin';
  const active = await sdb.collection('socialAccounts').get();
  const platforms = await Promise.all(PLATFORMS.map(async (platform) => {
    const record = active.docs.find((d) => d.id === platform);
    const saved = multiple ? (await savedProfiles(platform).get()).docs : [];
    return {
      platform, label: ADAPTERS[platform].label,
      active: record && record.get('status') !== 'disconnected' ? { name: record.get('displayName') || platform, status: record.get('status') } : null,
      saved: saved.map((d) => ({ key: d.id, name: d.get('displayName') || platform })),
    };
  }));
  return { multiple, platforms };
});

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
async function markAccountError(platform: Platform, message: string, credentials: PlatformCredentials): Promise<void> {
  await db.runTransaction(async (tx) => {
    const ref = accountRef(platform);
    const secret = await tx.get(credentialRef(platform));
    if (secret.exists && open(secret.get('accessToken')) === credentials.accessToken) {
      tx.set(ref, { status: 'error', lastError: message.slice(0, 500), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
  });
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
    if (e instanceof PlatformError && !e.message.startsWith('Network error')) await markAccountError(platform, e.message, credentials);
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
    // Which route connected this, so the console offers the one button that
    // would actually work: "Reconnect with Facebook" on an account connected
    // without a Page asks for a Page the customer does not have.
    ...(platform === 'instagram' ? { noPage: Boolean(credentials.noPage) } : {}),
    tokenHint: fingerprint(credentials.accessToken),
    tokenExpiresAt: opts.expiresInDays
      ? Timestamp.fromMillis(now.toMillis() + opts.expiresInDays * 86_400_000)
      : null,
    lastVerifiedAt: now,
    lastError: null,
    connectedBy: opts.uid,
    updatedAt: FieldValue.serverTimestamp(),
  };


  if (opts.persist) {
    // A full overwrite, not a merge: reconnecting with fewer fields (say a
    // YouTube refresh token without the client secret) must not silently keep
    // the previous run's values around.
    await storeConnection(platform, publicRecord, {
      accessToken: seal(credentials.accessToken),
      ...(credentials.clientSecret ? { clientSecret: seal(credentials.clientSecret) } : {}),
      ...(credentials.clientId ? { clientId: credentials.clientId } : {}),
      ...(credentials.noPage ? { noPage: true } : {}),
      // The id the network *confirmed*, not the one that was typed — Instagram
      // and Facebook both echo back the canonical id, and publishing must use it.
      externalId: profile.externalId,
      updatedAt: FieldValue.serverTimestamp(),
    });
  } else {
    await db.runTransaction(async (tx) => {
      const active = accountRef(platform);
      const [current, token] = await tx.getAll(active, credentialRef(platform));
      if (token.get('externalId') === profile.externalId && current.get('status') !== 'disconnected') {
        tx.set(active, { ...publicRecord, tokenExpiresAt: current.get('tokenExpiresAt') ?? null }, { merge: true });
      }
    });
  }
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
    // Without the account's name: the policy promises that it goes when the account is disconnected.
    await db.collection('auditLogs').add({
      type: 'social.connected',
      actor: uid,
      platform,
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
  await assertLive(platform);

  const credentials: PlatformCredentials = {
    accessToken: rest.accessToken.trim(),
    externalId: rest.externalId?.trim() || undefined,
    clientId: rest.clientId?.trim() || undefined,
    clientSecret: rest.clientSecret?.trim() || undefined,
  };

  const record = await connectVerifiedAccount(platform, credentials, ctx.uid, expiresInDays);
  return { ok: true, account: { ...record, lastVerifiedAt: Date.now(), updatedAt: Date.now() } };
});

/** Swap or remove one saved profile. Never accept a workspace or document path from the client. */
export const adminManageSocialProfile = accountCall(async (req) => {
  requireRole(req, 'admin');
  if (!isHouse()) throw new HttpsError('permission-denied', 'Additional accounts belong to the admin desk.');
  const parsed = z.object({ platform: platformSchema, key: z.string().regex(/^[a-f0-9]{64}$/), action: z.enum(['activate', 'remove']) }).safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Choose a saved account.');
  const { platform, key, action } = parsed.data;
  const saved = savedProfiles(platform).doc(key);
  const savedToken = saved.collection('secret').doc('credentials');
  if (action === 'remove' && platform === 'youtube' && (await saved.get()).exists) {
    await forgetYouTubeData(false, key);
  }
  await db.runTransaction(async (tx) => {
    const active = accountRef(platform);
    const token = credentialRef(platform);
    const [next, nextToken, previous, previousToken] = await tx.getAll(saved, savedToken, active, token);
    if (!next.exists || !nextToken.exists) throw new HttpsError('not-found', 'That saved account has changed. Refresh the list.');
    if (action === 'activate') {
      if (previousToken.exists && previous.get('externalId')) {
        const backup = savedProfiles(platform).doc(profileKey(previous.get('externalId')));
        tx.set(backup, previous.data()!);
        tx.set(backup.collection('secret').doc('credentials'), previousToken.data()!);
      }
      tx.set(active, { ...next.data(), multipleProfiles: true });
      tx.set(token, nextToken.data()!);
    }
    tx.delete(saved);
    tx.delete(savedToken);
  });
  return { ok: true };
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
    await markAccountError(platform, message, credentials);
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
export async function forgetYouTubeData(clearProfile = true, removedKey?: string): Promise<void> {
  const comments = await sdb.collection('socialComments').where('platform', '==', 'youtube').get();
  // Older records have no channel attribution and are included in the purge.
  const belongs = (id: unknown) => !removedKey || typeof id !== 'string' || profileKey(id) === removedKey;
  const removedComments = comments.docs.filter((d) => belongs(d.get('accountId')));
  // 500 writes is a batch's ceiling, and a busy channel can pass it.
  for (let i = 0; i < removedComments.length; i += 400) {
    const batch = db.batch();
    for (const doc of removedComments.slice(i, i + 400)) batch.delete(doc.ref);
    await batch.commit();
  }
  // The video id a publish returned is YouTube API Data too — Google said so
  // explicitly on 2026-11-29, after we had tried to keep it as the business's
  // own record of what it posted. So the whole YouTube result goes with it; the
  // piece, its words and its picture stay, because those were never YouTube's.
  const posts = await sdb.collection('socialPosts').get();
  const withVideo = posts.docs.filter((d) => d.get('results.youtube') !== undefined && belongs(d.get('results.youtube.accountId')));
  for (let i = 0; i < withVideo.length; i += 400) {
    const batch = db.batch();
    for (const doc of withVideo.slice(i, i + 400)) {
      batch.update(doc.ref, { 'results.youtube': FieldValue.delete() });
    }
    await batch.commit();
  }

  if (clearProfile) await accountRef('youtube').set(
    { displayName: '', handle: null, externalId: '', followers: null, avatarUrl: null },
    { merge: true },
  );
  logger.info('social: youtube data forgotten on disconnect', {
    comments: comments.size,
    videos: withVideo.length,
  });
}

/** Forget a credential entirely. The profile row stays, marked disconnected. */
export const adminDisconnectSocialAccount = accountCall(async (req) => {
  const ctx = requireAuth(req);
  const parsed = z.object({ platform: platformSchema, externalId: z.string().max(200).optional() }).safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');
  const { platform } = parsed.data;

  const credential = credentialRef(platform);
  const previous = await credential.get();
  const externalId = previous.get('externalId') as string | undefined;
  if (parsed.data.externalId && externalId !== parsed.data.externalId) throw new HttpsError('aborted', 'The active profile changed. Refresh and choose again.');
  if (platform === 'youtube' && previous.exists) await forgetYouTubeData(false, externalId ? profileKey(externalId) : undefined);
  const batch = db.batch();
  if (previous.exists) batch.delete(credential, { lastUpdateTime: previous.updateTime });
  else return { ok: true };
  if (platform === 'x') batch.delete(sdb.doc('system/socialAds/secret/xOAuth')).set(sdb.doc('system/socialAds'), { x: null, xAdsAuthorized: false }, { merge: true });
  batch.set(
    accountRef(platform),
    {
      status: 'disconnected',
      ...(platform === 'youtube' ? { displayName: '', handle: null, externalId: '', followers: null, avatarUrl: null } : {}),
      tokenHint: null,
      tokenExpiresAt: null,
      lastError: null,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await batch.commit();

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
export const adminGetSocialConnectSchema = accountCall(async () => {
  return {
    vaultReady: tokenVaultReady(),
    // Every connector's approval state, on the one call the Connected accounts
    // page already makes: a connector waiting on a review has to say so before
    // the customer presses Connect, not after the platform refuses them.
    live: await liveNow(),
    platforms: PLATFORMS.map((p) => ({
      platform: p,
      label: ADAPTERS[p].label,
      canPublishVideo: Boolean(ADAPTERS[p].publish),
      fields: ADAPTERS[p].fields,
    })),
  };
});
