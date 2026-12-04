/**
 * Velocity Ambassador Program — the code a recruit types in.
 * ----------------------------------------------------------------------------
 * This was the Partner Program's `partners/referrals.ts` until the owner
 * removed Earn with Velocity from the app (2026-12-03). The ambassador half of
 * that file lives on here, because an ambassador's salary is decided by how
 * many people typed their code: `usersOnboarded` is written inside the claim
 * transaction, where the event becomes true, and nowhere else.
 *
 * THE CALLABLE NAMES ARE THE OLD ONES ON PURPOSE
 * `claimPartnerReferral`, `getMyReferral` and `previewPartnerFleet` are what
 * every app build already in people's hands calls. Renaming them would make an
 * installed app fail on a screen that still works perfectly well, so the names
 * stay and the fleets they used to speak of are gone.
 *
 * The fleet guards (device farming, no-completed-rides, duplicate CNIC) went
 * with the fleets: they protected a per-ride commission, and an ambassador
 * earns nothing per ride. What is kept is what still decides money — a code
 * must be live, nobody may redeem their own, and one account counts once and
 * for ever.
 * ----------------------------------------------------------------------------
 */
import { onCall } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import { z } from 'zod';

import { db, FieldValue } from '../lib/firebase';
import { invalid, requireAuth } from '../lib/guards';

const claimSchema = z.object({
  code: z.string().trim().min(4).max(10),
  /** Stable per-install id from the client, recorded on the edge for support. */
  deviceId: z.string().trim().min(8).max(200).optional(),
});

const previewSchema = z.object({ code: z.string().trim().min(4).max(10) });

/** Normalizes whatever the user typed or pasted into the canonical code form. */
export function normalizeCode(raw: string): string {
  return raw.trim().replace(/\D/g, '');
}

/** The live ambassador holding this code, or null. */
async function ambassadorByCode(code: string) {
  const snap = await db
    .collection('ambassadors')
    .where('referralCode', '==', code)
    .limit(1)
    .get();
  return snap.empty ? null : snap.docs[0];
}

/**
 * Redeem an ambassador's code. Called from the Referral code screen, which the
 * passenger's profile and the driver's drawer both open.
 */
export const claimPartnerReferral = onCall(async (req) => {
  const { uid } = requireAuth(req);
  const parsed = claimSchema.safeParse(req.data);
  if (!parsed.success) invalid('Enter the 5-digit referral code.');
  const code = normalizeCode(parsed.data.code);
  const deviceId = parsed.data.deviceId ?? null;

  const ambassadorSnap = await ambassadorByCode(code);
  if (!ambassadorSnap) invalid('That referral code does not exist.');
  const ambassadorId = ambassadorSnap.id;
  if (ambassadorSnap.get('status') !== 'approved') {
    invalid('That referral code is no longer active.');
  }
  if (ambassadorId === uid) invalid('You cannot use your own referral code.');

  const edgeRef = db.doc(`ambassador_referrals/${uid}`);
  await db.runTransaction(async (tx) => {
    const existing = await tx.get(edgeRef);
    // One account counts for one ambassador, once and for ever: this number is
    // what unlocks a salary.
    if (existing.exists) invalid('Your account is already linked to a referral code.');
    const now = FieldValue.serverTimestamp();
    tx.set(edgeRef, {
      uid,
      ambassadorId,
      code,
      deviceId,
      boundAt: now,
    });
    tx.set(
      db.doc(`ambassadors/${ambassadorId}`),
      { usersOnboarded: FieldValue.increment(1), updatedAt: now },
      { merge: true },
    );
  });

  logger.info('Ambassador referral bound', { uid, ambassadorId });
  return {
    ok: true,
    fleetId: null,
    partnerName: (ambassadorSnap.get('fullName') as string) ?? null,
  };
});

/**
 * Public: whose code is this? Shown before the recruit commits to it, and
 * deliberately no PII beyond a display name.
 */
export const previewPartnerFleet = onCall(async (req) => {
  const parsed = previewSchema.safeParse(req.data);
  if (!parsed.success) invalid('Invalid referral code.');
  const code = normalizeCode(parsed.data.code);

  const snap = await ambassadorByCode(code);
  if (!snap) invalid('That referral code does not exist.');
  if (snap.get('status') !== 'approved') invalid('That referral code is no longer active.');

  return {
    ok: true,
    code,
    partnerName: (snap.get('fullName') as string) ?? 'A Velocity Rides ambassador',
  };
});

/** The code this account is already linked to, if any. */
export const getMyReferral = onCall(async (req) => {
  const { uid } = requireAuth(req);

  const snap = await db.doc(`ambassador_referrals/${uid}`).get();
  if (!snap.exists) return { ok: true, bound: false };

  const ambassador = await db.doc(`ambassadors/${snap.get('ambassadorId')}`).get();
  return {
    ok: true,
    bound: true,
    code: snap.get('code') as string,
    partnerName: (ambassador.get('fullName') as string) ?? 'The person who invited you',
    boundAt: (snap.get('boundAt') as FirebaseFirestore.Timestamp | null)?.toMillis() ?? null,
  };
});
