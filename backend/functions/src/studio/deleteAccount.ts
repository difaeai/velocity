import { getAuth } from 'firebase-admin/auth';
import { logger } from 'firebase-functions';
import { HttpsError, onCall } from '../lib/sessionCallable';

import { db, storage } from '../lib/firebase';
import { requireAuth } from '../lib/guards';
import { HOUSE } from '../social/scope';

async function removeMatching(collection: string, field: string, value: string) {
  const query = db.collection(collection).where(field, '==', value).limit(300);
  for (;;) {
    const page = await query.get();
    if (page.empty) return;
    const batch = db.batch();
    for (const row of page.docs) batch.delete(row.ref, { lastUpdateTime: row.updateTime });
    await batch.commit();
  }
}

export const studioDeleteAccount = onCall({ invoker: 'public', timeoutSeconds: 120 }, async (req) => {
  const { uid, token } = requireAuth(req);
  const age = Date.now() / 1000 - Number(token.auth_time);
  if (!Number.isFinite(age) || age > 300 || age < -60) {
    throw new HttpsError('failed-precondition', 'Sign in again to confirm account deletion.');
  }

  const identity = getAuth();
  const user = await identity.getUser(uid).catch((error) => {
    if (error.code === 'auth/user-not-found') return null;
    throw error;
  });
  if (!user) return { ok: true, workspaces: 0 };
  const ride = await db.doc(`users/${uid}`).get();
  // Auth provisions a passenger stub for every Vexa signup. A phone or an explicit
  // ride role, unlike that stub, belongs to a separate Velocity identity.
  const shared = Boolean(user.phoneNumber || user.customClaims?.role || ride.get('phoneNumber') || ride.get('onboardingComplete') || ride.get('role') === 'driver' || ride.get('role') === 'admin');
  const owned = await db.collection('workspaces').where('ownerUid', '==', uid).get();
  const bucket = storage.bucket();
  for (const ws of owned.docs) {
    if (ws.id === HOUSE) throw new HttpsError('failed-precondition', 'The shared admin desk belongs to the organization.');
    // Keep ownership discoverable until the external files and routing records
    // have gone, so a failed attempt can safely resume on the next request.
    await ws.ref.update({ suspended: true, accessUntilMs: 0, deleting: true });
    await Promise.all([
      bucket.deleteFiles({ prefix: `workspaces/${ws.id}/` }),
      removeMatching('vexaPages', 'wid', ws.id),
      removeMatching('vexaNumbers', 'wid', ws.id),
      removeMatching('agentWaLines', 'wid', ws.id),
      removeMatching('agentCallKeys', 'wid', ws.id),
      removeMatching('socialOAuthStates', 'wid', ws.id),
      removeMatching('storeConnectStates', 'wid', ws.id),
      removeMatching('socialSafetyReports', 'workspace', ws.id),
      // Who did what here and when stays on record; the email address, the notes and the WhatsApp ids in it go.
      db.collection('auditLogs').where('wid', '==', ws.id).get()
        .then((log) => Promise.all(log.docs.map((row) => row.ref.update({ detail: null, phoneNumberId: null, wabaId: null })))),
    ]);
    // recursiveDelete(document) may remove the parent even when some children
    // fail. Keep the ownership row until every child collection is empty.
    for (const collection of await ws.ref.listCollections()) await db.recursiveDelete(collection);
    await ws.ref.delete();
  }

  await Promise.all([
    bucket.deleteFiles({ prefix: `studioSignup/${uid}/` }),
    removeMatching('socialOAuthStates', 'uid', uid),
    removeMatching('contentReports', 'uid', uid),
    removeMatching('socialSafetyReports', 'reportedBy', uid),
    // Older rows carry the connected account's name.
    db.collection('auditLogs').where('actor', '==', uid).where('type', '==', 'social.connected').get()
      .then((log) => Promise.all(log.docs.map((row) => row.ref.delete()))),
    db.doc(`studioEmailCodes/${uid}`).delete(),
    db.doc(`studioPriceClocks/u_${uid}`).delete(),
    db.recursiveDelete(db.doc(`studioUsers/${uid}`)),
  ]);

  const paid = await db.collection('studioPayments').where('uid', '==', uid).get();
  for (let i = 0; i < paid.size; i += 300) {
    const batch = db.batch();
    for (const row of paid.docs.slice(i, i + 300)) {
      // Keep accounting fields only. Receipt paths, payment notes and receipt
      // analysis can each identify the person even after removing the email.
      const financial: Record<string, unknown> = {};
      for (const field of ['plan','billing','method','kind','amountUsd','amountPkr','credits','status','createdAtMs','decidedAtMs']) {
        if (row.get(field) !== undefined) financial[field] = row.get(field);
      }
      batch.set(row.ref, { ...financial, status: financial.status === 'pending' ? 'rejected' : (financial.status ?? null),
        uid: `deleted:${row.id}`, email: null, business: null, accountDeletedAtMs: Date.now() });
    }
    await batch.commit();
  }

  if (shared) {
    const { ws: _removed, ...claims } = user.customClaims ?? {};
    await identity.setCustomUserClaims(uid, claims);
    // Removing the ws claim and its workspace is sufficient. Revoking every
    // refresh token here would also sign the person out of Velocity Rides.
  } else {
    await identity.deleteUser(uid);
  }
  logger.info('studio: owner completed account deletion', { workspaces: owned.size });
  return { ok: true, workspaces: owned.size };
});
