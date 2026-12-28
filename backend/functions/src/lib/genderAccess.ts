export type GenderComposition = 'all' | 'male' | 'female' | 'none';
export type DriverGenderPref  = 'male_only' | 'female_only' | 'any';

/**
 * Derives which gender may still JOIN a pool. The driver is not counted as a
 * passenger; cross-gender joins are decided separately using each passenger's
 * explicit opt-in.
 */
export function computeGenderAccess(
  maleSeats:  number,
  femaleSeats: number,
  maxSeats:   number,
  driverPref: DriverGenderPref = 'any',
): GenderComposition {
  const total = maleSeats + femaleSeats;

  if (total >= maxSeats) return 'none';
  if (maleSeats > 0 && femaleSeats > 0) return 'none';

  // Driver / leader hard preference overrides composition.
  if (driverPref === 'male_only')   return 'male';
  if (driverPref === 'female_only') return 'female';

  if (maleSeats > 0) return 'male';
  if (femaleSeats > 0) return 'female';
  return 'all';
}

/**
 * Returns true only when the joining passenger has a known gender. A join that
 * makes the passenger group mixed needs opt-in from the joiner and every
 * passenger already seated.
 *
 * Throws a descriptive reason string when blocked so callers can surface it.
 */
export function canJoinPool(opts: {
  currentComposition: GenderComposition;
  maleSeats:  number;
  femaleSeats: number;
  joinerGender: string;
  joinerMixedRideOk?: boolean;
  aboardMixedRideOk?: readonly boolean[];
  maxSeats?: number;
  driverGenderPref?: DriverGenderPref;
  /**
   * Riders already aboard whose gender is not set. They are invisible to the
   * male/female counts above, so without this a woman could be seated next to
   * one with no say in it. Treated as "could be either" — see below.
   */
  otherSeats?: number;
}): { allowed: true } | { allowed: false; reason: string } {
  const { currentComposition, maleSeats, femaleSeats, joinerGender } = opts;
  const otherSeats = Math.max(0, opts.otherSeats ?? 0);
  const joinerKnown = joinerGender === 'male' || joinerGender === 'female';

  if (!joinerKnown) {
    return { allowed: false, reason: 'Set your gender in your profile before joining a shared ride.' };
  }
  if (otherSeats > 0) {
    return {
      allowed: false,
      reason: 'This ride has a passenger whose gender is unknown, so no additional seats can be matched safely.',
    };
  }
  const occupiedSeats = maleSeats + femaleSeats + otherSeats;
  if (
    currentComposition === 'none' &&
    (opts.maxSeats === undefined || occupiedSeats >= opts.maxSeats)
  ) {
    return { allowed: false, reason: 'This ride is full or no longer accepting passengers.' };
  }
  if (opts.driverGenderPref === 'male_only' && joinerGender !== 'male') {
    return { allowed: false, reason: 'This ride is for male passengers only.' };
  }
  if (opts.driverGenderPref === 'female_only' && joinerGender !== 'female') {
    return { allowed: false, reason: 'This ride is for female passengers only.' };
  }

  const becomesMixed =
    (maleSeats > 0 && joinerGender === 'female') ||
    (femaleSeats > 0 && joinerGender === 'male') ||
    (maleSeats > 0 && femaleSeats > 0);
  if (becomesMixed) {
    const allAboardOptedIn =
      opts.aboardMixedRideOk?.length === occupiedSeats &&
      opts.aboardMixedRideOk.every((optedIn) => optedIn);
    if (!opts.joinerMixedRideOk || !allAboardOptedIn) {
      return {
        allowed: false,
        reason: 'A mixed-gender ride requires every passenger to opt in before joining.',
      };
    }
  }

  return { allowed: true };
}

/** Gender counts of the people already in a car, including the unknown ones. */
export function genderCounts(
  riders: ReadonlyArray<{ gender?: string | null; seats?: number }>,
): { male: number; female: number; other: number } {
  let male = 0;
  let female = 0;
  let other = 0;
  for (const r of riders) {
    const n = r.seats && r.seats > 0 ? r.seats : 1;
    if (r.gender === 'male') male += n;
    else if (r.gender === 'female') female += n;
    else other += n;
  }
  return { male, female, other };
}
