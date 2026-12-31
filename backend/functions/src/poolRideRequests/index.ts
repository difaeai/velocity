import { onCall, HttpsError } from '../lib/sessionCallable';
import { z } from 'zod';
import { geohashForLocation, geohashQueryBounds, distanceBetween } from 'geofire-common';

import { db, FieldValue } from '../lib/firebase';
import { docId, invalid, requireAuth, requireRole } from '../lib/guards';
import { computeGenderAccess, canJoinPool } from '../lib/genderAccess';
import { resolveSeatOccupant } from '../lib/seatGender';
import { notifyUser } from '../lib/fcm';
import { assertCommissionClear, getCommissionSettings } from '../domain/commission';
import { pktDayKey } from '../domain/dailyTarget';
import { assertVehicleConfirmed } from '../domain/vehicleCheck';
import { CNIC_REQUIRED_MESSAGE, cnicOnFile } from '../domain/cnicVerification';
import { assertFaceCheckedIn } from '../domain/faceCheckIn';
import { distanceM, effectiveDropRadiusM, getAdminDropRadiusM } from '../lib/poolRadius';
import { rideHasDeparted } from '../poolRides/lifecycle';
import { firstNameOf } from '../trips/poolRoster';
import { loadPricingConfig } from '../pricing/config';
import { advancePoolLadder, declinePoolOffer, INITIAL_DISPATCH } from './dispatch';
import { describeOffer, offerIsLive, poolVisibleToDriver, readDispatch } from './dispatchLadder';

type GenderPref = 'male_only' | 'female_only' | 'any';

/**
 * How long a driver-accepted pool waits for co-riders before both sides are
 * asked whether they still want to go with just the leader aboard.
 */
export const POOL_NO_JOINER_WINDOW_MS = 10 * 60 * 1000;
// Client countdowns drift a little against server time — accept a response a
// few seconds early rather than bounce a tap made at the visible 0:00 mark.
const NO_JOINER_WINDOW_SLACK_MS = 20 * 1000;

/**
 * Joiners choose either the pool's exact destination ("same area") or their own
 * drop-off within 2 km of it. The leader/admin drop radius still applies when
 * it is wider, but a joiner is never held to less than the 2 km choice.
 */
export const POOL_JOIN_RADIUS_M = 2000;

// ── Helpers ──────────────────────────────────────────────────────────────────

function distKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  return distanceBetween([lat1, lng1], [lat2, lng2]);
}

function genderAllowed(userGender: string, pref: GenderPref): boolean {
  if (pref === 'any') return true;
  if (pref === 'male_only' && userGender === 'male') return true;
  if (pref === 'female_only' && userGender === 'female') return true;
  return false;
}

// ── createPoolRideRequest ─────────────────────────────────────────────────────

const CreateSchema = z.object({
  pickupLat:           z.number().min(-90).max(90),
  pickupLng:           z.number().min(-180).max(180),
  pickupAreaName:      z.string().trim().min(1).max(120),
  destinationLat:      z.number().min(-90).max(90),
  destinationLng:      z.number().min(-180).max(180),
  destinationAreaName: z.string().trim().min(1).max(120),
  proposedFarePerSeat: z.number().int().min(50).max(10000),
  totalSlots:          z.number().int().min(2).max(4),
  genderPref:          z.enum(['male_only', 'female_only', 'any']),
});

export const createPoolRideRequest = onCall(async (req) => {
  const ctx = requireAuth(req); // drivers off shift may act as passengers too
  const p = CreateSchema.safeParse(req.data);
  if (!p.success) invalid(p.error.issues[0]?.message ?? 'Invalid data.');
  const d = p.data;

  const leaderSnap = await db.doc(`users/${ctx.uid}`).get();
  const leaderData = leaderSnap.exists ? leaderSnap.data()! : {};
  const leaderGender: string = (leaderData.gender as string) ?? 'unspecified';
  // First name only — the whole pool (and browsing drivers) can see this.
  const leaderFirstName = firstNameOf(leaderData.displayName ?? leaderData.fullName);

  // Enforce gender: if requesting male_only/female_only the leader must match.
  if (!genderAllowed(leaderGender, d.genderPref)) {
    throw new HttpsError('failed-precondition', 'Your gender does not match the ride preference you selected.');
  }

  const geohash = geohashForLocation([d.pickupLat, d.pickupLng]);

  // Expire in 30 minutes if no driver responds.
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

  // Drop zone: joiners must be dropped within this radius of the leader's
  // destination (admin-configurable, default 1 km). Fixed at creation so the
  // rule everyone agreed to cannot shift under them mid-ride.
  const dropRadiusM = await getAdminDropRadiusM();

  // Seed passenger gender composition from the leader.
  const initMale   = leaderGender === 'male'   ? 1 : 0;
  const initFemale = leaderGender === 'female' ? 1 : 0;
  const initComposition = computeGenderAccess(initMale, initFemale, d.totalSlots, d.genderPref as 'male_only' | 'female_only' | 'any');

  const ref = db.collection('poolRideRequests').doc();
  await ref.set({
    leaderId:            ctx.uid,
    leaderGender,
    pickupAreaName:      d.pickupAreaName,
    pickupLat:           d.pickupLat,
    pickupLng:           d.pickupLng,
    pickupGeohash:       geohash,
    destinationAreaName: d.destinationAreaName,
    destinationLat:      d.destinationLat,
    destinationLng:      d.destinationLng,
    proposedFarePerSeat: d.proposedFarePerSeat,
    agreedFarePerSeat:   null,
    counterFarePerSeat:  null,
    totalSlots:          d.totalSlots,
    filledSlots:         1,
    passengers:          [ctx.uid],
    // First names only, keyed by uid — what drivers browsing pools and
    // co-riders are allowed to see of each other.
    passengerNames:      { [ctx.uid]: leaderFirstName },
    passengerMixedRideOk: { [ctx.uid]: leaderData.mixedRideOk === true },
    allPassengersMixedRideOk: leaderData.mixedRideOk === true,
    dropRadiusM,
    passengerDropoffs:   {},
    genderPref:          d.genderPref,
    maleSeats:           initMale,
    femaleSeats:         initFemale,
    genderComposition:   initComposition,
    driverId:            null,
    driverName:          null,
    driverVehicle:       null,
    driverPlate:         null,
    driverGender:        null,
    status:              'open',
    // The offer ladder starts empty but PRESENT — see `readDispatch` for why a
    // missing `dispatch` has to keep meaning "broadcast, as before".
    dispatch:            INITIAL_DISPATCH,
    expiresAt,
    createdAt:           FieldValue.serverTimestamp(),
    updatedAt:           FieldValue.serverTimestamp(),
  });

  // Offer it to the most senior nearby driver before returning, so the leader's
  // screen already shows somebody considering it. Awaited rather than
  // fire-and-forget: a function instance that returns can be frozen mid-promise,
  // and an un-offered pool would then sit until the sweeper noticed.
  await advancePoolLadder(ref.id);

  return { ok: true, requestId: ref.id };
});

// ── driverRespondToRequest ────────────────────────────────────────────────────

const DriverRespondSchema = z.object({
  requestId:           docId,
  // 'reject' is the answer the ladder in dispatchLadder.ts is built on: before
  // it, a driver could accept or ignore, and ignoring told the dispatcher
  // nothing it could act on.
  action:              z.enum(['accept', 'reject', 'counter']),
  counterFarePerSeat:  z.number().int().min(50).max(10000).optional(),
});

export const driverRespondToRequest = onCall(async (req) => {
  const ctx = requireRole(req, 'driver');
  const p = DriverRespondSchema.safeParse(req.data);
  if (!p.success) invalid(p.error.issues[0]?.message ?? 'Invalid data.');
  const { requestId, action } = p.data;

  // Pool fares are set by the pool, take-it-or-leave-it. 'counter' stays in the
  // schema so older app builds get this sentence instead of a validation error.
  if (action === 'counter') {
    throw new HttpsError(
      'failed-precondition',
      'Pool fares are fixed — counter offers are no longer available. Accept the fare or skip this pool.',
    );
  }

  // A refusal needs none of the checks below it: a driver saying no to a ride
  // does not have to have photographed their car or cleared yesterday's
  // commission first, and making them would leave the ladder stuck on a driver
  // who cannot even decline.
  if (action === 'reject') {
    const outcome = await declinePoolOffer(requestId, ctx.uid);
    if (!outcome.ok && outcome.reason === 'gone') {
      throw new HttpsError('not-found', 'Ride request not found.');
    }
    // 'taken' and 'not_open' are not errors worth surfacing — the driver is
    // passing on a ride that has already moved on, and the answer they want is
    // the same either way: it is gone from your feed.
    return { ok: true, status: 'declined' };
  }

  // Fetch driver profile for name/vehicle info.
  const driverSnap = await db.doc(`drivers/${ctx.uid}`).get();
  if (!driverSnap.exists) throw new HttpsError('not-found', 'Driver profile not found.');
  // A day that ended short of the target leaves commission owing, and it has to
  // be cleared before the driver can take new work.
  assertCommissionClear(driverSnap, await getCommissionSettings(), pktDayKey());
  // …and drivers who have not photographed the car they are driving: the
  // plate on the passenger's screen has to mean something.
  assertVehicleConfirmed(driverSnap);
  // …and, once a day, that the driver about to collect four strangers is the
  // driver this account belongs to.
  assertFaceCheckedIn(driverSnap);
  const driverData = driverSnap.data()!;

  const reqRef = db.doc(`poolRideRequests/${requestId}`);
  const dispatchSettings = (await loadPricingConfig()).dispatch;

  let newStatus: string;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(reqRef);
    if (!snap.exists) throw new HttpsError('not-found', 'Ride request not found.');
    const data = snap.data()!;

    if (data.leaderId === ctx.uid) {
      throw new HttpsError('failed-precondition', 'You cannot accept your own ride request.');
    }
    if (data.status !== 'open') {
      throw new HttpsError('failed-precondition', `Request is not open (current status: ${data.status}).`);
    }
    if (data.driverId !== null) {
      throw new HttpsError('failed-precondition', 'Another driver has already responded to this request.');
    }

    // The exclusive hold. Without this the ladder would be advisory: a driver
    // whose feed still held a cached card — or a patched build calling the
    // callable directly — could take a ride that is somebody else's for the
    // next twenty seconds, and the queue would mean nothing again.
    const { dispatch, legacy } = readDispatch(data);
    if (
      dispatchSettings.enabled &&
      !legacy &&
      offerIsLive(dispatch, Date.now()) &&
      dispatch.offeredDriverId !== ctx.uid
    ) {
      throw new HttpsError(
        'failed-precondition',
        'Another driver is being offered this ride right now. It will come to you if they pass.',
      );
    }
    if (dispatch.declined.includes(ctx.uid)) {
      throw new HttpsError('failed-precondition', 'You have already passed on this ride.');
    }

    // Gender check: driver gender vs request gender pref.
    const driverGender: string = driverData.gender ?? 'unspecified';
    const genderPref = data.genderPref as GenderPref;
    if (!genderAllowed(driverGender, genderPref)) {
      throw new HttpsError('failed-precondition', 'Your gender does not match this ride request preference.');
    }

    // A pool can fill up with passengers before any driver takes it — accepting
    // one of those goes straight to 'full' so no further joiners slip in.
    newStatus = (data.filledSlots as number) >= (data.totalSlots as number) ? 'full' : 'active';

    tx.update(reqRef, {
      driverId:           ctx.uid,
      driverName:         driverData.fullName ?? 'Driver',
      driverVehicle:      driverData.vehicleLabel ?? 'Car',
      driverPlate:        driverData.plate ?? 'N/A',
      driverGender,
      status:             newStatus,
      agreedFarePerSeat:  data.proposedFarePerSeat,
      counterFarePerSeat: null,
      // Starts the no-joiner clock: if the pool is still just the leader after
      // POOL_NO_JOINER_WINDOW_MS, both sides get asked whether to go anyway.
      activatedAt:        FieldValue.serverTimestamp(),
      goAnyway:           { leader: null, driver: null },
      goAnywayConfirmed:  false,
      // The ladder is over. `status` alone would stop it — nothing advances a
      // pool that is not 'open' — but a document still naming an open offer on
      // a ride that has a driver reads as a bug to the next person debugging one.
      dispatch:           { ...dispatch, offeredDriverId: null, offeredAt: null, offerExpiresAt: null, openToAll: false },
      updatedAt:          FieldValue.serverTimestamp(),
    });
  });

  return { ok: true, status: newStatus! };
});

// ── leaderRespondToOffer ──────────────────────────────────────────────────────

const LeaderRespondSchema = z.object({
  requestId: docId,
  action:    z.enum(['accept', 'reject']),
});

export const leaderRespondToOffer = onCall(async (req) => {
  const ctx = requireAuth(req); // drivers off shift may act as passengers too
  const p = LeaderRespondSchema.safeParse(req.data);
  if (!p.success) invalid(p.error.issues[0]?.message ?? 'Invalid data.');
  const { requestId, action } = p.data;

  const reqRef = db.doc(`poolRideRequests/${requestId}`);
  let newStatus: string;

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(reqRef);
    if (!snap.exists) throw new HttpsError('not-found', 'Ride request not found.');
    const data = snap.data()!;

    if (data.leaderId !== ctx.uid) {
      throw new HttpsError('permission-denied', 'Only the ride leader can respond to a counter offer.');
    }
    if (data.status !== 'negotiating') {
      throw new HttpsError('failed-precondition', 'No active counter offer to respond to.');
    }

    if (action === 'accept') {
      newStatus = 'active';
      tx.update(reqRef, {
        status:            'active',
        agreedFarePerSeat: data.counterFarePerSeat,
        counterFarePerSeat: null,
        updatedAt:         FieldValue.serverTimestamp(),
      });
    } else {
      // Leader rejects the counter: clear the driver and re-open.
      newStatus = 'open';
      tx.update(reqRef, {
        status:             'open',
        driverId:           null,
        driverName:         null,
        driverVehicle:      null,
        driverPlate:        null,
        driverGender:       null,
        counterFarePerSeat: null,
        updatedAt:          FieldValue.serverTimestamp(),
      });
    }
  });

  return { ok: true, status: newStatus! };
});

// ── joinPoolRideRequest ───────────────────────────────────────────────────────

const JoinSchema = z.object({
  requestId: docId,
  // Joiner's own drop-off. Optional — omitted means "same destination as the
  // leader". When given it must be inside the request's drop zone.
  dropoffLat:      z.number().min(-90).max(90).optional(),
  dropoffLng:      z.number().min(-180).max(180).optional(),
  dropoffAreaName: z.string().trim().min(1).max(120).optional(),
  /** Who is taking the seat — see lib/seatGender. */
  bookedFor:       z.enum(['self', 'other']).nullish(),
});

export const joinPoolRideRequest = onCall(async (req) => {
  const ctx = requireAuth(req); // drivers off shift may act as passengers too
  const p = JoinSchema.safeParse(req.data);
  if (!p.success) invalid('Invalid request.');
  const { requestId, dropoffLat, dropoffLng, dropoffAreaName } = p.data;
  const adminDropRadiusM = await getAdminDropRadiusM();

  const userSnap = await db.doc(`users/${ctx.uid}`).get();
  // The seat's own gender, not the booker's profile gender. See lib/seatGender.
  const seat = resolveSeatOccupant(
    userSnap.exists ? userSnap.data()!.gender : null,
    p.data.bookedFor ?? null,
  );
  const passengerGender = seat.seatGender;
  // No ride without an identity card (owner, 2026-12-31). Free here: the
  // profile is already in hand. A missing profile has no card either.
  if (!cnicOnFile(userSnap.exists ? userSnap.data()!.cnicVerification : null)) {
    throw new HttpsError('failed-precondition', CNIC_REQUIRED_MESSAGE);
  }
  if (userSnap.exists && userSnap.data()!.poolBookingBlocked === true) {
    throw new HttpsError(
      'permission-denied',
      'Your account is blocked from pool rides due to a gender misrepresentation report.',
    );
  }
  const reqRef = db.doc(`poolRideRequests/${requestId}`);

  let farePerSeat: number;
  /** Set when the join went to a driver for approval instead of taking a seat. */
  let pendingDriverId: string | null = null;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(reqRef);
    if (!snap.exists) throw new HttpsError('not-found', 'Ride request not found.');
    const data = snap.data()!;

    // Joinable while the pool is looking for a driver ('open') and after one
    // accepted ('active'). The fare is fixed either way — drivers cannot
    // negotiate a pool, so the proposed fare IS the fare.
    if (data.status !== 'active' && data.status !== 'open') {
      throw new HttpsError('failed-precondition', 'This ride can no longer be joined.');
    }
    if (data.status === 'open'
        && data.expiresAt && typeof (data.expiresAt as { toDate?: () => Date }).toDate === 'function'
        && (data.expiresAt as { toDate: () => Date }).toDate() < new Date()) {
      throw new HttpsError('failed-precondition', 'This ride request has expired.');
    }
    if ((data.passengers as string[]).includes(ctx.uid)) {
      // Already a member — return silently.
      farePerSeat = (data.agreedFarePerSeat ?? data.proposedFarePerSeat) as number;
      return;
    }
    const passengerProfile = await tx.get(db.doc(`users/${ctx.uid}`));
    const passengerMixedRideOk =
      passengerProfile.get('mixedRideOk') === true && !seat.bookedForOther;
    if (data.filledSlots >= data.totalSlots) {
      throw new HttpsError('failed-precondition', 'This ride is full.');
    }

    // Gender enforcement — joining passenger must match the leader's preference.
    if (!genderAllowed(passengerGender, data.genderPref as GenderPref)) {
      throw new HttpsError('permission-denied', 'Your gender does not match this ride\'s preference.');
    }

    // Drop-zone rule — the joiner's drop-off must be within the request's
    // drop radius of the leader's destination (the pool destination decided
    // when the ride was created). Omitted coords mean "same destination".
    if (typeof dropoffLat === 'number' && typeof dropoffLng === 'number') {
      // Joiners always get at least the 2 km choice; a wider leader/admin
      // radius still counts when one was set.
      const dropRadiusM = Math.max(
        effectiveDropRadiusM(data.dropRadiusM as number | undefined, adminDropRadiusM),
        POOL_JOIN_RADIUS_M,
      );
      const distM = distanceM(
        data.destinationLat as number, data.destinationLng as number,
        dropoffLat, dropoffLng,
      );
      if (distM > dropRadiusM) {
        throw new HttpsError(
          'failed-precondition',
          `Your drop-off is ${(distM / 1000).toFixed(1)} km from the pool destination. ` +
          `It must be within ${(dropRadiusM / 1000).toFixed(1)} km of "${data.destinationAreaName}" — ` +
          'pick the same area, a point inside that radius, or ask the driver to drop you within it.',
        );
      }
    }

    // Composition rules — check whether the resulting mix is acceptable.
    const maleSeats   = (data.maleSeats   as number) ?? 0;
    const femaleSeats = (data.femaleSeats as number) ?? 0;
    const currentComposition = computeGenderAccess(
      maleSeats, femaleSeats, data.totalSlots as number, data.genderPref as GenderPref,
    );

    const check = canJoinPool({
      currentComposition,
      maleSeats,
      femaleSeats,
      joinerGender: passengerGender,
      joinerMixedRideOk: passengerMixedRideOk,
      aboardMixedRideOk: Object.values(
        (data.passengerMixedRideOk as Record<string, boolean> | undefined) ?? {},
      ),
      maxSeats: data.totalSlots as number,
      driverGenderPref: data.genderPref as GenderPref,
      otherSeats: Math.max(0, ((data.filledSlots as number) ?? 0) - maleSeats - femaleSeats),
    });
    if (!check.allowed) throw new HttpsError('permission-denied', check.reason);

    const newMale   = maleSeats   + (passengerGender === 'male'   ? 1 : 0);
    const newFemale = femaleSeats + (passengerGender === 'female' ? 1 : 0);
    const newComposition = computeGenderAccess(
      newMale, newFemale, data.totalSlots as number, data.genderPref as GenderPref,
    );

    farePerSeat = (data.agreedFarePerSeat ?? data.proposedFarePerSeat) as number;

    // ── Once a driver holds the pool, the driver decides who else gets in ────
    // A driver accepted a specific car-load at a specific total. Adding a
    // fourth person to it is a change to their job, not to the leader's — so
    // the joiner is queued and the driver accepts or rejects them. Nothing
    // about the fare is up for discussion either way: the pool's per-seat
    // price is the price, and only the leader ever set it.
    if (data.driverId) {
      const joinReqRef = reqRef.collection('joinRequests').doc(ctx.uid);
      const joinReqSnap = await tx.get(joinReqRef);
      const prior = joinReqSnap.exists ? (joinReqSnap.get('status') as string) : null;
      if (prior === 'pending') {
        throw new HttpsError('already-exists', 'Your request is already with the driver.');
      }
      if (prior === 'rejected') {
        throw new HttpsError(
          'failed-precondition',
          'The driver could not take you on this ride. Start your own shared ride instead.',
        );
      }
      tx.set(joinReqRef, {
        requestId,
        riderId:     ctx.uid,
        riderName:   firstNameOf(
          userSnap.exists ? (userSnap.data()!.displayName ?? userSnap.data()!.fullName) : null,
        ),
        riderGender: passengerGender,
        mixedRideOk: passengerMixedRideOk,
        farePerSeat,
        dropoffLat:      dropoffLat ?? null,
        dropoffLng:      dropoffLng ?? null,
        dropoffAreaName: dropoffAreaName ?? (data.destinationAreaName as string),
        status:      'pending',
        createdAt:   FieldValue.serverTimestamp(),
      });
      pendingDriverId = data.driverId as string;
      return;
    }

    const newFilledSlots = (data.filledSlots as number) + 1;

    // A driverless pool that fills up stays 'open' — it still needs a driver,
    // and drivers browse open requests (fullness comes from filledSlots).
    // Once a driver holds it, filling the last seat closes it as 'full'.
    const newStatus = newFilledSlots >= (data.totalSlots as number)
      ? (data.driverId ? 'full' : 'open')
      : data.status;

    tx.update(reqRef, {
      passengers:        FieldValue.arrayUnion(ctx.uid),
      filledSlots:       newFilledSlots,
      maleSeats:         newMale,
      femaleSeats:       newFemale,
      genderComposition: newComposition,
      status:            newStatus,
      [`passengerNames.${ctx.uid}`]: firstNameOf(
        userSnap.exists ? (userSnap.data()!.displayName ?? userSnap.data()!.fullName) : null,
      ),
      [`passengerMixedRideOk.${ctx.uid}`]: passengerMixedRideOk,
      allPassengersMixedRideOk:
        Object.values((data.passengerMixedRideOk as Record<string, boolean> | undefined) ?? {})
          .length === (data.filledSlots as number) &&
        Object.values((data.passengerMixedRideOk as Record<string, boolean> | undefined) ?? {})
          .every((optedIn) => optedIn) &&
        passengerMixedRideOk,
      // Record where this joiner wants to be dropped (leader/driver can see
      // every stop stays inside the drop zone). Null coords = same destination.
      [`passengerDropoffs.${ctx.uid}`]: {
        lat:      dropoffLat ?? null,
        lng:      dropoffLng ?? null,
        areaName: dropoffAreaName ?? (data.destinationAreaName as string),
      },
      updatedAt:         FieldValue.serverTimestamp(),
    });
  });

  if (pendingDriverId) {
    await notifyUser(
      pendingDriverId,
      '🙋 A rider wants to join your shared ride',
      `PKR ${farePerSeat!} more if you take them. Open the sharing ride to accept or decline.`,
      'ride',
    ).catch(() => {});
    return { ok: true, farePerSeat: farePerSeat!, pending: true };
  }

  return { ok: true, farePerSeat: farePerSeat!, pending: false };
});

// ── driverRespondToPoolRequestJoin ────────────────────────────────────────────
// The driver holding a pool answers somebody asking for one of its free seats.
// Accepting seats them on the pool's own fixed fare; rejecting closes the
// request so the rider is not left waiting on a seat that is not coming.

const RespondJoinSchema = z.object({
  requestId: docId,
  riderId:   docId,
  action:    z.enum(['accept', 'reject']),
});

export const driverRespondToPoolRequestJoin = onCall(async (req) => {
  const ctx = requireRole(req, 'driver');
  const p = RespondJoinSchema.safeParse(req.data);
  if (!p.success) invalid(p.error.issues[0]?.message ?? 'Invalid data.');
  const { requestId, riderId, action } = p.data;

  const reqRef     = db.doc(`poolRideRequests/${requestId}`);
  const joinReqRef = reqRef.collection('joinRequests').doc(riderId);

  let accepted = false;
  let farePerSeat = 0;
  await db.runTransaction(async (tx) => {
    const snap     = await tx.get(reqRef);
    const joinSnap = await tx.get(joinReqRef);
    if (!snap.exists) throw new HttpsError('not-found', 'Ride request not found.');
    const data = snap.data()!;
    if (data.driverId !== ctx.uid) {
      throw new HttpsError('permission-denied', 'Only this pool\'s driver can answer join requests.');
    }
    if (!joinSnap.exists || joinSnap.get('status') !== 'pending') {
      throw new HttpsError('failed-precondition', 'That request has already been answered.');
    }
    if (data.status !== 'active') {
      tx.set(joinReqRef, { status: 'expired', decidedAt: FieldValue.serverTimestamp() }, { merge: true });
      throw new HttpsError('failed-precondition', 'This pool is no longer taking riders.');
    }

    if (action === 'reject') {
      tx.set(joinReqRef, { status: 'rejected', decidedAt: FieldValue.serverTimestamp() }, { merge: true });
      return;
    }

    if ((data.passengers as string[]).includes(riderId)) {
      tx.set(joinReqRef, { status: 'accepted', decidedAt: FieldValue.serverTimestamp() }, { merge: true });
      accepted = true;
      farePerSeat = (data.agreedFarePerSeat ?? data.proposedFarePerSeat) as number;
      return;
    }
    if ((data.filledSlots as number) >= (data.totalSlots as number)) {
      throw new HttpsError('failed-precondition', 'This ride is full.');
    }

    // Re-check the gender mix at approval time: other riders may have joined
    // between the request and this tap, and the seating rule is about the car
    // as it will actually be, not as it was when somebody asked.
    const riderGender = (joinSnap.get('riderGender') as string | undefined) ?? 'unspecified';
    const maleSeats   = (data.maleSeats   as number) ?? 0;
    const femaleSeats = (data.femaleSeats as number) ?? 0;
    const currentComposition = computeGenderAccess(
      maleSeats, femaleSeats, data.totalSlots as number, data.genderPref as GenderPref,
    );
    const check = canJoinPool({
      currentComposition,
      maleSeats,
      femaleSeats,
      joinerGender: riderGender,
      joinerMixedRideOk: joinSnap.get('mixedRideOk') === true,
      aboardMixedRideOk: Object.values(
        (data.passengerMixedRideOk as Record<string, boolean> | undefined) ?? {},
      ),
      maxSeats: data.totalSlots as number,
      driverGenderPref: data.genderPref as GenderPref,
      otherSeats: Math.max(0, ((data.filledSlots as number) ?? 0) - maleSeats - femaleSeats),
    });
    if (!check.allowed) throw new HttpsError('failed-precondition', check.reason);

    const newMale   = maleSeats   + (riderGender === 'male'   ? 1 : 0);
    const newFemale = femaleSeats + (riderGender === 'female' ? 1 : 0);
    const newFilled = (data.filledSlots as number) + 1;
    farePerSeat = (data.agreedFarePerSeat ?? data.proposedFarePerSeat) as number;

    tx.update(reqRef, {
      passengers:        FieldValue.arrayUnion(riderId),
      filledSlots:       newFilled,
      maleSeats:         newMale,
      femaleSeats:       newFemale,
      genderComposition: computeGenderAccess(
        newMale, newFemale, data.totalSlots as number, data.genderPref as GenderPref,
      ),
      status:            newFilled >= (data.totalSlots as number) ? 'full' : data.status,
      [`passengerNames.${riderId}`]: (joinSnap.get('riderName') as string | undefined) ?? 'Rider',
      [`passengerMixedRideOk.${riderId}`]: joinSnap.get('mixedRideOk') === true,
      allPassengersMixedRideOk:
        Object.values((data.passengerMixedRideOk as Record<string, boolean> | undefined) ?? {})
          .length === (data.filledSlots as number) &&
        Object.values((data.passengerMixedRideOk as Record<string, boolean> | undefined) ?? {})
          .every((optedIn) => optedIn) &&
        joinSnap.get('mixedRideOk') === true,
      [`passengerDropoffs.${riderId}`]: {
        lat:      (joinSnap.get('dropoffLat') as number | null) ?? null,
        lng:      (joinSnap.get('dropoffLng') as number | null) ?? null,
        areaName: (joinSnap.get('dropoffAreaName') as string | undefined)
          ?? (data.destinationAreaName as string),
      },
      updatedAt:         FieldValue.serverTimestamp(),
    });
    tx.set(joinReqRef, {
      status: 'accepted',
      decidedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    accepted = true;
  });

  await notifyUser(
    riderId,
    accepted ? '✅ The driver took you on board' : 'That shared ride could not take you',
    accepted
      ? `You have a seat — PKR ${farePerSeat} to pay the driver.`
      : 'The driver has declined. Start your own shared ride and let others join you.',
    'ride',
  ).catch(() => {});

  return { ok: true, accepted };
});

// ── getPoolRequestJoinRequests ────────────────────────────────────────────────
// The queue of riders waiting on the driver's answer, for the driver.

const PoolJoinQueueSchema = z.object({ requestId: docId });

export const getPoolRequestJoinRequests = onCall(async (req) => {
  const ctx = requireRole(req, 'driver');
  const p = PoolJoinQueueSchema.safeParse(req.data);
  if (!p.success) invalid('Invalid request.');

  const reqRef = db.doc(`poolRideRequests/${p.data.requestId}`);
  const snap = await reqRef.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Ride request not found.');
  if (snap.data()!.driverId !== ctx.uid) {
    throw new HttpsError('permission-denied', 'Only this pool\'s driver can see join requests.');
  }

  const rows = await reqRef.collection('joinRequests').where('status', '==', 'pending').get();
  return {
    requests: rows.docs.map((d) => ({
      riderId:     d.get('riderId') as string,
      riderName:   (d.get('riderName') as string | undefined) ?? 'Rider',
      riderGender: (d.get('riderGender') as string | undefined) ?? 'unspecified',
      farePerSeat: (d.get('farePerSeat') as number | undefined) ?? 0,
      dropoffAreaName: (d.get('dropoffAreaName') as string | undefined) ?? null,
    })),
  };
});

// ── cancelPoolRideRequest ─────────────────────────────────────────────────────

const CancelSchema = z.object({ requestId: docId });

export const cancelPoolRideRequest = onCall(async (req) => {
  const ctx = requireAuth(req); // drivers off shift may act as passengers too
  const p = CancelSchema.safeParse(req.data);
  if (!p.success) invalid('Invalid request.');
  const { requestId } = p.data;

  const reqRef = db.doc(`poolRideRequests/${requestId}`);
  const snap = await reqRef.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Ride request not found.');
  if (snap.data()!.leaderId !== ctx.uid) {
    throw new HttpsError('permission-denied', 'Only the leader can cancel this request.');
  }
  const cancellableStatuses = ['open', 'negotiating', 'active'];
  if (!cancellableStatuses.includes(snap.data()!.status)) {
    throw new HttpsError('failed-precondition', `Cannot cancel from status: ${snap.data()!.status}.`);
  }

  await reqRef.update({ status: 'cancelled', updatedAt: FieldValue.serverTimestamp() });
  return { ok: true };
});

// ── respondToPoolGoAnyway ─────────────────────────────────────────────────────
// Ten minutes after a driver takes a pool, if the leader is still riding alone,
// BOTH sides are asked whether they want to go anyway. Going needs both to say
// yes; either one can cancel instead.

const GoAnywaySchema = z.object({
  requestId: docId,
  action:    z.enum(['go', 'cancel']),
});

export const respondToPoolGoAnyway = onCall(async (req) => {
  const ctx = requireAuth(req);
  const p = GoAnywaySchema.safeParse(req.data);
  if (!p.success) invalid('Invalid request.');
  const { requestId, action } = p.data;

  const reqRef = db.doc(`poolRideRequests/${requestId}`);

  let confirmed = false;
  let status = '';
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(reqRef);
    if (!snap.exists) throw new HttpsError('not-found', 'Ride request not found.');
    const data = snap.data()!;

    const role: 'leader' | 'driver' | null =
      data.leaderId === ctx.uid ? 'leader'
      : data.driverId === ctx.uid ? 'driver'
      : null;
    if (!role) {
      throw new HttpsError('permission-denied', 'Only the ride leader or the assigned driver can respond.');
    }
    if (data.status !== 'active') {
      throw new HttpsError('failed-precondition', `This ride is not waiting on a decision (status: ${data.status}).`);
    }
    if ((data.filledSlots as number) > 1) {
      // Someone joined after the prompt appeared — the question no longer applies.
      throw new HttpsError('failed-precondition', 'A co-rider has joined — the ride goes ahead as a shared pool.');
    }

    // The question only opens once the no-joiner window has actually elapsed.
    const activatedAt = data.activatedAt as { toDate?: () => Date } | null;
    const activatedMs = activatedAt?.toDate?.()?.getTime();
    if (typeof activatedMs !== 'number'
        || Date.now() - activatedMs < POOL_NO_JOINER_WINDOW_MS - NO_JOINER_WINDOW_SLACK_MS) {
      throw new HttpsError('failed-precondition', 'The waiting window for co-riders is still running.');
    }

    if (action === 'cancel') {
      status = 'cancelled';
      tx.update(reqRef, {
        status:      'cancelled',
        cancelledBy: role,
        updatedAt:   FieldValue.serverTimestamp(),
      });
      return;
    }

    const goAnyway = { leader: null, driver: null, ...(data.goAnyway ?? {}) } as
      { leader: boolean | null; driver: boolean | null };
    goAnyway[role] = true;
    confirmed = goAnyway.leader === true && goAnyway.driver === true;
    status = 'active';
    tx.update(reqRef, {
      goAnyway,
      goAnywayConfirmed: confirmed,
      updatedAt:         FieldValue.serverTimestamp(),
    });
  });

  return { ok: true, status, confirmed };
});

// ── getNearbyPoolRequests (driver) ────────────────────────────────────────────

const NearbyRequestsSchema = z.object({
  lat:      z.number().min(-90).max(90),
  lng:      z.number().min(-180).max(180),
  radiusKm: z.number().min(0.5).max(10).default(3),
});

export const getNearbyPoolRequests = onCall(async (req) => {
  const ctx = requireRole(req, 'driver');
  const p = NearbyRequestsSchema.safeParse(req.data);
  if (!p.success) invalid('Invalid location data.');
  const { lat, lng, radiusKm } = p.data;

  const driverSnap = await db.doc(`drivers/${ctx.uid}`).get();
  const driverGender: string = driverSnap.exists ? (driverSnap.data()!.gender ?? 'unspecified') : 'unspecified';

  const dispatchSettings = (await loadPricingConfig()).dispatch;
  const radiusM = radiusKm * 1000;
  const bounds = geohashQueryBounds([lat, lng], radiusM);
  const now = new Date();
  const nowMs = now.getTime();
  // Pools this read found with a lapsed offer. Advanced after the loop, not in
  // it: the ladder's own transaction must not run while this is still reading,
  // and a feed poll should not wait on somebody else's dispatch to answer.
  const toAdvance: string[] = [];

  const snapshots = await Promise.all(
    bounds.map((b) =>
      db.collection('poolRideRequests')
        .where('status', '==', 'open')
        .where('pickupGeohash', '>=', b[0])
        .where('pickupGeohash', '<=', b[1])
        .get()
    )
  );

  const results: object[] = [];
  const seen = new Set<string>();

  for (const snap of snapshots) {
    for (const doc of snap.docs) {
      if (seen.has(doc.id)) continue;
      seen.add(doc.id);

      const d = doc.data();

      // Precise distance filter.
      const distKmVal = distKm(lat, lng, d.pickupLat as number, d.pickupLng as number);
      if (distKmVal > radiusKm) continue;

      // Filter out expired requests. Firestore returns Timestamps — comparing
      // a Timestamp object to a Date with < is always false, so convert first.
      if (d.expiresAt && typeof (d.expiresAt as { toDate?: () => Date }).toDate === 'function'
          && (d.expiresAt as { toDate: () => Date }).toDate() < now) continue;

      // Gender match: driver must match the request's pref.
      if (!genderAllowed(driverGender, d.genderPref as GenderPref)) continue;

      // The ladder. Before this, every nearby gender-matching driver saw every
      // open pool and the first tap won; now a pool under offer belongs to one
      // driver until they answer or their time runs out.
      const { dispatch, legacy } = readDispatch(d);
      const createdAtMs = (d.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? null;
      const visibility = poolVisibleToDriver({
        dispatch,
        legacy,
        driverId: ctx.uid,
        createdAtMs,
        settings: dispatchSettings,
        now: nowMs,
      });
      if (visibility.reason === 'lapsed_gap') toAdvance.push(doc.id);
      if (!visibility.visible) continue;

      // Who is in the pool — first name and what each of them pays, in join
      // order, so the driver can weigh the whole pool before accepting.
      const farePerSeat = (d.agreedFarePerSeat ?? d.proposedFarePerSeat) as number;
      const names    = (d.passengerNames ?? {}) as Record<string, string>;
      const dropoffs = (d.passengerDropoffs ?? {}) as Record<string, { areaName?: string } | undefined>;
      const members  = ((d.passengers ?? []) as string[]).map((uid) => ({
        name:            names[uid] ?? 'Rider',
        farePerSeat,
        // The leader rides to the pool destination; joiners may have their own
        // drop-off inside the radius.
        dropoffAreaName: dropoffs[uid]?.areaName ?? (d.destinationAreaName as string),
      }));

      results.push({
        requestId:           doc.id,
        pickupAreaName:      d.pickupAreaName,
        destinationAreaName: d.destinationAreaName,
        proposedFarePerSeat: d.proposedFarePerSeat,
        farePerSeat,
        totalSlots:          d.totalSlots,
        filledSlots:         d.filledSlots,
        slotsAvailable:      (d.totalSlots as number) - (d.filledSlots as number),
        genderPref:          d.genderPref,
        members,
        totalFare:           farePerSeat * (d.filledSlots as number),
        totalFareIfFull:     farePerSeat * (d.totalSlots as number),
        distanceKm:          Math.round(distKmVal * 10) / 10,
        // The countdown. `exclusive` is what the card keys its "Yours for 20s"
        // banner and its Pass button off; an open-to-all pool carries neither.
        exclusive:           visibility.exclusive,
        offerExpiresAt:      visibility.offerExpiresAt,
        offerNote:           visibility.exclusive && visibility.offerExpiresAt
                               ? describeOffer(visibility.offerExpiresAt, nowMs)
                               : null,
      });
    }
  }

  // A ride this driver is holding comes first however far away it is — it is
  // the only one with a clock on it. The rest stay nearest-first.
  results.sort((a: any, b: any) =>
    Number(b.exclusive) - Number(a.exclusive) || a.distanceKm - b.distanceKm);

  // Lapsed ladders this read walked past, moved on now — which is what keeps
  // the hand-off between drivers feeling instant instead of waiting on the
  // one-minute sweeper. Awaited, because a promise left running after a
  // function returns can be frozen before it commits; bounded to five, so one
  // driver opening the app in a stale city does not pay to repair all of it.
  // The rides these offers go to appear in this driver's NEXT poll, not this
  // response — they are not theirs to see, which is rather the point.
  for (const requestId of toAdvance.slice(0, 5)) {
    await advancePoolLadder(requestId, { now: nowMs });
  }

  return { requests: results };
});

// ── getNearbyActiveRides (passenger — Task 2: anonymous discovery) ─────────────

const NearbyActiveSchema = z.object({
  lat:      z.number().min(-90).max(90),
  lng:      z.number().min(-180).max(180),
  radiusKm: z.number().min(0.5).max(5).default(2),
});

export const getNearbyActiveRides = onCall(async (req) => {
  // Both passengers and drivers may call this.
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in required.');

  const p = NearbyActiveSchema.safeParse(req.data);
  if (!p.success) invalid('Invalid location data.');
  const { lat, lng, radiusKm } = p.data;

  const radiusM = radiusKm * 1000;
  const bounds = geohashQueryBounds([lat, lng], radiusM);

  // Query both active pool ride REQUESTS (passenger-initiated) and open
  // driver-posted pool RIDES, anonymise everything before returning.
  const [requestSnaps, rideSnaps] = await Promise.all([
    Promise.all(
      bounds.map((b) =>
        db.collection('poolRideRequests')
          // 'open' too: pools are joinable while still looking for a driver, so
          // riders can gather before one accepts.
          .where('status', 'in', ['open', 'active', 'full'])
          .where('pickupGeohash', '>=', b[0])
          .where('pickupGeohash', '<=', b[1])
          .get()
      )
    ),
    // Driver-initiated pool rides use pickup stored under pickup.lat/lng
    // with NO geohash — do a broad query then haversine filter.
    db.collection('poolRides')
      .where('status', 'in', ['open', 'collecting'])
      .limit(100)
      .get(),
  ]);

  const rides: object[] = [];
  const seen = new Set<string>();

  // Pool ride requests (passenger-initiated).
  for (const snap of requestSnaps) {
    for (const doc of snap.docs) {
      if (seen.has(doc.id)) continue;
      seen.add(doc.id);
      const d = doc.data();
      const distKmVal = distKm(lat, lng, d.pickupLat as number, d.pickupLng as number);
      if (distKmVal > radiusKm) continue;

      // Driverless requests expire — don't advertise a pool nobody can ride.
      if (d.status === 'open'
          && d.expiresAt && typeof (d.expiresAt as { toDate?: () => Date }).toDate === 'function'
          && (d.expiresAt as { toDate: () => Date }).toDate() < new Date()) continue;

      // A car with no seat left is not a suggestion, it is a disappointment.
      // Full pools used to come back so the list could grey them out; nobody
      // reads a list of rides they cannot take, so they leave the feed instead.
      if ((d.totalSlots as number) - (d.filledSlots as number) <= 0) continue;

      rides.push({
        type:                'request',
        id:                  doc.id,
        status:              d.status,
        hasDriver:           d.driverId != null,
        pickupAreaName:      d.pickupAreaName,
        destinationAreaName: d.destinationAreaName,
        // Destination pin + drop zone so joiners can pick a drop-off inside it.
        destinationLat:      d.destinationLat,
        destinationLng:      d.destinationLng,
        dropRadiusM:         (d.dropRadiusM as number) ?? 1000,
        farePerSeat:         d.agreedFarePerSeat ?? d.proposedFarePerSeat,
        totalSlots:          d.totalSlots,
        slotsAvailable:      (d.totalSlots as number) - (d.filledSlots as number),
        genderPref:          d.genderPref,
        maleSeats:           (d.maleSeats   as number) ?? 0,
        femaleSeats:         (d.femaleSeats as number) ?? 0,
        genderComposition:   d.genderComposition ?? 'all',
        distanceKm:          Math.round(distKmVal * 10) / 10,
      });
    }
  }

  // Driver-initiated pool rides.
  for (const doc of rideSnaps.docs) {
    if (seen.has(doc.id)) continue;
    seen.add(doc.id);
    const d = doc.data();
    const pLat = d.pickup?.lat as number ?? 0;
    const pLng = d.pickup?.lng as number ?? 0;
    if (pLat === 0 && pLng === 0) continue; // No coordinates stored (text-only offer).
    const distKmVal = distKm(lat, lng, pLat, pLng);
    if (distKmVal > radiusKm) continue;
    if ((d.maxSeats as number) - (d.takenSeats as number) <= 0) continue; // full
    // A car whose departure time has gone is not a seat, whatever the document
    // still says. The sweep retires it properly later (see poolRides/lifecycle.ts).
    if (rideHasDeparted(d.departureTime, Date.now())) continue;

    rides.push({
      type:                'ride',
      id:                  doc.id,
      pickupAreaName:      d.pickup?.address ?? 'Nearby',
      destinationAreaName: d.dropoff?.address ?? 'Destination',
      destinationLat:      d.dropoff?.lat ?? null,
      destinationLng:      d.dropoff?.lng ?? null,
      dropRadiusM:         (d.dropoffRadius as number) ?? 1000,
      farePerSeat:         d.perSeatFare,
      totalSlots:          d.maxSeats,
      slotsAvailable:      (d.maxSeats as number) - (d.takenSeats as number),
      genderPref:          d.genderPref,
      maleSeats:           (d.maleSeats   as number) ?? 0,
      femaleSeats:         (d.femaleSeats as number) ?? 0,
      genderComposition:   d.genderComposition ?? 'all',
      rideCategory:        d.rideCategory,
      distanceKm:          Math.round(distKmVal * 10) / 10,
    });
  }

  rides.sort((a: any, b: any) => a.distanceKm - b.distanceKm);
  return { rides };
});
