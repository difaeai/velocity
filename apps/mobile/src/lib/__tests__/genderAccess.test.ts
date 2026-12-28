import { describe, expect, it } from 'vitest';

import { canJoinPool, computeGenderAccess, isRideVisibleToUser } from '../genderAccess';

describe('shared-ride gender opt-in', () => {
  const composition = computeGenderAccess(1, 0, 4, 'any');

  it('allows an opposite-gender join only when every current passenger and the joiner opted in', () => {
    expect(canJoinPool({
      currentComposition: composition,
      maleSeats: 1,
      femaleSeats: 0,
      joinerGender: 'female',
      joinerMixedRideOk: true,
      aboardMixedRideOk: [true],
      maxSeats: 4,
    }).allowed).toBe(true);

    expect(canJoinPool({
      currentComposition: composition,
      maleSeats: 1,
      femaleSeats: 0,
      joinerGender: 'female',
      joinerMixedRideOk: true,
      aboardMixedRideOk: [false],
      maxSeats: 4,
    }).allowed).toBe(false);
  });

  it('keeps same-gender joins available without opt-in and honors hard driver limits', () => {
    expect(canJoinPool({
      currentComposition: composition,
      maleSeats: 1,
      femaleSeats: 0,
      joinerGender: 'male',
      maxSeats: 4,
    }).allowed).toBe(true);

    expect(canJoinPool({
      currentComposition: composition,
      maleSeats: 1,
      femaleSeats: 0,
      joinerGender: 'female',
      joinerMixedRideOk: true,
      aboardMixedRideOk: [true],
      maxSeats: 4,
      driverGenderPref: 'male_only',
    }).allowed).toBe(false);
  });

  it('offers a mixed ride in browsing only to riders who opted in', () => {
    const ride = {
      maleSeats: 1,
      femaleSeats: 0,
      maxSeats: 4,
      takenSeats: 1,
      allPassengersMixedRideOk: true,
      genderPref: 'any' as const,
    };

    expect(isRideVisibleToUser(ride, 'female', true)).toBe(true);
    expect(isRideVisibleToUser(ride, 'female', false)).toBe(false);
  });
});
