/**
 * Velocity Studio — a customer deleting their own account.
 *
 * Both app stores require this to be possible from inside the app, without an
 * email or a phone call, and to actually delete rather than open a request
 * (App Store 5.1.1(v), Play's Data safety). The Vexa app's Profile screen
 * offered the button and did nothing at all; this is what it calls.
 *
 * What goes: the workspace this person owns and everything under it (their
 * content, leads, campaigns, what the desk learned), their `studioUsers`
 * record, and the sign-in itself.
 *
 * What stays: the `studioPayments` rows, because money that changed hands is a
 * record the business has to keep — but the person is taken out of them, so
 * what is left is an amount, a date and a plan under an id that no longer
 * belongs to anybody.
 *
 * A workspace somebody else owns is never touched: this deletes the caller.
 */
import { getAuth } from 'firebase-admin/auth';
import { logger } from 'firebase-functions';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

import { db } from '../lib/firebase';
import { requireAuth } from '../lib/guards';
import { workspaceRef } from '../social/workspace';

export const studioDeleteAccount = onCall(async (req) => {
  const ctx = requireAuth(req);
  const { uid } = ctx;

  // The workspace, found the way the rest of Studio finds it: owned by this
  // person, whatever `studioUsers.wid` happens to say.
  const owned = await db.collection('workspaces').where('ownerUid', '==', uid).get();
  for (const ws of owned.docs) {
    // Everything under it goes with it: the desk's own collections are
    // subcollections, so a recursive delete is the only thing that empties them.
    await db.recursiveDelete(workspaceRef(ws.id));
  }

  await db.recursiveDelete(db.doc(`studioUsers/${uid}`));

  // The payments stay as figures; the person comes out of them.
  const paid = await db.collection('studioPayments').where('uid', '==', uid).get();
  for (let i = 0; i < paid.docs.length; i += 400) {
    const batch = db.batch();
    for (const row of paid.docs.slice(i, i + 400)) {
      batch.update(row.ref, { email: null, business: null, uid: `deleted:${row.id}`, accountDeletedAtMs: Date.now() });
    }
    await batch.commit();
  }

  // Last, because everything above needs the caller to still exist if it fails.
  try {
    await getAuth().deleteUser(uid);
  } catch (e) {
    logger.error('studio: account data deleted but the sign-in remains', { uid, error: e instanceof Error ? e.message : String(e) });
    throw new HttpsError('internal', 'Your work is deleted, but the sign-in could not be removed. Write to us and we will finish it.');
  }

  logger.info('studio: account deleted by its owner', { uid, workspaces: owned.size, payments: paid.size });
  return { ok: true, workspaces: owned.size };
});
