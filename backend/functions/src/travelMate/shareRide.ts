/**
 * Velocity — Travel Partner — Phase 5 shareable ride links (callable, v2)
 * ----------------------------------------------------------------------------
 * shareTravelMateRide     — a passenger with a Travel Partner profile turns one of
 *                           their trips into a shareable ride. Optionally tied
 *                           to a commute group, in which case a ride card is
 *                           posted into the group chat so every member sees it.
 * getSharedTravelMateRide — resolve a share link: ride snapshot + whether the
 *                           caller is eligible to book (travel partner of the
 *                           sharer or fellow group member).
 * bookSharedTravelMateRide — join the shared ride as a co-rider. Regular users
 *                           (no Travel Partner profile) and non-partners are
 *                           rejected with a reason the app can act on.
 *
 * Identity wall: reads the sharer's own trip once to snapshot the route; all
 * writes stay inside travelMate* collections. The driver sees nothing new.
 *
 * Wire-up:
 *   export { shareTravelMateRide, getSharedTravelMateRide, bookSharedTravelMateRide }
 *     from './travelMate/shareRide';
 * ----------------------------------------------------------------------------
 */
import { onCall, HttpsError, CallableRequest } from '../lib/sessionCallable';
import * as admin from 'firebase-admin';
import { z } from 'zod';

import { sendToUser } from '../lib/fcm';
import { joinPoolTripAsRider } from '../trips/poolShare';
import { poolJoinGenderGate } from '../trips/enRoute';
import { firstNameOf } from '../trips/poolRoster';
import { docId } from '../lib/guards';

if (!admin.apps.length) admin.initializeApp();
const db = admin.firestore();
const REGION = 'asia-south1';

function pairId(a: string, b: string): string { return [a, b].sort().join('_'); }

async function areMatched(a: string, b: string): Promise<boolean> {
  const snap = await db.doc(`travelMateMatches/${pairId(a, b)}`).get();
  return snap.exists && (snap.data()!.status ?? 'active') === 'active';
}

async function isGroupMember(groupId: string, uid: string): Promise<boolean> {
  const snap = await db.doc(`travelMateGroups/${groupId}`).get();
  return snap.exists && ((snap.data()!.members ?? []) as string[]).includes(uid);
}

interface MemberInfo { displayName: string; photoURL: string | null }

async function requireProfile(uid: string): Promise<MemberInfo> {
  const snap = await db.doc(`travelMateProfiles/${uid}`).get();
  if (!snap.exists) {
    throw new HttpsError('failed-precondition', 'Travel Partner profile required.', { reason: 'no_profile' });
  }
  const p = snap.data()!;
  return { displayName: p.displayName ?? 'Travel Partner', photoURL: p.photoURL ?? null };
}

// ---------------------------------------------------------------------------
// groupId is nullish, not optional: the mobile Firebase SDK encodes absent
// optional fields as null on the wire, which plain .optional() rejects.
const ShareInput = z.object({
  tripId: docId,
  groupId: docId.nullish(),
});

export const shareTravelMateRide = onCall({ region: REGION }, async (req: CallableRequest) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in required.');
  const uid = req.auth.uid;
  const parsed = ShareInput.safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid share request.');
  const { tripId, groupId } = parsed.data;

  const me = await requireProfile(uid);

  const tripSnap = await db.doc(`trips/${tripId}`).get();
  if (!tripSnap.exists) throw new HttpsError('not-found', 'Trip not found.');
  const trip = tripSnap.data()!;
  if (trip.passengerId !== uid) throw new HttpsError('permission-denied', 'You can only share your own ride.');
  if (trip.status === 'cancelled' || trip.status === 'completed') {
    throw new HttpsError('failed-precondition', 'This ride is no longer active.');
  }

  if (groupId && !(await isGroupMember(groupId, uid))) {
    throw new HttpsError('permission-denied', 'You are not a member of this group.');
  }

  // Idempotent: reuse an existing open share for the same trip by the same user.
  const existing = await db.collection('travelMateSharedRides')
    .where('tripId', '==', tripId)
    .where('sharerUid', '==', uid)
    .where('status', '==', 'open')
    .limit(1)
    .get();
  if (!existing.empty) return { shareId: existing.docs[0].id, reused: true };

  const settings = (await db.doc('config/travelMateSettings').get()).data() || {};
  const maxCoRiders: number = settings.maxGroupSize ?? 4;
  const riderSnap = await db.doc(`users/${uid}`).get();

  const now = admin.firestore.FieldValue.serverTimestamp();
  const ref = db.collection('travelMateSharedRides').doc();
  await ref.set({
    tripId,
    groupId: groupId ?? null,
    sharerUid: uid,
    sharerInfo: me,
    pickup: {
      lat: trip.pickup?.lat ?? null,
      lng: trip.pickup?.lng ?? null,
      address: trip.pickup?.address ?? '',
    },
    dropoff: {
      lat: trip.dropoff?.lat ?? null,
      lng: trip.dropoff?.lng ?? null,
      address: trip.dropoff?.address ?? '',
    },
    rideType: trip.rideType ?? null,
    // A pool ride seats partners through the pool (seats, fares, driver's OK);
    // a solo ride lets them ride along on the sharer's fare.
    pool: trip.pool === true,
    fare: trip.fare ?? trip.offeredFare ?? null,
    coRiders: [uid],
    coRiderInfo: { [uid]: me },
    coRiderGender: { [uid]: trip.passengerGender ?? riderSnap.get('gender') ?? 'unspecified' },
    coRiderMixedRideOk: { [uid]: riderSnap.get('mixedRideOk') === true },
    maxCoRiders,
    status: 'open',
    createdAt: now,
  });

  // Announce in the group chat so every member can open + book with one tap.
  if (groupId) {
    const groupRef = db.doc(`travelMateGroups/${groupId}`);
    const batch = db.batch();
    batch.set(groupRef.collection('messages').doc(), {
      senderId: uid,
      senderName: me.displayName,
      senderPhoto: me.photoURL,
      type: 'ride_share',
      shareId: ref.id,
      text: `${me.displayName} shared a ride: ${trip.pickup?.address ?? 'pickup'} → ${trip.dropoff?.address ?? 'destination'}`,
      createdAt: now,
    });
    batch.update(groupRef, { lastMessage: '🚗 Shared a ride', lastMessageAt: now, lastMessageFrom: uid });
    await batch.commit();
  }

  return { shareId: ref.id, reused: false };
});

// ---------------------------------------------------------------------------
const ShareIdInput = z.object({ shareId: docId });

type Eligibility =
  | { eligible: true; alreadyJoined: boolean }
  | { eligible: false; reason: 'no_profile' | 'not_partner' | 'gender_mismatch' };

async function sameGenderForRide(uid: string, ride: FirebaseFirestore.DocumentData): Promise<boolean> {
  const tripId = ride.tripId as string | undefined;
  if (!tripId) return false;
  const tripSnap = await db.doc(`trips/${tripId}`).get();
  const userSnap = await db.doc(`users/${uid}`).get();
  if (!tripSnap.exists || !userSnap.exists) return false;
  const gender = userSnap.get('gender');
  if (gender !== 'male' && gender !== 'female') return false;
  const mixedRideOk = userSnap.get('mixedRideOk') === true;
  const trip = tripSnap.data()!;
  if (trip.pool === true) return poolJoinGenderGate(trip, gender, mixedRideOk).allowed;

  const members = [...new Set([
    trip.passengerId as string | undefined,
    ...((trip.poolMembers as string[] | undefined) ?? []),
    ...((trip.coRiders as string[] | undefined) ?? []),
    ...((ride.coRiders as string[] | undefined) ?? []),
  ].filter((member): member is string => typeof member === 'string'))];
  if (members.length === 0) return false;
  const profiles = await db.getAll(...members.map((member) => db.doc(`users/${member}`)));
  if (profiles.some((profile) => !profile.exists)) return false;
  const seatGenders = (ride.coRiderGender ?? {}) as Record<string, string>;
  const existingGenders = profiles.map((profile, index) =>
    seatGenders[members[index]!] ?? profile.get('gender'),
  );
  if (existingGenders.some((existing) => existing !== 'male' && existing !== 'female')) return false;
  if (existingGenders.every((existing) => existing === gender)) return true;
  const consent = (ride.coRiderMixedRideOk ?? {}) as Record<string, boolean>;
  return mixedRideOk && members.every((member) => consent[member] === true);
}

async function rideGenderCounts(ride: FirebaseFirestore.DocumentData): Promise<{
  males: number;
  females: number;
  unknown: number;
}> {
  const tripId = ride.tripId as string | undefined;
  const tripSnap = tripId ? await db.doc(`trips/${tripId}`).get() : null;
  if (tripSnap?.exists && tripSnap.get('pool') === true) {
    const roster = ((tripSnap.get('poolRoster') as { gender?: string; droppedAt?: unknown }[] | undefined) ?? [])
      .filter((rider) => !rider.droppedAt);
    if (roster.length === 0) {
      const poolGenders = (tripSnap.get('poolGenders') as { male?: number; female?: number } | undefined) ?? {};
      const males = poolGenders.male ?? 0;
      const females = poolGenders.female ?? 0;
      const seats = (tripSnap.get('seats') as number | undefined) ?? males + females;
      return { males, females, unknown: Math.max(0, seats - males - females) };
    }
    return {
      males: roster.filter((rider) => rider.gender === 'male').length,
      females: roster.filter((rider) => rider.gender === 'female').length,
      unknown: roster.filter((rider) => rider.gender !== 'male' && rider.gender !== 'female').length,
    };
  }
  const riders = (ride.coRiders as string[] | undefined) ?? [];
  const genders = (ride.coRiderGender as Record<string, string> | undefined) ?? {};
  const missing = riders.filter((rider) => genders[rider] === undefined);
  const profiles = missing.length
    ? await db.getAll(...missing.map((rider) => db.doc(`users/${rider}`)))
    : [];
  const byUid = new Map(missing.map((rider, index) => [rider, profiles[index]?.get('gender') as string | undefined]));
  const allGenders = riders.map((rider) => genders[rider] ?? byUid.get(rider));
  return {
    males: allGenders.filter((riderGender) => riderGender === 'male').length,
    females: allGenders.filter((riderGender) => riderGender === 'female').length,
    unknown: allGenders.filter((riderGender) => riderGender !== 'male' && riderGender !== 'female').length,
  };
}

async function checkEligibility(
  uid: string,
  ride: FirebaseFirestore.DocumentData,
): Promise<Eligibility> {
  const coRiders: string[] = ride.coRiders ?? [];
  if (uid === ride.sharerUid || coRiders.includes(uid)) {
    return { eligible: true, alreadyJoined: true };
  }
  const profSnap = await db.doc(`travelMateProfiles/${uid}`).get();
  if (!profSnap.exists) return { eligible: false, reason: 'no_profile' };
  const partner = await areMatched(uid, ride.sharerUid) ||
    (ride.groupId ? await isGroupMember(ride.groupId, uid) : false);
  if (!partner) return { eligible: false, reason: 'not_partner' };
  if (!await sameGenderForRide(uid, ride)) {
    return { eligible: false, reason: 'gender_mismatch' };
  }
  return { eligible: true, alreadyJoined: false };
}

export const getSharedTravelMateRide = onCall({ region: REGION }, async (req: CallableRequest) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in required.');
  const uid = req.auth.uid;
  const parsed = ShareIdInput.safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');

  const snap = await db.doc(`travelMateSharedRides/${parsed.data.shareId}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'This ride link is invalid or expired.');
  const ride = snap.data()!;

  const eligibility = await checkEligibility(uid, ride);
  const genders = await rideGenderCounts(ride);

  return {
    ride: {
      sharerUid: ride.sharerUid,
      sharerInfo: ride.sharerInfo,
      pickupAddress: ride.pickup?.address ?? '',
      dropoffAddress: ride.dropoff?.address ?? '',
      rideType: ride.rideType,
      pool: ride.pool === true,
      fare: ride.fare,
      status: ride.status,
      groupId: ride.groupId,
      coRiderCount: (ride.coRiders ?? []).length,
      maxCoRiders: ride.maxCoRiders ?? 4,
      maleSeats: genders.males,
      femaleSeats: genders.females,
      unknownGenderSeats: genders.unknown,
      coRiderNames: Object.values(
        (ride.coRiderInfo ?? {}) as Record<string, MemberInfo>,
      ).map((m) => m.displayName),
      // The underlying trip is only revealed to people already on the ride.
      tripId: eligibility.eligible && eligibility.alreadyJoined ? ride.tripId : null,
    },
    ...eligibility,
  };
});

// ---------------------------------------------------------------------------
export const bookSharedTravelMateRide = onCall({ region: REGION }, async (req: CallableRequest) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in required.');
  const uid = req.auth.uid;
  const parsed = ShareIdInput.safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');
  const rideRef = db.doc(`travelMateSharedRides/${parsed.data.shareId}`);

  const preSnap = await rideRef.get();
  if (!preSnap.exists) throw new HttpsError('not-found', 'This ride link is invalid or expired.');
  const pre = preSnap.data()!;

  const eligibility = await checkEligibility(uid, pre);
  if (!eligibility.eligible) {
    if (eligibility.reason === 'no_profile') {
      throw new HttpsError(
        'failed-precondition',
        'This ride link is for Travel Partners only. Set up your Travel Partner profile and match with the sharer to book.',
        { reason: 'no_profile' },
      );
    }
    if (eligibility.reason === 'gender_mismatch') {
      throw new HttpsError(
        'failed-precondition',
        'A mixed-gender ride requires every passenger to opt in before joining.',
        { reason: 'gender_mismatch' },
      );
    }
    throw new HttpsError(
      'permission-denied',
      `Only ${pre.sharerInfo?.displayName ?? 'the sharer'}'s travel partners can book this ride. Find them in Travel Partner and match first.`,
      { reason: 'not_partner' },
    );
  }
  if (eligibility.alreadyJoined) return { booked: true, alreadyJoined: true, tripId: pre.tripId };

  const me = await requireProfile(uid);
  const bookerUserSnap = await db.doc(`users/${uid}`).get();

  // The car the link points at. Booking used to write a name into this share
  // document and nothing else: the trip, its seats and its driver never learnt
  // a partner was coming.
  const tripRef = db.doc(`trips/${pre.tripId as string}`);
  const tripSnap = await tripRef.get();
  if (!tripSnap.exists || ['cancelled', 'completed', 'merged'].includes(tripSnap.get('status') as string)) {
    throw new HttpsError('failed-precondition', 'This ride is no longer active.');
  }

  if (tripSnap.get('pool') === true) {
    // A shared (pool) ride already has seats, gender rules and per-seat fares,
    // and strangers can join it too — so a partner gets in the same way anyone
    // else would, and the driver is asked once the ride has one. Riding along
    // outside the pool's own count is how a pool ended up with more people in
    // it than seats.
    const joined = await joinPoolTripAsRider(uid, tripRef);
    if (!joined.pending) {
      await rideRef.update({
        coRiders: admin.firestore.FieldValue.arrayUnion(uid),
        [`coRiderInfo.${uid}`]: me,
        [`coRiderGender.${uid}`]: bookerUserSnap.get('gender') ?? 'unspecified',
        [`coRiderMixedRideOk.${uid}`]: bookerUserSnap.get('mixedRideOk') === true,
      });
    }
    return {
      booked: !joined.pending,
      pending: joined.pending,
      alreadyJoined: joined.alreadyJoined,
      tripId: joined.pending ? null : tripRef.id,
      farePerSeat: joined.perSeatFare,
    };
  }

  // A solo ride: partners ride along on the sharer's fare and settle it between
  // themselves. The car still has to fit them — a bike carries one passenger
  // and an auto three — and the driver is told how many people will be waiting.
  const capacity = RIDE_ALONG_CAPACITY[(tripSnap.get('rideType') as string) ?? 'mini'] ?? 4;
  const count = await db.runTransaction(async (tx) => {
    const snap = await tx.get(rideRef);
    const liveTripSnap = await tx.get(tripRef);
    if (!snap.exists) throw new HttpsError('not-found', 'This ride link is invalid or expired.');
    if (!liveTripSnap.exists) throw new HttpsError('failed-precondition', 'This ride is no longer active.');
    const ride = snap.data()!;
    if (ride.status !== 'open') throw new HttpsError('failed-precondition', 'This ride is no longer open.');
    const coRiders: string[] = ride.coRiders ?? [];
    if (coRiders.includes(uid)) return coRiders.length;
    const members = [...new Set([
      liveTripSnap.get('passengerId') as string | undefined,
      ...((liveTripSnap.get('poolMembers') as string[] | undefined) ?? []),
      ...((liveTripSnap.get('coRiders') as string[] | undefined) ?? []),
      ...coRiders,
      uid,
    ].filter((member): member is string => typeof member === 'string'))];
    const memberSnaps = await Promise.all(
      members.map((member) => tx.get(db.doc(`users/${member}`))),
    );
    const joinerIndex = members.indexOf(uid);
    const seatGenders = (ride.coRiderGender ?? {}) as Record<string, string>;
    const genders = memberSnaps.map((member, index) =>
      seatGenders[members[index]!] ?? member.get('gender'),
    );
    const existingConsents = (ride.coRiderMixedRideOk ?? {}) as Record<string, boolean>;
    if (
      genders.some((gender) => gender !== 'male' && gender !== 'female') ||
      (genders.some((gender) => gender !== genders[0]) &&
        (memberSnaps[joinerIndex]?.get('mixedRideOk') !== true ||
          members.filter((member) => member !== uid).some((member) => existingConsents[member] !== true)))
    ) {
      throw new HttpsError(
        'failed-precondition',
        'A mixed-gender ride requires every passenger to opt in before joining.',
        { reason: 'gender_mismatch' },
      );
    }
    if (coRiders.length >= Math.min(ride.maxCoRiders ?? 4, capacity)) {
      throw new HttpsError(
        'failed-precondition',
        capacity <= 1 ? 'This is a bike ride — there is no room for a partner.' : 'This ride is full.',
      );
    }
    tx.update(rideRef, {
      coRiders: admin.firestore.FieldValue.arrayUnion(uid),
      [`coRiderInfo.${uid}`]: me,
      [`coRiderGender.${uid}`]: genders[joinerIndex],
      [`coRiderMixedRideOk.${uid}`]: memberSnaps[joinerIndex]?.get('mixedRideOk') === true,
    });
    return coRiders.length + 1;
  });

  const driverId = tripSnap.get('driverId') as string | null | undefined;
  if (driverId) {
    await sendToUser(
      driverId,
      `👥 ${firstNameOf(pre.sharerInfo?.displayName)} is bringing ${firstNameOf(me.displayName)} along`,
      `${count} people will be at the pickup for this ride.`,
      { tripId: tripRef.id },
    ).catch(() => undefined);
  }

  return { booked: true, pending: false, alreadyJoined: false, tripId: tripRef.id, farePerSeat: null };
});

/** People a ride type can carry, the booker included. */
const RIDE_ALONG_CAPACITY: Record<string, number> = {
  bike: 1,
  auto: 3,
  mini: 4,
  ac: 4,
  comfort: 4,
  xl: 4,
};
