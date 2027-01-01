/**
 * Same-gender passenger matching across the shared pool gates and discovery.
 */
import { describe, it, expect, beforeEach } from 'vitest';

import { clearFirestore, db, makeReq, verifiedCnic } from '../../travelMate/__tests__/helpers';
import { sameGenderGate } from '../../trips/enRoute';
import { canJoinPool, computeGenderAccess } from '../../lib/genderAccess';
import { createSharedPool, getSharedPools, joinSharedPool, type PoolCard } from '../index';

const PICKUP = { lat: 33.6844, lng: 73.0479, address: 'F-7 Markaz, Islamabad' };
const DROPOFF = { lat: 33.7215, lng: 73.0433, address: 'F-11 Markaz, Islamabad' };

// ── The gate itself ─────────────────────────────────────────────────────────

describe('sameGenderGate', () => {
  const man = { gender: 'male', mixedOk: false };
  const woman = { gender: 'female', mixedOk: false };
  const openMan = { gender: 'male', mixedOk: true };
  const openWoman = { gender: 'female', mixedOk: true };

  it('lets only passengers with a known gender into an empty car', () => {
    expect(sameGenderGate([], 'male').allowed).toBe(true);
    expect(sameGenderGate([], 'female').allowed).toBe(true);
    expect(sameGenderGate([], 'unspecified').allowed).toBe(false);
  });

  it('keeps a men’s car for men and a women’s car for women', () => {
    expect(sameGenderGate([man], 'male').allowed).toBe(true);
    expect(sameGenderGate([woman], 'female').allowed).toBe(true);
    expect(sameGenderGate([man], 'female').allowed).toBe(false);
    expect(sameGenderGate([woman], 'male').allowed).toBe(false);
  });

  it('explains why an opposite-gender join is blocked', () => {
    const r = sameGenderGate([woman, woman], 'male');
    expect(r.allowed).toBe(false);
    expect((r as { reason: string }).reason).toContain('every passenger to opt in');
    const r2 = sameGenderGate([man], 'female');
    expect((r2 as { reason: string }).reason).toContain('every passenger to opt in');
  });

  it('gives a rider with no gender set an empty car only', () => {
    expect(sameGenderGate([man], 'unspecified').allowed).toBe(false);
    expect(sameGenderGate([woman], 'unspecified').allowed).toBe(false);
  });

  it('requires the joiner and every current passenger to opt in before mixing', () => {
    expect(sameGenderGate([openMan, openMan], 'female', true).allowed).toBe(true);
    expect(sameGenderGate([openMan, man], 'female', true).allowed).toBe(false);
    expect(sameGenderGate([openWoman], 'male', false).allowed).toBe(false);
    expect(sameGenderGate([{ ...openMan, bookedForOther: true }], 'female', true).allowed).toBe(false);
    expect(sameGenderGate([openMan], 'unspecified', true).allowed).toBe(false);
  });

  it('is unchanged for same-gender cars whatever the switches say', () => {
    expect(sameGenderGate([openMan], 'male', false).allowed).toBe(true);
    expect(sameGenderGate([man], 'male', true).allowed).toBe(true);
  });
});

describe('canJoinPool', () => {
  const currentComposition = computeGenderAccess(1, 0, 4, 'any');

  it('requires consent from the joining rider and every occupied seat to create a mixed group', () => {
    const base = {
      currentComposition,
      maleSeats: 1,
      femaleSeats: 0,
      joinerGender: 'female',
      maxSeats: 4,
      aboardMixedRideOk: [true],
    };
    expect(canJoinPool({ ...base, joinerMixedRideOk: true }).allowed).toBe(true);
    expect(canJoinPool({ ...base, joinerMixedRideOk: true, aboardMixedRideOk: [false] }).allowed).toBe(false);
    expect(canJoinPool({ ...base, joinerMixedRideOk: false }).allowed).toBe(false);
  });

  it('keeps same-gender joins independent of opt-in and honors hard driver preference', () => {
    expect(canJoinPool({
      currentComposition,
      maleSeats: 1,
      femaleSeats: 0,
      joinerGender: 'male',
      maxSeats: 4,
    }).allowed).toBe(true);
    expect(canJoinPool({
      currentComposition,
      maleSeats: 1,
      femaleSeats: 0,
      joinerGender: 'female',
      joinerMixedRideOk: true,
      aboardMixedRideOk: [true],
      maxSeats: 4,
      driverGenderPref: 'male_only',
    }).allowed).toBe(false);
  });
});

// ── End to end, through the callables, with real people ─────────────────────

const create = (uid: string, extra: Record<string, unknown> = {}) =>
  createSharedPool.run(makeReq({
    city: 'islamabad', label: 'F-7 to F-11', rideType: 'mini', pickup: PICKUP, dropoff: DROPOFF, ...extra,
  }, uid)) as Promise<{ poolId: string }>;

/**
 * "HH:MM" in Pakistan time, two hours out.
 *
 * A pool with no departure time sends a car the moment a second rider books,
 * so the seats move from `bookings` into the car's roster immediately. A future
 * time keeps the pool GATHERING, which is the only way to inspect a booking.
 */
const laterToday = () => new Date(Date.now() + 2 * 3600_000 + 5 * 3600_000).toISOString().slice(11, 16);

const search = async (uid: string): Promise<PoolCard[]> =>
  ((await getSharedPools.run(makeReq({
    city: 'islamabad',
    from: { lat: PICKUP.lat, lng: PICKUP.lng },
    to: { lat: DROPOFF.lat, lng: DROPOFF.lng },
  }, uid))) as { pools: PoolCard[] }).pools;

describe('two riders, one car — the rule as riders meet it', () => {
  beforeEach(async () => {
    await clearFirestore();
    await db().doc('users/g-man').set({ ...verifiedCnic(), name: 'Ali', gender: 'male' });
    await db().doc('users/g-man2').set({ ...verifiedCnic(), name: 'Bilal', gender: 'male' });
    await db().doc('users/g-woman').set({ ...verifiedCnic(), name: 'Sara', gender: 'female' });
    await db().doc('users/g-open-man').set({ ...verifiedCnic(), name: 'Omar', gender: 'male', mixedRideOk: true });
    await db().doc('users/g-open-man2').set({ ...verifiedCnic(), name: 'Zain', gender: 'male', mixedRideOk: true });
    await db().doc('users/g-open-woman').set({ ...verifiedCnic(), name: 'Hina', gender: 'female', mixedRideOk: true });
    await db().doc('users/g-none').set({ ...verifiedCnic(), name: 'Nobody' });
  });

  it('a second man joins the first man’s car', async () => {
    const { poolId } = await create('g-man');
    const res = await joinSharedPool.run(makeReq({ poolId }, 'g-man2'));
    expect((res as { status: string }).status).toBeTruthy();
  });

  it('a woman without opt-in is refused a mixed-gender join, and told why', async () => {
    const { poolId } = await create('g-man');
    await expect(joinSharedPool.run(makeReq({ poolId }, 'g-woman'))).rejects.toThrow(/every passenger to opt in/i);
  });

  it('and the men’s car is not even offered to her — a Join that can only fail is no offer', async () => {
    const { poolId } = await create('g-man');
    expect((await search('g-woman')).some((p) => p.id === poolId)).toBe(false);
    expect((await search('g-man2')).some((p) => p.id === poolId)).toBe(true);
  });

  it('allows an opposite-gender join when both riders opted in', async () => {
    const { poolId } = await create('g-open-man');
    const res = await joinSharedPool.run(makeReq({ poolId }, 'g-open-woman'));
    expect((res as { status: string }).status).toBeTruthy();
  });

  it('requires opt-in from every passenger through the queued booking door too', async () => {
    const { poolId } = await create('g-open-man', { departTime: laterToday() });
    await joinSharedPool.run(makeReq({ poolId }, 'g-open-woman'));
    await expect(joinSharedPool.run(makeReq({ poolId }, 'g-man2'))).rejects.toThrow(/every passenger to opt in/i);
    const bookings = (await db().doc(`sharedPools/${poolId}`).get()).get('bookings') as { gender: string }[];
    expect(bookings.map((booking) => booking.gender)).toEqual(['male', 'female']);
  });

  it('lists an opted-in mixed pool to another opted-in passenger', async () => {
    const { poolId } = await create('g-open-man', { departTime: laterToday() });
    await joinSharedPool.run(makeReq({ poolId }, 'g-open-woman'));
    expect((await search('g-open-man2')).some((p) => p.id === poolId)).toBe(true);
  });

  it('a rider with no gender set gets an empty car, not somebody else’s', async () => {
    const { poolId } = await create('g-man');
    await expect(joinSharedPool.run(makeReq({ poolId }, 'g-none'))).rejects.toThrow();
  });

  it('three riders racing for one car never seat more than its seats', async () => {
    const { poolId } = await create('g-man', { departTime: laterToday() });
    for (const uid of ['r1', 'r2', 'r3', 'r4']) {
      await db().doc(`users/${uid}`).set({ ...verifiedCnic(), name: uid, gender: 'male' });
    }
    await Promise.allSettled(
      ['r1', 'r2', 'r3', 'r4'].map((uid) => joinSharedPool.run(makeReq({ poolId }, uid))),
    );
    const bookings = (await db().doc(`sharedPools/${poolId}`).get()).get('bookings') as unknown[];
    expect(bookings.length).toBeLessThanOrEqual(4);
    expect(new Set((bookings as { uid: string }[]).map((b) => b.uid)).size).toBe(bookings.length);
  });
});
