/**
 * Backend simulation of same-gender pooled ride booking.
 *
 * Scenario: driver Ali posts a pool route F-8 Markaz → Blue Area (Islamabad)
 * with his home-screen radius preference (pickup 500 m / drop 500 m) applied
 * to the ride. Four passengers request seats:
 *
 *   1. Four male passengers join from distinct pickup areas.
 *   2. A female passenger joins only because every passenger opted into mixed
 *      rides, regardless of the driver's gender.
 *   3. Legacy mixed rides without recorded consent reject queued acceptance.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { clearFirestore, confirmedCar, db, verifiedCnic } from '../../travelMate/__tests__/helpers';
import { joinPoolRide, driverAcceptPoolBatch } from '../index';

function makeReq<T>(data: T, uid: string, role = 'passenger'): CallableRequest<T> {
  return {
    data,
    auth: { uid, token: { uid, role } as unknown as admin.auth.DecodedIdToken },
    acceptsStreaming: false,
    rawRequest: {} as never,
  } as unknown as CallableRequest<T>;
}
const driverReq = <T>(data: T, uid: string) => makeReq(data, uid, 'driver');

// ── Cast: F-8 Markaz → Blue Area, Islamabad ───────────────────────────────────

const DRIVER = 'driver-ali';
const AHMED  = 'passenger-ahmed';   // male
const SARA   = 'passenger-sara';    // female
const BILAL  = 'passenger-bilal';   // male
const USMAN  = 'passenger-usman';   // male
const NADIA  = 'passenger-nadia';   // female
const FARAZ  = 'passenger-faraz';  // male

const F8_MARKAZ  = { lat: 33.7086, lng: 73.0353, address: 'F-8 Markaz, Islamabad' };
const BLUE_AREA  = { lat: 33.7167, lng: 73.0646, address: 'Blue Area, Islamabad' };
const RIDE_ID    = 'ride-f8-bluearea';

// Pickup points all inside the driver's 500 m pickup zone around F-8 Markaz
// (0.001° latitude ≈ 111 m).
const PICKUPS: Record<string, { lat: number; lng: number; address: string }> = {
  [AHMED]: { lat: 33.7090, lng: 73.0350, address: 'F-8/3 Street 30 (≈50m from Markaz)' },
  [SARA]:  { lat: 33.7080, lng: 73.0360, address: 'F-8 Katchery Road (≈90m from Markaz)' },
  [BILAL]: { lat: 33.7100, lng: 73.0345, address: 'F-8/2 Park gate (≈170m from Markaz)' },
  [USMAN]: { lat: 33.7070, lng: 73.0340, address: 'F-8/4 corner (≈210m from Markaz)' },
  [NADIA]: { lat: 33.7088, lng: 73.0356, address: 'F-8 Markaz plaza (≈30m from Markaz)' },
  [FARAZ]: { lat: 33.7083, lng: 73.0346, address: 'F-8/1 Street 20 (≈80m from Markaz)' },
};

async function seedUser(uid: string, gender: 'male' | 'female', name: string) {
  await db().doc(`users/${uid}`).set({ ...verifiedCnic(),
    gender,
    name,
    displayName: name,
    mixedRideOk: true,
    phone: '+92300000' + uid.length,
  });
}

/** An approved driver, cleared to take riders on. */
async function seedDriver(uid: string) {
  await db().doc(`drivers/${uid}`).set({
    driverId: uid,
    verificationStatus: 'approved',
    online: true,
    gender: 'female',
    vehicleLabel: 'Suzuki Cultus',
    plate: 'ISB-778',
    ...confirmedCar(),
  });
}

/** The ride the driver posts — radius fields come from his home-screen preference. */
async function seedRide(overrides: Record<string, unknown> = {}) {
  await db().doc(`poolRides/${RIDE_ID}`).set({
    driverId:          DRIVER,
    driverName:        'Ali Khan',
    driverRating:      4.9,
    driverVehicle:     'Suzuki Cultus',
    driverPlate:       'ISB-778',
    driverGender:      'male',
    genderPref:        'any',
    rideCategory:      'mini',
    pickup:            F8_MARKAZ,
    dropoff:           BLUE_AREA,
    pickupRadius:      500,   // ← driver's pool pickup radius preference
    dropoffRadius:     500,   // ← driver's pool drop radius preference
    maxSeats:          4,
    takenSeats:        0,
    maleSeats:         0,
    femaleSeats:       0,
    genderComposition: 'all',
    perSeatFare:       250,
    baseFare:          750,
    status:            'open',
    departureTime:     admin.firestore.Timestamp.fromDate(new Date(Date.now() + 60 * 60 * 1000)),
    createdAt:         admin.firestore.FieldValue.serverTimestamp(),
    ...overrides,
  });
}

function join(uid: string) {
  return joinPoolRide.run(
    makeReq(
      {
        rideId:         RIDE_ID,
        pickupLat:      PICKUPS[uid].lat,
        pickupLng:      PICKUPS[uid].lng,
        pickupAddress:  PICKUPS[uid].address,
        dropoffAddress: BLUE_AREA.address,
      },
      uid,
    ),
  );
}

const ride = async () => (await db().doc(`poolRides/${RIDE_ID}`).get()).data()!;
const queuedRequests = async (gender: string) =>
  (
    await db()
      .collection(`poolRides/${RIDE_ID}/joinRequests`)
      .where('status', '==', 'queued')
      .where('userGender', '==', gender)
      .get()
  ).docs;
beforeEach(async () => {
  await clearFirestore();
  await Promise.all([
    seedUser(AHMED, 'male', 'Ahmed Raza'),
    seedUser(SARA, 'female', 'Sara Iqbal'),
    seedUser(BILAL, 'male', 'Bilal Sheikh'),
    seedUser(USMAN, 'male', 'Usman Tariq'),
    seedUser(NADIA, 'female', 'Nadia Hussain'),
    seedUser(FARAZ, 'male', 'Faraz Khan'),
    // Both drivers have photographed the car they are driving. Without it every
    // batch accept is refused by the car-photo guard before it reaches the rule
    // the test is actually about — including the imposter's, whose refusal has
    // to stay "not your pool ride".
    seedDriver(DRIVER),
    seedDriver('driver-imposter'),
  ]);
  await seedRide();
});

describe('pool batching simulation — F-8 Markaz → Blue Area', () => {
  it('seats four same-gender passengers with different pickup areas, independent of driver gender', async () => {
    for (const uid of [AHMED, BILAL, USMAN, FARAZ]) {
      const result = await join(uid);
      expect(result.queued).toBe(false);
    }

    const snap = await ride();
    expect(snap).toMatchObject({
      takenSeats: 4,
      maleSeats: 4,
      femaleSeats: 0,
      status: 'full',
    });
    expect(snap.ridersPublic).toHaveLength(4);
    expect(snap.ridersPublic.every((r: { gender: string }) => r.gender === 'male')).toBe(true);
    expect(new Set(snap.ridersPublic.map((r: { pickupArea: string }) => r.pickupArea)).size).toBe(4);
    await expect(join(NADIA)).rejects.toThrow(/not accepting|full/i);
  });

  it('blocks double-joining the same ride', async () => {
    await join(AHMED);
    await expect(join(AHMED)).rejects.toThrow(/already have a seat/i);
  });

  it('seats opposite-gender passengers when both opted into mixed rides', async () => {
    await join(AHMED);
    const result = await join(SARA);
    expect(result.queued).toBe(false);
    expect(await ride()).toMatchObject({
      takenSeats: 2,
      maleSeats: 1,
      femaleSeats: 1,
      allPassengersMixedRideOk: true,
    });
    expect((await queuedRequests('female')).length).toBe(0);
  });

  it('rejects a batch accept from a driver who does not own the ride', async () => {
    await seedRide({ takenSeats: 2, maleSeats: 1, femaleSeats: 1, status: 'collecting' });
    for (const uid of [BILAL, USMAN]) {
      await db().doc(`poolRides/${RIDE_ID}/joinRequests/${uid}`).set({
        status: 'queued',
        userGender: 'male',
        userName: uid,
        pickupAddress: PICKUPS[uid].address,
      });
    }
    await expect(
      driverAcceptPoolBatch.run(driverReq({ rideId: RIDE_ID, gender: 'male' }, 'driver-imposter')),
    ).rejects.toThrow(/not your pool ride/i);
  });

  it('does not accept legacy queued riders into a mixed-gender ride', async () => {
    await seedRide({ takenSeats: 2, maleSeats: 1, femaleSeats: 1, status: 'collecting' });
    for (const uid of [BILAL, USMAN]) {
      await db().doc(`poolRides/${RIDE_ID}/joinRequests/${uid}`).set({
        status: 'queued',
        userGender: 'male',
        userName: uid,
        pickupAddress: PICKUPS[uid].address,
      });
    }

    await expect(
      driverAcceptPoolBatch.run(driverReq({ rideId: RIDE_ID, gender: 'male' }, DRIVER)),
    ).rejects.toThrow(/every passenger to opt in/i);
    expect((await ride()).takenSeats).toBe(2);
  });

  it('never seats more riders than the car has when they all join at the same moment', async () => {
    await seedRide({ maxSeats: 2 });
    const results = await Promise.allSettled([AHMED, BILAL, USMAN].map(join));
    const seated = results.filter((r) => r.status === 'fulfilled' && !(r.value as { queued: boolean }).queued);
    const snap = await ride();
    expect(snap.takenSeats).toBeLessThanOrEqual(2);
    expect(seated).toHaveLength(snap.takenSeats);
  });
});
