/**
 * Velocity — passenger CNIC verification.
 * ----------------------------------------------------------------------------
 * Every rider is asked for their CNIC now, not only the ones sending a parcel:
 * knowing who is in the car is the safety promise the app is sold on. The app
 * asks at sign-in and nags with a red marker until a card is in (see
 * src/ui/CnicGate.tsx) — but it does not stop anybody travelling, so the gate
 * below is still the courier flow's alone.
 *
 * Flow: submit (front + back photo + CNIC number) → the expiry date is read off
 * the card HERE, at submit, so an expired card comes straight back and the
 * rider can fix it while they still have it in their hand → `pending` → an
 * admin approves or rejects in the dashboard → `verified` / `rejected`. Only
 * `verified` opens the courier flow. A rejected user may resubmit.
 *
 * Why the machine does not approve: it reads dates, and the questions that
 * matter for a courier — are these photographs legible, is the number on the
 * card the number typed, is this person who they say — are the admin's. A card
 * that is merely *not expired* is not a verified identity, and the two must not
 * be confused.
 *
 * The status lives on users/{uid}.cnicVerification so any surface can read it
 * in one document get, and is mirrored into `cnicVerifications/{uid}` so the
 * admin dashboard can list the review queue without scanning every user.
 *
 * Clients can never write these fields: the users/ rules whitelist excludes
 * `cnicVerification`, so status only ever changes through these callables.
 * ----------------------------------------------------------------------------
 */
import { onCall } from '../lib/sessionCallable';
import { z } from 'zod';

import { db, FieldValue } from '../lib/firebase';
import { docId, invalid, requireAdmin, requireAuth } from '../lib/guards';
import { notifyUser } from '../lib/fcm';
import { readDriverDocumentForPrecheck } from '../lib/driverVerificationLocal';
import {
  CNIC_REQUIRED_MESSAGE,
  cnicObjectName,
  cnicOnFile,
  expiredCnicReason,
} from '../domain/cnicVerification';
import { HttpsError } from 'firebase-functions/v2/https';

/** 13 digits, hyphenated: 12345-1234567-1 — the format printed on the card. */
const CNIC_RE = /^\d{5}-\d{7}-\d$/;

export type CnicStatus = 'pending' | 'verified' | 'rejected';

const submitSchema = z.object({
  cnicNumber: z.string().trim().regex(CNIC_RE, 'CNIC must look like 12345-1234567-1'),
  fullName: z.string().trim().min(2).max(100),
  frontUrl: z.string().url().max(2048),
  backUrl: z.string().url().max(2048),
  /**
   * Storage object names, beside the download URLs. The engine reads bytes out
   * of the bucket, not over HTTP, so it needs the path. Optional: an app build
   * from before this existed still submits, it just skips the expiry read.
   */
  frontPath: z.string().trim().max(512).optional(),
  backPath: z.string().trim().max(512).optional(),
});

const reviewSchema = z.object({
  uid: docId,
  approve: z.boolean(),
  reason: z.string().trim().max(300).optional(),
});

/** Reject document URLs that don't live in our own Storage bucket. */
function isOwnStorageUrl(url: string): boolean {
  return (
    url.startsWith('https://firebasestorage.googleapis.com/') ||
    url.startsWith('https://storage.googleapis.com/')
  );
}

/**
 * Shared gate. Any flow that requires a verified identity calls this and gets a
 * precise error the UI can act on, rather than a generic denial.
 */
export async function requireCnicVerified(uid: string): Promise<void> {
  const snap = await db.collection('users').doc(uid).get();
  const v = snap.data()?.cnicVerification as { status?: CnicStatus } | undefined;

  if (v?.status === 'verified') return;
  if (v?.status === 'pending') {
    invalid('Your CNIC is still being reviewed. You can book couriers once it is approved.');
  }
  if (v?.status === 'rejected') {
    invalid('Your CNIC verification was rejected. Please submit it again to book couriers.');
  }
  invalid('Verify your CNIC before sending or receiving a courier.');
}

/**
 * Why the card in this photograph is refused, or null to let it through. The
 * rules are in domain/cnicVerification.ts; this reads the date for them.
 */
async function refuseCard(uid: string, path: string): Promise<string | null> {
  if (cnicObjectName(uid, path) === null) {
    invalid('That CNIC photo does not belong to your account.');
  }
  const image = await readDriverDocumentForPrecheck('cnicFront', path);
  // No read at all is not a refusal: see expiredCnicReason.
  return image ? expiredCnicReason(image.dates.expiryDate) : null;
}

/**
 * No ride without an identity card (owner, 2026-12-31).
 *
 * For the booking paths that do not already hold the rider's profile. Where one
 * is in hand — assertRiderCanBook, joinPoolRide, joinPoolRideRequest — the
 * predicate is applied inline instead, because this read would be a second one
 * of a document the caller is already looking at.
 *
 * `pending` passes: see cnicOnFile. This gate asks for a card, not for an
 * admin's verdict — that is requireCnicVerified, above, and couriers only.
 */
export async function requireCnicOnFile(uid: string): Promise<void> {
  const snap = await db.collection('users').doc(uid).get();
  if (!cnicOnFile(snap.data()?.cnicVerification)) {
    throw new HttpsError('failed-precondition', CNIC_REQUIRED_MESSAGE);
  }
}

export const submitCnicVerification = onCall(
  // The reader decodes an image and runs OCR in-process; same budget as the
  // driver precheck, which runs the identical engine.
  { timeoutSeconds: 120, memory: '2GiB' },
  async (req) => {
    const { uid } = requireAuth(req);
    const input = submitSchema.safeParse(req.data);
    if (!input.success) invalid(input.error.issues[0]?.message ?? 'Invalid CNIC details.');
    const { cnicNumber, fullName, frontUrl, backUrl, frontPath, backPath } = input.data!;

    for (const url of [frontUrl, backUrl]) {
      if (!isOwnStorageUrl(url)) invalid('CNIC photos must be uploaded to Velocity Rides storage.');
    }

    const userRef = db.collection('users').doc(uid);
    const existing = (await userRef.get()).data()?.cnicVerification as
      | { status?: CnicStatus }
      | undefined;

    // Already-verified users have nothing to do; a pending one must wait rather
    // than resubmit and reset the admin's queue position.
    if (existing?.status === 'verified') invalid('Your CNIC is already verified.');
    if (existing?.status === 'pending') invalid('Your CNIC is already awaiting review.');

    // The one check the machine makes, before anything is filed: a card that ran
    // out is sent back now rather than after a day in the queue.
    const rejectionReason = frontPath ? await refuseCard(uid, frontPath) : null;

    const record = {
      status: (rejectionReason ? 'rejected' : 'pending') as CnicStatus,
      cnicNumber,
      fullName,
      frontUrl,
      backUrl,
      frontPath: frontPath ?? null,
      backPath: backPath ?? null,
      submittedAt: FieldValue.serverTimestamp(),
      reviewedAt: rejectionReason ? FieldValue.serverTimestamp() : null,
      // Marks the refusal as the machine's own, so the dashboard never reads it
      // as an admin's decision.
      reviewedBy: rejectionReason ? 'system' : null,
      rejectionReason,
    };

    await Promise.all([
      userRef.set({ cnicVerification: record }, { merge: true }),
      // Review queue for the admin dashboard. An expired card never reaches it:
      // the queue lists `pending`, and there is nothing for a human to decide.
      db.collection('cnicVerifications').doc(uid).set({ uid, ...record }),
    ]);

    return { ok: true, status: record.status, rejectionReason };
  });

export const adminReviewCnicVerification = onCall(async (req) => {
  requireAdmin(req);
  const input = reviewSchema.safeParse(req.data);
  if (!input.success) invalid(input.error.message);
  const { uid, approve, reason } = input.data!;

  const queueRef = db.collection('cnicVerifications').doc(uid);
  const snap = await queueRef.get();
  if (!snap.exists) invalid('No CNIC submission found for this user.');

  const status: CnicStatus = approve ? 'verified' : 'rejected';
  const patch = {
    status,
    reviewedAt: FieldValue.serverTimestamp(),
    reviewedBy: req.auth!.uid,
    rejectionReason: approve ? null : (reason ?? 'Your CNIC could not be verified.'),
  };

  await Promise.all([
    db.collection('users').doc(uid).set(
      { cnicVerification: { ...snap.data(), ...patch } },
      { merge: true },
    ),
    queueRef.update(patch),
  ]);

  await notifyUser(
    uid,
    approve ? 'CNIC verified ✅' : 'CNIC verification rejected',
    approve
      ? 'You can now send and receive couriers.'
      : (reason ?? 'Please submit clearer photos of your CNIC.'),
    'ride',
  );

  return { ok: true, status };
});
