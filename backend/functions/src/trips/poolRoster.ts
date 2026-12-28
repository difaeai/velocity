/**
 * Who is in a shared car — for the destination pools people actually book.
 * ----------------------------------------------------------------------------
 * THE GAP THIS CLOSES
 * -------------------
 * Velocity grew two ways of putting several people in one car, and only one of
 * them ever wrote down who they were:
 *
 *   • EN-ROUTE pickups (`trips/enRoute`) store a rich `poolRiders` array — every
 *     rider's name, gender, boarding point and their own leg-split fare.
 *   • DESTINATION pools (booked on the booking screen, joined by invite code or
 *     from nearby discovery) stored `poolMembers: string[]` and nothing else.
 *
 * So on the pool a normal rider actually books, `poolRiders` was empty, and
 * everything downstream of it silently degraded:
 *   – the driver's drop-off panel fell back to one "Complete trip" button, so
 *     the first passenger out ended everybody's ride and the driver had no list
 *     of who was still aboard or what each of them owed;
 *   – the passenger's "sharing this car" card never rendered, so riders got in a
 *     car with strangers they were never told about, and never learned that
 *     their own ride was being shared at all.
 *
 * This module is the missing half: a roster written when a pool is created and
 * appended to when somebody joins.
 *
 * WHY A SECOND FIELD AND NOT `poolRiders`
 * ---------------------------------------
 * `poolRiders` carries the en-route fare split — boardM/alightM offsets along
 * the driver's corridor and a per-rider billable distance — and `ridersOnTrip`
 * treats its presence as "these riders are already priced against a road". A
 * destination pool has none of that (everyone rides the same route for the same
 * flat tier fare), so seeding `poolRiders` with zeroed offsets would quietly
 * feed the leg-split engine geometry that means nothing and change what people
 * are charged. `poolRoster` says only who is aboard, and the money keeps coming
 * from exactly where it came from before.
 *
 * WHAT IS SAFE TO PUT HERE
 * ------------------------
 * The trip document is readable by every pool member (see firestore.rules), so
 * the roster carries only what a co-rider is already entitled to know: a first
 * name, a gender, and the ends of their journey. Full names, phone numbers and
 * fares are never written here — the driver, who genuinely needs them to collect
 * the right cash from the right person, gets them from `getPoolRiders`, which
 * looks them up per caller.
 * ----------------------------------------------------------------------------
 */
import { Timestamp } from '../lib/firebase';

/** How somebody came to be in the car. */
export type PoolRosterKind = 'host' | 'share' | 'enroute';

/** One rider on a destination pool, as stored on the trip document. */
export interface PoolRosterEntry {
  uid: string;
  /** First name only — every co-rider can read this document. */
  firstName: string;
  /**
   * The gender of the person in the seat — not necessarily the account holder's.
   * Drives the make-up shown before joining. See lib/seatGender.
   */
  gender: string;
  /**
   * True when whoever booked this seat is not the person travelling in it.
   * Co-riders read it before they agree to share the car, which is the whole
   * reason it lives on a document they can read.
   */
  bookedForOther?: boolean;
  /**
   * This rider's own "open to mixed-gender rides" answer, as it stood when they
   * got in (users/{uid}.mixedRideOk).
   *
   * Copied here rather than looked up because the shared-ride gate needs EVERY
   * seat's answer, not just the joiner's: the owner's rule is that men ride
   * with men and women with women unless the people involved have each said
   * otherwise, and one person's opt-in cannot consent on another's behalf. A
   * seat taken before this field existed is absent, which reads as "has not
   * opted in" — the conservative answer, and the one that keeps the rule as
   * strict as it was for everybody already in a car.
   */
  mixedOk?: boolean;
  kind: PoolRosterKind;
  /**
   * What fellow riders made of this person, as it stood when they got in.
   *
   * A snapshot, not a live figure, and stored here rather than looked up for a
   * blunt reason: "Shared rides near you" renders a hundred cars at a time, and
   * reading a user document per rider to decorate that list would be three
   * hundred reads to draw one feed. The number moves slowly — a rider gains a
   * rating per shared ride — so a copy taken at boarding is accurate enough for
   * a feed. The screen where it actually decides something, the join screen,
   * reads it live instead; see getPoolJoinInfo.
   *
   * RAW, deliberately: the "too few ratings to show a number" rule lives in
   * coRiderStanding() and is applied where the value is displayed, so stored
   * rosters do not bake in a threshold that may change.
   */
  coRiderRating?: number | null;
  coRiderRatingCount?: number;
  pickupAddress: string | null;
  dropoffAddress: string | null;
  /**
   * Ordering, so the driver's list reads in the order people got on rather than
   * in whatever order the array happens to be in. A plain `Timestamp`, not
   * `serverTimestamp()` — Firestore refuses sentinel values inside arrays.
   */
  joinedAt: Timestamp;
  /** Set once the driver has let them out. Absent while they are still aboard. */
  droppedAt?: Timestamp | null;
  /** Set when the driver starts THIS rider's ride (boardPoolRider). */
  boardedAt?: Timestamp | null;
}

/**
 * Is this rider in the car?
 *
 * Each rider's ride is started on its own (boardPoolRider stamps `boardedAt`).
 * A trip started all at once — the trip-level Start ride, or any trip from
 * before per-rider starts existed — stamped nobody, and there everyone who got
 * in at the trip's own pickup is aboard once it is running. An en-route rider
 * gets in somewhere along the road, so only their own stamp says they did.
 */
export function isBoarded(
  rider: { kind?: string; boardedAt?: unknown },
  riders: { kind?: string; boardedAt?: unknown }[],
  status: unknown,
): boolean {
  if (rider.boardedAt) return true;
  if (rider.kind === 'enroute') return false;
  const startedPerRider = riders.some((r) => r.kind !== 'enroute' && r.boardedAt);
  return status === 'in_progress' && !startedPerRider;
}

/**
 * Who never got in, as the ride ends: neither started nor dropped off.
 *
 * Only a car whose riders were started one by one can say. A trip started all
 * at once stamped nobody, and there nobody is a no-show — the old behaviour,
 * so an older driver build is never told a rider it carried was absent.
 */
export function noShowsOf(
  riders: { uid: string; kind?: string; boardedAt?: unknown; droppedAt?: unknown }[],
): string[] {
  if (!riders.some((r) => r.boardedAt)) return [];
  return riders
    .filter((r) => !r.droppedAt && !isBoarded(r, riders, 'in_progress'))
    .map((r) => r.uid);
}

/** First name, for a document co-riders can read. Never the full name. */
export function firstNameOf(full: unknown, fallback = 'Rider'): string {
  const s = typeof full === 'string' ? full.trim() : '';
  if (!s) return fallback;
  return s.split(/\s+/)[0] ?? fallback;
}

const addressOf = (place: unknown): string | null => {
  const a = (place as { address?: unknown } | undefined)?.address;
  return typeof a === 'string' && a.trim() ? a.trim() : null;
};

/**
 * The roster entry for whoever booked the pool. Written by `createTrip`, so a
 * pool has a roster from the moment it exists rather than from its first joiner.
 */
export interface RosterArgs {
  uid: string;
  name: unknown;
  gender: unknown;
  /** Absent is the same as false — every caller that predates seat gender. */
  bookedForOther?: unknown;
  /** The rider's own `users/{uid}.mixedRideOk`. Absent reads as "not opted in". */
  mixedOk?: unknown;
  /** From the caller's own user document, where the call site already has it. */
  coRiderRating?: unknown;
  coRiderRatingCount?: unknown;
  pickup: unknown;
  dropoff: unknown;
}

export function hostRosterEntry(args: RosterArgs): PoolRosterEntry {
  return {
    uid: args.uid,
    firstName: firstNameOf(args.name),
    gender: typeof args.gender === 'string' ? args.gender : 'unspecified',
    bookedForOther: args.bookedForOther === true,
    mixedOk: args.bookedForOther !== true && args.mixedOk === true,
    kind: 'host',
    // Concrete values, never undefined: these entries go into an array field
    // and Firestore rejects undefined inside one.
    coRiderRating: typeof args.coRiderRating === 'number' ? args.coRiderRating : null,
    coRiderRatingCount:
      typeof args.coRiderRatingCount === 'number' ? args.coRiderRatingCount : 0,
    pickupAddress: addressOf(args.pickup),
    dropoffAddress: addressOf(args.dropoff),
    joinedAt: Timestamp.now(),
  };
}

/**
 * The roster entry for somebody joining by invite code or from discovery.
 *
 * A joiner rides the host's route, so their pickup and drop-off are the trip's —
 * they never picked their own. Recording them anyway keeps every entry the same
 * shape as an en-route rider's, which is what lets one drop-off list mix them.
 */
export function joinerRosterEntry(args: RosterArgs): PoolRosterEntry {
  return { ...hostRosterEntry(args), kind: 'share' };
}

/**
 * A rider picked up on the way. They used to exist only in `poolRiders`, so
 * the roster — which is what "Pools near you" and the invite screen read —
 * showed them as a nameless "Rider" of unknown gender, and the ♂/♀ count a
 * woman looks at before joining left them out entirely.
 */
export function enRouteRosterEntry(args: RosterArgs): PoolRosterEntry {
  return { ...hostRosterEntry(args), kind: 'enroute' };
}

/**
 * The roster for a trip, however that trip records its riders.
 *
 * Three sources, in the order they can be trusted:
 *   1. `poolRoster` — written by createTrip/joinPoolTrip. Complete.
 *   2. `poolMembers` — pools booked before this module existed. We know they are
 *      aboard and nothing else, so they read as "Rider" rather than being
 *      dropped from the list: a driver being told "4 riders, one unnamed" is far
 *      better than being told there are three.
 *   3. Nothing at all — a solo trip. Empty list.
 *
 * En-route riders are NOT merged in here; `getPoolRiders` prefers the richer
 * `poolRiders` array whenever a trip has one, and that array is already the full
 * picture for those trips.
 */
export function rosterForTrip(trip: FirebaseFirestore.DocumentData): PoolRosterEntry[] {
  const stored = trip.poolRoster as PoolRosterEntry[] | undefined;
  const members = (trip.poolMembers as string[] | undefined) ?? [];
  if (Array.isArray(stored) && stored.length > 0) {
    // Members is the authority on who is aboard; the roster is the authority on
    // who they are. A member with no roster row (joined during a deploy, say)
    // still has to appear, or the driver loses a passenger.
    const byUid = new Map(stored.map((r) => [r.uid, r]));
    const ordered = members.length ? members : stored.map((r) => r.uid);
    return ordered.map(
      (uid, i) =>
        byUid.get(uid) ?? {
          uid,
          firstName: 'Rider',
          gender: 'unspecified',
          kind: i === 0 ? 'host' : 'share',
          pickupAddress: addressOf(trip.pickup),
          dropoffAddress: addressOf(trip.dropoff),
          joinedAt: Timestamp.fromMillis(0),
        },
    );
  }
  if (members.length === 0) return [];
  return members.map((uid, i) => ({
    uid,
    firstName: i === 0 ? firstNameOf(trip.passengerName) : 'Rider',
    gender:
      i === 0 && typeof trip.passengerGender === 'string' ? trip.passengerGender : 'unspecified',
    kind: (i === 0 ? 'host' : 'share') as PoolRosterKind,
    pickupAddress: addressOf(trip.pickup),
    dropoffAddress: addressOf(trip.dropoff),
    joinedAt: Timestamp.fromMillis(0),
  }));
}
