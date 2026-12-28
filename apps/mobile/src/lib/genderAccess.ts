/**
 * Client-side mirror of backend/functions/src/lib/genderAccess.ts
 * Used for pool ride discovery filtering before the user attempts to join.
 */

export type GenderComposition = 'all' | 'male' | 'female' | 'none';
export type DriverGenderPref  = 'male_only' | 'female_only' | 'any';

export function computeGenderAccess(
  maleSeats: number,
  femaleSeats: number,
  maxSeats: number,
  driverPref: DriverGenderPref = 'any',
): GenderComposition {
  const total = maleSeats + femaleSeats;
  if (total >= maxSeats) return 'none';
  if (maleSeats > 0 && femaleSeats > 0) return 'none';
  if (driverPref === 'male_only') return 'male';
  if (driverPref === 'female_only') return 'female';
  if (maleSeats > 0) return 'male';
  if (femaleSeats > 0) return 'female';
  return 'all';
}

export function canJoinPool(opts: {
  currentComposition: GenderComposition;
  maleSeats: number;
  femaleSeats: number;
  joinerGender: string;
  joinerMixedRideOk?: boolean;
  aboardMixedRideOk?: readonly boolean[];
  maxSeats?: number;
  driverGenderPref?: DriverGenderPref;
  otherSeats?: number;
}): { allowed: true } | { allowed: false; reason: string } {
  const { currentComposition, maleSeats, femaleSeats, joinerGender } = opts;
  const otherSeats = Math.max(0, opts.otherSeats ?? 0);
  const occupiedSeats = maleSeats + femaleSeats + otherSeats;

  if (joinerGender !== 'male' && joinerGender !== 'female') {
    return { allowed: false, reason: 'Set your gender in your profile before joining a shared ride.' };
  }
  if (otherSeats > 0) {
    return {
      allowed: false,
      reason: 'This ride has a passenger whose gender is unknown, so no additional seats can be matched safely.',
    };
  }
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
      opts.aboardMixedRideOk?.length === maleSeats + femaleSeats &&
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

export interface RideGenderFields {
  genderComposition?: GenderComposition;
  maleSeats?: number;
  femaleSeats?: number;
  maxSeats?: number;
  genderPref?: DriverGenderPref;
  allPassengersMixedRideOk?: boolean;
  takenSeats?: number;
}

/** Whether a pool ride should appear in the browsing user's feed. */
export function isRideVisibleToUser(
  ride: RideGenderFields,
  userGender: string,
  userMixedRideOk = false,
): boolean {
  const maleSeats   = ride.maleSeats   ?? 0;
  const femaleSeats = ride.femaleSeats ?? 0;
  const maxSeats    = ride.maxSeats    ?? 4;
  const driverPref  = ride.genderPref  ?? 'any';

  const composition =
    ride.genderComposition ??
    computeGenderAccess(maleSeats, femaleSeats, maxSeats, driverPref);

  if (userGender !== 'male' && userGender !== 'female') return false;

  return canJoinPool({
    currentComposition: composition,
    maleSeats,
    femaleSeats,
    joinerGender: userGender,
    joinerMixedRideOk: userMixedRideOk,
    aboardMixedRideOk: Array.from(
      { length: maleSeats + femaleSeats },
      () => ride.allPassengersMixedRideOk === true,
    ),
    maxSeats,
    driverGenderPref: driverPref,
    otherSeats: Math.max(0, (ride.takenSeats ?? maleSeats + femaleSeats) - maleSeats - femaleSeats),
  }).allowed;
}

export function genderLabel(gender: string): string {
  if (gender === 'male') return '♂ Male';
  if (gender === 'female') return '♀ Female';
  return '? Unspecified';
}

/**
 * Who is already aboard a pool, as a short chip caption.
 *
 * Counts only — the discovery feeds are anonymous, so this never names anyone.
 * It is the one thing a rider needs before tapping "Join": whether they'd be
 * who is sharing the car, before the opt-in rule in `canJoinPool` is applied.
 */
/**
 * Which pool this is, in the only terms a rider cares about: is it the women's
 * car, the men's car, a mixed one, or nobody's yet.
 *
 * The driver's hard preference wins where it exists — a "Women only" route is a
 * women's car whether or not anyone has boarded. Otherwise it is read off who is
 * actually aboard: a car with two men in it is grouped with men's rides unless
 * the driver explicitly restricted it another way.
 */
export type PoolAudience = 'female' | 'male' | 'mixed' | 'open';

export function poolAudience(ride: {
  genderPref?: string;
  males?: number;
  females?: number;
}): PoolAudience {
  if (ride.genderPref === 'female_only') return 'female';
  if (ride.genderPref === 'male_only') return 'male';
  const males = ride.males ?? 0;
  const females = ride.females ?? 0;
  if (males > 0 && females > 0) return 'mixed';
  if (females > 0) return 'female';
  if (males > 0) return 'male';
  return 'open';
}

/**
 * Section headings for a feed split by audience.
 *
 * "Rides", not "pools": this is read by a rider, and the app says ride sharing
 * everywhere a rider can see. The `pool*` identifiers underneath keep their
 * names — they are the schema, not the wording.
 */
export const POOL_AUDIENCE_LABEL: Record<PoolAudience, string> = {
  female: '♀ Women’s rides',
  male: '♂ Men’s rides',
  mixed: '♂♀ Mixed rides (opt-in required)',
  open: '👥 Open — no one aboard yet',
};

/** The same thing as a chip on a single row. */
export const POOL_AUDIENCE_CHIP: Record<PoolAudience, string> = {
  female: '♀ Women',
  male: '♂ Men',
  mixed: '♂♀ Mixed (opt-in)',
  open: '👥 Open',
};

/** What a heading needs to say about why these rides are grouped together. */
export const POOL_AUDIENCE_NOTE: Record<PoolAudience, string> = {
  female: 'Only women are aboard or allowed',
  male: 'Only men are aboard or allowed',
  mixed: 'Every passenger must have opted in to mixed-gender travel',
  open: 'The first rider sets who can join',
};

/** The same four groups as a filter chip, with no heading grammar. */
export const POOL_AUDIENCE_FILTER: Record<PoolAudience, string> = {
  female: '♀ Women',
  male: '♂ Men',
  mixed: '♂♀ Opt-in',
  open: '👥 Open',
};

export function poolGenderSummary(males: number, females: number): string {
  if (males <= 0 && females <= 0) return '👥 Empty — you’d be first';
  const parts: string[] = [];
  if (males   > 0) parts.push(`♂ ${males}`);
  if (females > 0) parts.push(`♀ ${females}`);
  const mixed = males > 0 && females > 0 ? ' · mixed' : '';
  return `${parts.join('  ')} aboard${mixed}`;
}
