import { createHash, randomBytes } from 'node:crypto';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { auth, db, FieldValue, Timestamp } from '../lib/firebase';

const ACCESS_MS = 15 * 60_000;
const REFRESH_MS = 90 * 86_400_000;
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(32).toString('hex');
export const accountRef = (uid: string) => db.collection('pinAccounts').doc(uid);
export const deviceRef = (uid: string, device: string) =>
  accountRef(uid).collection('devices').doc(device);
export const directoryRef = (phone: string) => db.collection('pinDirectory').doc(digest(phone));

export function audit(req: CallableRequest, event: string, device: string, uid?: string) {
  return {
    event,
    device,
    uid: uid ?? null,
    ip: req.rawRequest.ip ?? null,
    at: FieldValue.serverTimestamp(),
  };
}

export function issueSession(
  tx: FirebaseFirestore.Transaction,
  uid: string,
  device: string,
  epoch: number,
  family = secret(),
  expires = Date.now() + REFRESH_MS,
) {
  const refreshToken = secret();
  const pinUntil = Date.now() + ACCESS_MS;
  tx.set(db.collection('pinRefresh').doc(digest(refreshToken)), {
    uid,
    device,
    epoch,
    family,
    spent: false,
    expireAt: Timestamp.fromMillis(expires),
  });
  tx.set(
    deviceRef(uid, device),
    { family, epoch, lastSeenAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  return {
    uid,
    refreshToken,
    claims: { pinDevice: device, pinFamily: family, pinEpoch: epoch, pinUntil },
  };
}

export async function sessionResponse(s: ReturnType<typeof issueSession>) {
  const customToken = await auth.createCustomToken(s.uid, s.claims);
  return { customToken, uid: s.uid, refreshToken: s.refreshToken, accessUntil: s.claims.pinUntil };
}

const expired = () => new HttpsError('unauthenticated', 'Please sign in again.');
export const rotatePinSession = onCall(async (req) => {
  const { refreshToken, deviceId } = req.data ?? {};
  if (
    typeof refreshToken !== 'string' ||
    !/^[a-f0-9]{64}$/.test(refreshToken) ||
    typeof deviceId !== 'string' ||
    deviceId.length > 64
  )
    throw expired();
  const ref = db.collection('pinRefresh').doc(digest(refreshToken));
  const device = digest(deviceId);
  const result = await db.runTransaction(async (tx) => {
    const token = await tx.get(ref);
    if (
      !token.exists ||
      token.get('expireAt').toMillis() <= Date.now() ||
      token.get('device') !== device
    )
      throw expired();
    const uid = token.get('uid') as string;
    const [account, trusted] = await tx.getAll(accountRef(uid), deviceRef(uid, device));
    const epoch = token.get('epoch') as number;
    const family = token.get('family') as string;
    if (account.get('epoch') !== epoch || trusted.get('family') !== family) throw expired();
    if (token.get('spent')) {
      tx.update(trusted.ref, { family: null });
      tx.create(db.collection('pinAudit').doc(), audit(req, 'refresh_reuse', device, uid));
      return null;
    }
    tx.update(ref, { spent: true });
    return issueSession(tx, uid, device, epoch, family, token.get('expireAt').toMillis());
  });
  if (!result) throw expired();
  // A disabled/deleted account cannot exchange the custom token with Firebase.
  return sessionResponse(result);
});

export const endPinSession = onCall(async (req) => {
  const identity = req.auth;
  if (!identity) throw expired();
  const { pinDevice, pinFamily, pinEpoch } = identity.token;
  await db.runTransaction(async (tx) => {
    const account = await tx.get(accountRef(identity.uid));
    if (!account.exists) return; // Legacy session, before PIN enrollment.
    if (typeof pinDevice !== 'string' || typeof pinFamily !== 'string') throw expired();
    const trusted = await tx.get(deviceRef(identity.uid, pinDevice));
    if (account.get('epoch') !== pinEpoch || trusted.get('family') !== pinFamily) throw expired();
    if (req.data?.all === true) {
      if (identity.token.pinUntil <= Date.now()) throw expired();
      tx.update(account.ref, { epoch: pinEpoch + 1 });
    } else {
      tx.update(trusted.ref, { family: null });
    }
    tx.create(
      db.collection('pinAudit').doc(),
      audit(req, req.data?.all === true ? 'logout_all' : 'logout', pinDevice, identity.uid),
    );
  });
  if (req.data?.all === true) await auth.revokeRefreshTokens(identity.uid);
  return { ok: true };
});
