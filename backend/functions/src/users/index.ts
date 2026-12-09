/**
 * User lifecycle and role management.
 */
import * as functionsV1 from 'firebase-functions/v1';
import { onCall } from '../lib/sessionCallable';
import { directoryRef } from '../auth/pinSession';
import { logger } from 'firebase-functions';
import { z } from 'zod';

import { auth, db, FieldValue } from '../lib/firebase';
import { docId, invalid, requireAdmin, requireAuth } from '../lib/guards';
import { broadcastNotification } from '../lib/fcm';
import { Role } from '../domain/types';

/**
 * Runs when a new Firebase Auth account is created. Provisions the canonical
 * profile + wallet. (gen1 trigger — works on any Firebase project without an
 * Identity Platform upgrade.)
 *
 * It fills in only what is missing, and it never writes claims. The callables
 * that create accounts (admin-made and franchise drivers, admin-made
 * passengers, Studio sign-up) set a role and write these docs themselves,
 * often before this trigger runs: the old blind overwrite turned both
 * admin-made drivers in prod back into 'passenger' users docs and dropped their
 * phone numbers. A missing role claim means passenger everywhere — the app,
 * the backend guard and the rules all default to it — so only the code that
 * grants a role ever writes one, and nothing can race it.
 */
export const onUserCreate = functionsV1.auth.user().onCreate(async (user) => {
  const { uid, email, phoneNumber, displayName, photoURL } = user;

  const now = FieldValue.serverTimestamp();
  const userRef = db.doc(`users/${uid}`);
  const walletRef = db.doc(`wallets/${uid}`);
  await db.runTransaction(async (tx) => {
    const [profile, wallet] = await Promise.all([tx.get(userRef), tx.get(walletRef)]);
    if (!profile.exists) {
      tx.set(userRef, {
        uid,
        role: 'passenger',
        email: email ?? null,
        phoneNumber: phoneNumber ?? null,
        displayName: displayName ?? 'New User',
        photoURL: photoURL ?? null,
        gender: 'unspecified',
        createdAt: now,
        updatedAt: now,
      });
    }
    if (!wallet.exists) tx.set(walletRef, { uid, balance: 0, currency: 'PKR', createdAt: now, updatedAt: now });
  });
  logger.info('Provisioned new user', { uid });
});

/** Removes the user's app data when their auth account is deleted. */
export const onUserDelete = functionsV1.auth.user().onDelete(async (user) => {
  await db.doc(`users/${user.uid}`).delete().catch(() => undefined);
  const pinAccount = db.collection('pinAccounts').doc(user.uid);
  const phone = (await pinAccount.get()).get('phone') as string | undefined;
  if (phone) {
    const directory = directoryRef(phone);
    await db.runTransaction(async tx => {
      if ((await tx.get(directory)).get('uid') === user.uid) tx.delete(directory);
    });
    await db.recursiveDelete(pinAccount);
  }
  logger.info('Cleaned up deleted user', { uid: user.uid });
});

const setUserRoleSchema = z.object({
  targetUid: docId,
  role: z.enum(['passenger', 'driver', 'admin']),
});

/**
 * Admin-only: assign a role to a user. This is the ONLY supported path to
 * granting elevated privileges, and it is itself guarded by requireAdmin.
 */
export const setUserRole = onCall(async (req) => {
  const admin = requireAdmin(req);
  const parsed = setUserRoleSchema.safeParse(req.data);
  if (!parsed.success) {
    invalid('Provide a valid targetUid and role.');
  }
  const { targetUid, role } = parsed.data;

  await applyRole(targetUid, role);

  await db.collection('auditLogs').add({
    type: 'role.set',
    actor: admin.uid,
    targetUid,
    role,
    createdAt: FieldValue.serverTimestamp(),
  });

  logger.info('Role updated', { actor: admin.uid, targetUid, role });
  return { ok: true, targetUid, role };
});

const registerFcmTokenSchema = z.object({
  token: z.string().min(10).max(512),
  platform: z.enum(['ios', 'android', 'web']).optional(),
});

/**
 * Mobile: register or refresh an FCM token for the signed-in user.
 *
 * `invoker: 'public'` covers the service being (re)created. It does NOT repair
 * a lost binding: a deploy that UPDATES a callable never touches its IAM. This
 * one lost its allUsers invoker in October 2026 and Cloud Run answered 401
 * before our code ran, so no phone could register for pushes — call rings and
 * ride alerts included. Restoring it takes an IAM grant on the service
 * (`gcloud run services add-iam-policy-binding … --member=allUsers
 * --role=roles/run.invoker`), not a redeploy.
 */
export const registerFcmToken = onCall({ invoker: 'public' }, async (req) => {
  const ctx = requireAuth(req);
  const parsed = registerFcmTokenSchema.safeParse(req.data);
  if (!parsed.success) invalid('Provide a valid FCM token.');
  const { token, platform } = parsed.data;

  await db.doc(`users/${ctx.uid}/fcmTokens/${token.slice(-20)}`).set({
    token,
    platform: platform ?? 'android',
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

const banPassengerSchema = z.object({
  passengerId: docId,
  banned: z.boolean(),
});

/**
 * The flag alone enforced nothing. A disabled Auth account cannot sign in or
 * refresh its token, which stops it everywhere at once; revoking ends the
 * session within the hour its current token has left.
 */
export async function setAccountDisabled(uid: string, disabled: boolean): Promise<void> {
  try {
    await auth.updateUser(uid, { disabled });
    if (disabled) await auth.revokeRefreshTokens(uid);
  } catch (e) {
    // An account deleted since has nothing left to disable.
    if ((e as { code?: string }).code !== 'auth/user-not-found') throw e;
  }
}

/** Admin-only: ban or unban a passenger. */
export const banPassenger = onCall({ invoker: 'public' }, async (req) => {
  const admin = requireAdmin(req);
  const parsed = banPassengerSchema.safeParse(req.data);
  if (!parsed.success) invalid('Provide a valid passengerId and banned flag.');
  const { passengerId, banned } = parsed.data;

  await db.doc(`users/${passengerId}`).set(
    { banned, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  await setAccountDisabled(passengerId, banned);
  await db.collection('auditLogs').add({
    type: banned ? 'passenger.banned' : 'passenger.unbanned',
    actor: admin.uid,
    targetUid: passengerId,
    createdAt: FieldValue.serverTimestamp(),
  });
  logger.info('banPassenger', { actor: admin.uid, passengerId, banned });
  return { ok: true };
});

const resolveDisputeSchema = z.object({
  disputeId: docId,
  resolution: z.string().max(500),
  refundAmount: z.number().min(0).optional(),
});

/** Admin-only: resolve a dispute, optionally credit passenger wallet. */
export const resolveDispute = onCall({ invoker: 'public' }, async (req) => {
  const admin = requireAdmin(req);
  const parsed = resolveDisputeSchema.safeParse(req.data);
  if (!parsed.success) invalid('Invalid dispute resolution input.');
  const { disputeId, resolution, refundAmount } = parsed.data;

  await db.runTransaction(async tx => {
    const disputeRef = db.doc(`disputes/${disputeId}`);
    const snap = await tx.get(disputeRef);
    if (!snap.exists) invalid('Dispute not found.');
    const passengerId = snap.get('passengerId') as string | undefined;

    tx.set(disputeRef, {
      status: 'resolved',
      resolution,
      resolvedBy: admin.uid,
      resolvedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    if (refundAmount && refundAmount > 0 && passengerId) {
      const walletRef = db.doc(`wallets/${passengerId}`);
      tx.set(walletRef, { balance: FieldValue.increment(refundAmount), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      const txRef = db.collection(`wallets/${passengerId}/transactions`).doc();
      tx.set(txRef, {
        type: 'dispute_refund',
        amount: refundAmount,
        disputeId,
        resolvedBy: admin.uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    }
  });

  logger.info('resolveDispute', { actor: admin.uid, disputeId, resolution, refundAmount });
  return { ok: true };
});

const createDisputeSchema = z.object({
  tripId:      docId,
  category:    z.enum(['fare', 'behaviour', 'safety', 'lost_item', 'other']).default('other'),
  description: z.string().min(5).max(1000),
});

/**
 * Passenger or driver raises a dispute about a trip they were part of.
 * Shows up live on the admin dashboard Disputes page, where it is resolved
 * via resolveDispute (optionally crediting a refund to the passenger wallet).
 */
export const createDispute = onCall(async (req) => {
  const ctx = requireAuth(req);
  const parsed = createDisputeSchema.safeParse(req.data);
  if (!parsed.success) invalid('Provide a tripId and a description (5–1000 chars).');
  const { tripId, category, description } = parsed.data!;

  const tripSnap = await db.doc(`trips/${tripId}`).get();
  if (!tripSnap.exists) invalid('Trip not found.');
  const passengerId = tripSnap.get('passengerId') as string | undefined;
  const driverId    = tripSnap.get('driverId') as string | undefined;
  if (ctx.uid !== passengerId && ctx.uid !== driverId) {
    invalid('You were not part of this trip.');
  }

  const dupe = await db.collection('disputes')
    .where('tripId', '==', tripId)
    .where('raisedBy', '==', ctx.uid)
    .where('status', '==', 'open')
    .limit(1)
    .get();
  if (!dupe.empty) invalid('You already have an open dispute for this trip.');

  const [passengerSnap, driverSnap] = await Promise.all([
    passengerId ? db.doc(`users/${passengerId}`).get() : Promise.resolve(null),
    driverId ? db.doc(`users/${driverId}`).get() : Promise.resolve(null),
  ]);

  const ref = db.collection('disputes').doc();
  await ref.set({
    tripId,
    passengerId:   passengerId ?? null,
    passengerName: passengerSnap?.get('displayName') ?? null,
    driverId:      driverId ?? null,
    driverName:    driverSnap?.get('displayName') ?? tripSnap.get('driverInfo.name') ?? null,
    raisedBy:      ctx.uid,
    raisedByRole:  ctx.uid === passengerId ? 'passenger' : 'driver',
    category,
    description,
    fare:          tripSnap.get('fare') ?? null,
    status:        'open',
    createdAt:     FieldValue.serverTimestamp(),
  });

  logger.info('createDispute', { actor: ctx.uid, tripId, category });
  return { ok: true, disputeId: ref.id };
});

// ── Admin passenger CRUD ───────────────────────────────────────────────────

const adminCreatePassengerSchema = z.object({
  displayName: z.string().min(1).max(120),
  email:       z.string().email().optional(),
  phone:       z.string().min(6).max(20).optional(),
  gender:      z.enum(['male', 'female', 'other', 'unspecified']).optional(),
  password:    z.string().min(6).max(64).optional(),
}).refine(d => d.email || d.phone, { message: 'Provide email or phone.' });

/** Admin-only: manually create a passenger account. */
export const adminCreatePassenger = onCall(async (req) => {
  const admin = requireAdmin(req);
  const parsed = adminCreatePassengerSchema.safeParse(req.data);
  if (!parsed.success) invalid(parsed.error.errors[0]?.message ?? 'Invalid input.');
  const { displayName, email, phone, gender, password } = parsed.data;

  // Create Firebase Auth account — onUserCreate trigger provisions Firestore doc
  const userRecord = await auth.createUser({
    displayName,
    email:       email   ?? undefined,
    phoneNumber: phone   ?? undefined,
    password:    password ?? undefined,
  });

  // Patch gender if supplied (trigger sets 'unspecified' by default)
  if (gender && gender !== 'unspecified') {
    await db.doc(`users/${userRecord.uid}`).set(
      { gender, updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
  }

  await db.collection('auditLogs').add({
    type: 'passenger.created',
    actor: admin.uid,
    targetUid: userRecord.uid,
    createdAt: FieldValue.serverTimestamp(),
  });

  logger.info('adminCreatePassenger', { actor: admin.uid, uid: userRecord.uid });
  return { ok: true, uid: userRecord.uid };
});

const adminUpdatePassengerSchema = z.object({
  passengerId: docId,
  displayName: z.string().min(1).max(120).optional(),
  email:       z.string().email().optional(),
  gender:      z.enum(['male', 'female', 'other', 'unspecified']).optional(),
  role:        z.enum(['passenger', 'driver', 'admin']).optional(),
});

/** Admin-only: update a passenger's profile fields. */
export const adminUpdatePassenger = onCall(async (req) => {
  const admin = requireAdmin(req);
  const parsed = adminUpdatePassengerSchema.safeParse(req.data);
  if (!parsed.success) invalid('Invalid update input.');
  const { passengerId, displayName, email, gender, role } = parsed.data;

  // Update Firebase Auth record
  const authPatch: { displayName?: string; email?: string } = {};
  if (displayName) authPatch.displayName = displayName;
  if (email)       authPatch.email       = email;
  if (Object.keys(authPatch).length) {
    await auth.updateUser(passengerId, authPatch);
  }

  // Update Firestore profile
  const firestorePatch: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
  if (displayName) firestorePatch.displayName = displayName;
  if (email)       firestorePatch.email       = email;
  if (gender)      firestorePatch.gender      = gender;
  await db.doc(`users/${passengerId}`).set(firestorePatch, { merge: true });

  // Role change (updates custom claim)
  if (role) await applyRole(passengerId, role);

  await db.collection('auditLogs').add({
    type: 'passenger.updated',
    actor: admin.uid,
    targetUid: passengerId,
    changes: { displayName, email, gender, role },
    createdAt: FieldValue.serverTimestamp(),
  });

  logger.info('adminUpdatePassenger', { actor: admin.uid, passengerId });
  return { ok: true };
});

const adminDeletePassengerSchema = z.object({
  passengerId: docId,
});

/** Admin-only: permanently delete a passenger's Auth account + Firestore data. */
export const adminDeletePassenger = onCall(async (req) => {
  const admin = requireAdmin(req);
  const parsed = adminDeletePassengerSchema.safeParse(req.data);
  if (!parsed.success) invalid('Provide passengerId.');
  const { passengerId } = parsed.data;

  // onUserDelete trigger handles Firestore cleanup
  await auth.deleteUser(passengerId);

  await db.collection('auditLogs').add({
    type: 'passenger.deleted',
    actor: admin.uid,
    targetUid: passengerId,
    createdAt: FieldValue.serverTimestamp(),
  });

  logger.info('adminDeletePassenger', { actor: admin.uid, passengerId });
  return { ok: true };
});

/** Sets a user's custom claim + mirrors the role onto their profile doc. */
export async function applyRole(targetUid: string, role: Role): Promise<void> {
  const existing = await auth.getUser(targetUid);
  const claims = { ...(existing.customClaims ?? {}), role };
  await auth.setCustomUserClaims(targetUid, claims);
  await db.doc(`users/${targetUid}`).set(
    { role, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
}

export { uploadUserPhoto } from './uploadPhoto';

// ── Admin: broadcast push notification to all/segment of users ───────────────

const sendPushSchema = z.object({
  title:  z.string().min(1).max(120),
  body:   z.string().min(1).max(500),
  type:   z.enum(['ride', 'promo', 'system', 'wallet']).default('system'),
  target: z.enum(['all', 'passengers', 'drivers']).default('all'),
});

export const adminSendPushNotification = onCall(
  { timeoutSeconds: 540 },
  async (req) => {
    requireAdmin(req);
    const parsed = sendPushSchema.safeParse(req.data);
    if (!parsed.success) invalid('Invalid notification data: ' + parsed.error.message);
    const { title, body, type, target } = parsed.data!;

    const roleFilter = target === 'all' ? 'all'
      : target === 'passengers' ? 'passenger'
      : 'driver';

    const sent = await broadcastNotification(
      title, body, type as 'ride' | 'promo' | 'system' | 'wallet',
      roleFilter as 'passenger' | 'driver' | 'all',
    );

    await db.collection('auditLogs').add({
      type:      'notification.broadcast',
      actor:     req.auth?.uid,
      target,
      title,
      body,
      sentCount: sent,
      createdAt: FieldValue.serverTimestamp(),
    });

    logger.info('adminSendPushNotification', { target, sent });
    return { ok: true, sent };
  },
);
