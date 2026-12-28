/**
 * En-route pickups and driver routes.
 * ----------------------------------------------------------------------------
 * Two features, one engine.
 *
 * 1. RIDERS ON THE WAY. Ali pools F-10 → F-6. Nobody has joined him, or somebody
 *    has and there is still a seat. Along the way the car passes F-9, where
 *    somebody else is waiting for a pool ride that happens to be going the same
 *    direction. The driver can take them: the fare is recomputed for everybody by
 *    the leg-split (see lib/enRouteFare), each rider pays for the road they are
 *    actually on, and the driver's gross goes up.
 *
 * 2. THE DRIVER'S OWN ROUTE. A driver who is not on a trip at all — heading home,
 *    say — declares where they are going. Pool requests that lie along that route
 *    show up in their feed and can be picked up the same way. Earning on a drive
 *    they were making anyway.
 *
 * Both reduce to: *the driver has a corridor, who is on it?* The corridor comes
 * from the pool trip in case 1 and from `driverRoutes/{uid}` in case 2, and from
 * there every rule, every gate and every rupee is the same code.
 *
 * WHY RIDERS ARE ONLY EVER TAKEN FROM POOL REQUESTS
 * An en-route rider gets into a car with strangers. Someone who booked a pool
 * knew that when they booked — that is what pooling is. Someone who booked a solo
 * ride did not, and no discount makes that an acceptable surprise. So en-route
 * candidates are always `pool: true` requests, in both modes. A driver who wants
 * an exclusive fare still bids on it the ordinary way.
 *
 * WHAT THE PEOPLE ALREADY IN THE CAR SEE
 * Everything. The moment a rider is added, every seated passenger's trip document
 * gains them — name, gender, where they get in, where they get out — and they are
 * pushed a notification saying who just joined and what it did to their own fare.
 * They can call the driver from the same screen. Nobody finds a stranger in the
 * car without having been told.
 */
import { HttpsError, onCall } from '../lib/sessionCallable';
import { logger } from 'firebase-functions';
import { z } from 'zod';

import { db, FieldValue, Timestamp } from '../lib/firebase';
import { docId, invalid, requireAuth, requireRole } from '../lib/guards';
import { rateLimit } from '../lib/ratelimit';
import { sendToUser } from '../lib/fcm';
import { computeGenderAccess, canJoinPool, genderCounts } from '../lib/genderAccess';
import { loadFareConfigFor } from '../fare/cityConfig';
import { assertCommissionClear, commissionBreakdown, getCommissionSettings } from '../domain/commission';
import { pktDayKey } from '../domain/dailyTarget';
import { assertVehicleConfirmed } from '../domain/vehicleCheck';
import { assertFaceCheckedIn } from '../domain/faceCheckIn';
import { assertOutstandingClear, getCancellationSettings } from '../domain/cancellation';
import { MAX_POOL_RIDERS, poolPerSeatFare } from '../domain/fares';
import { TripStatus } from '../domain/types';
import {
  CityFareConfig,
  DEFAULT_ISLAMABAD_RAWALPINDI,
  VehicleCategory,
  calculateFare,
} from '../fare/fareEngine';
import {
  Corridor,
  LatLng,
  POLYLINE_REJECTION_MESSAGE,
  buildCorridor,
  decodePolyline,
  haversineM,
  projectToCorridor,
  validateRoutePolyline,
} from '../lib/corridor';
import { orderStops } from './poolPricing';
import { fetchRouteServerSide, serverRoutingConfigured } from '../lib/routes';
import { enRouteRosterEntry, firstNameOf, isBoarded, rosterForTrip } from './poolRoster';
import {
  CORRIDOR_REJECTION_MESSAGE,
  CorridorFit,
  corridorRadiusChoicesM,
  effectiveCorridorRadiusM,
  EnRouteSettings,
  checkCorridorFit,
  getEnRouteSettings,
} from '../lib/enRouteMatch';
import {
  MIN_PER_KM,
  RiderSegment,
  driverIsNotWorseOff,
  splitEnRouteFares,
} from '../lib/enRouteFare';

// ── Shared shapes ────────────────────────────────────────────────────────────

/** RideType → fare-engine category. Mirrors RIDE_TO_ENGINE_CAT in trips/index. */
export const RIDE_TO_CAT: Record<string, VehicleCategory> = {
  bike: 'moto',
  auto: 'rickshaw',
  mini: 'mini',
  ac: 'ac_car',
  comfort: 'luxury',
  xl: 'luxury',
};

/** Statuses in which a trip is still carrying (or about to carry) people. */
const CARRYING: ReadonlySet<TripStatus> = new Set<TripStatus>([
  'matched',
  'arriving',
  'arrived',
  'in_progress',
]);

/** A declared driver route goes stale rather than lingering forever. */
const ROUTE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

const geoSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  address: z.string().max(200).optional(),
});

/** A rider on a shared trip, as stored on the carrier trip document. */
export interface PoolRider {
  uid: string;
  name: string;
  gender: string;
  seats: number;
  rideType: string;
  pickup: { lat: number; lng: number; address?: string };
  dropoff: { lat: number; lng: number; address?: string };
  /** Where they sit on the driver's route. */
  boardM: number;
  alightM: number;
  pickupOffsetM: number;
  dropoffOffsetM: number;
  /** What they would have paid alone — the ceiling on what they can be charged. */
  soloFare: number;
  fare: number;
  billableKm: number;
  /** 'host' booked the trip · 'share' joined by invite link · 'enroute' picked up on the way. */
  kind: 'host' | 'share' | 'enroute';
  /** The request document they came from, for en-route riders. */
  originTripId: string | null;
  /** Private gate input, hydrated from the consent-bearing pool roster. */
  mixedRideOk?: boolean;
  bookedForOther?: boolean;
  /**
   * A plain Timestamp, never serverTimestamp(): these riders live in an ARRAY
   * on the trip, and Firestore rejects sentinel values inside arrays — which
   * is exactly what made every "Pick them up" fail before this was a Timestamp.
   */
  joinedAt?: FirebaseFirestore.Timestamp;
}

/** The driver's corridor: where they are going and the road they take to get there. */
interface ResolvedCorridor {
  source: 'trip' | 'driver_route';
  origin: LatLng & { address?: string };
  destination: LatLng & { address?: string };
  polyline: string;
  corridor: Corridor;
  settings: EnRouteSettings;
  /**
   * True when WE fetched this road from Google, false when it came off the
   * driver's phone. Recorded on the trip so a fare dispute can always be told
   * which one it was priced from.
   */
  trusted: boolean;
}

// ── Fare helpers ─────────────────────────────────────────────────────────────

/** The fare table of the city the corridor starts in (see fare/cityConfig). */
export async function loadFareConfig(
  origin?: { lat: number; lng: number } | null,
): Promise<CityFareConfig> {
  return (await loadFareConfigFor(origin ?? null)) ?? DEFAULT_ISLAMABAD_RAWALPINDI;
}

/**
 * What a rider would pay riding alone, priced the way the whole app prices —
 * haversine distance, 3.5 min/km, the city fare engine. This is the ceiling on
 * what any en-route split may ever charge them, which is what makes the
 * client-supplied polyline safe to trust for geometry.
 */
function soloFareFor(
  cfg: CityFareConfig,
  rideType: string,
  pickup: LatLng,
  dropoff: LatLng,
): number {
  const distanceKm = Math.max(
    0.5,
    haversineM(pickup.lat, pickup.lng, dropoff.lat, dropoff.lng) / 1000,
  );
  return calculateFare(cfg, {
    category: RIDE_TO_CAT[rideType] ?? 'mini',
    distanceKm,
    durationMin: Math.max(3, distanceKm * MIN_PER_KM),
  }).recommendedFare;
}

/** Seats already spoken for. */
export const seatsUsed = (riders: PoolRider[]): number =>
  riders.reduce((n, r) => n + (r.seats || 1), 0);

/**
 * The pool tier a rider was promised on the booking screen, or null for someone
 * picked up en route who was never quoted one. Destination-pool riders keep this
 * as a ceiling forever — see INVARIANT 4 in enRouteFare.
 *
 * `tierBaseFare` is the fare the booking screen split: the host's AGREED fare
 * (what they offered and the driver accepted). This used to be the engine's
 * own solo estimate, which is usually lower — so the first pickup quietly
 * re-priced everyone below what the driver had accepted.
 */
function tierCapFor(rider: PoolRider, riders: PoolRider[], tierBaseFare: number): number | null {
  if (rider.kind === 'enroute') return null;
  const destinationRiders = riders.filter((r) => r.kind !== 'enroute').length;
  return poolPerSeatFare(tierBaseFare, Math.max(1, destinationRiders));
}

/** The fare the host agreed with the driver — the base of every pool tier. */
export function agreedFareOf(trip: FirebaseFirestore.DocumentData, fallback: number): number {
  const fare = (trip.fare as number | null | undefined) ?? (trip.offeredFare as number | undefined);
  return typeof fare === 'number' && fare > 0 ? fare : fallback;
}

/**
 * What the driver is actually going to be paid for this trip as it stands —
 * exactly what completeTrip would settle right now. This, not a re-pricing of
 * the same riders, is the "before" a pickup has to beat: measured against a
 * re-price, "+PKR 200" could be +128 in the driver's pocket, or even a loss
 * when the host had offered well above the engine's estimate.
 */
export function agreedGrossOf(trip: FirebaseFirestore.DocumentData): number {
  const stored = trip.poolDriverGross as number | undefined;
  if (typeof stored === 'number' && stored > 0) return stored;
  const members = (trip.poolMembers as string[] | undefined) ?? [trip.passengerId as string];
  const n = Math.max(1, members.length);
  const fare = agreedFareOf(trip, 0);
  return n > 1 ? poolPerSeatFare(fare, n) * n : fare;
}

/**
 * The priced riders stored on an en-route trip, or null when it has none.
 *
 * `poolMembers` is the authority on who is aboard. Anyone in it but missing
 * from `poolRiders` joined through "Pools near you" after an en-route pickup,
 * back when those joins were not priced in — they were left out of the car
 * total and out of every later seat and gender check. They ride the host's
 * road on the host's terms, so they are rebuilt from the host's row.
 */
function storedRiders(trip: FirebaseFirestore.DocumentData): PoolRider[] | null {
  const stored = trip.poolRiders as PoolRider[] | undefined;
  if (!Array.isArray(stored) || stored.length === 0) return null;
  const members = (trip.poolMembers as string[] | undefined) ?? [];
  const missing = members.filter((uid) => !stored.some((r) => r.uid === uid));
  if (missing.length === 0) return stored;
  const host = stored.find((r) => r.kind === 'host') ?? stored[0]!;
  const roster = new Map(rosterForTrip(trip).map((r) => [r.uid, r] as const));
  return [
    ...stored,
    ...missing.map((uid): PoolRider => ({
      ...host,
      uid,
      name: roster.get(uid)?.firstName ?? 'Rider',
      gender: roster.get(uid)?.gender ?? 'unspecified',
      seats: 1,
      kind: 'share',
      originTripId: null,
      joinedAt: undefined,
    })),
  ];
}

/**
 * Price a rider who joined a destination pool (invite link or "Pools near
 * you") onto a trip that already carries en-route riders.
 *
 * Such a trip settles from `poolDriverGross` — the leg-split total — so a
 * joiner written only into `poolMembers` was never billed, never counted as a
 * seat by the next pickup, and never seen by the next gender check. They are
 * priced in here like everyone else: they ride the host's road, their tier
 * ceiling is the host's agreed fare, and they never pay more than the per-seat
 * fare they were quoted to join. Null when the trip has no en-route pricing.
 */
export function priceShareJoinerOnto(
  trip: FirebaseFirestore.DocumentData,
  joiner: { uid: string; name: string; gender: string },
  cfg: CityFareConfig,
): {
  riders: PoolRider[];
  fares: Record<string, number>;
  gross: number;
  joinerFare: number;
  male: number;
  female: number;
} | null {
  const existing = storedRiders(trip);
  if (!existing) return null;
  const host = existing.find((r) => r.kind === 'host') ?? existing[0]!;
  const category = RIDE_TO_CAT[(trip.rideType as string) ?? 'mini'] ?? 'mini';
  const tierBase = agreedFareOf(trip, host.soloFare);
  const others = existing.filter((r) => r.uid !== joiner.uid);
  const rider: PoolRider = {
    ...host,
    uid: joiner.uid,
    name: firstNameOf(joiner.name),
    gender: joiner.gender,
    seats: 1,
    kind: 'share',
    originTripId: null,
    joinedAt: undefined,
  };
  const all = [...others, rider];
  const priced = priceRiders(all, cfg, category, tierBase);
  const quote = poolPerSeatFare(tierBase, all.length);
  const joinerFare = Math.min(priced.fares[rider.uid]!, quote);
  const fares = { ...priced.fares, [rider.uid]: joinerFare };
  const gross = priced.driverGross - priced.fares[rider.uid]! + joinerFare;
  const riders: PoolRider[] = all.map((r) => ({
    ...r,
    fare: fares[r.uid]!,
    billableKm: Math.round((priced.billableKm[r.uid] ?? 0) * 100) / 100,
    joinedAt: r.joinedAt ?? Timestamp.now(),
  }));
  for (const r of riders) delete (r as { mixedRideOk?: boolean }).mixedRideOk;
  return { riders, fares, gross, joinerFare, male: maleCount(riders), female: femaleCount(riders) };
}

/** Turn the stored riders into what the split needs, then price them. */
export function priceRiders(
  riders: PoolRider[],
  cfg: CityFareConfig,
  category: VehicleCategory,
  tierBaseFare: number,
) {
  const segments: RiderSegment[] = riders.map((r) => ({
    uid: r.uid,
    boardM: r.boardM,
    alightM: r.alightM,
    pickupOffsetM: r.pickupOffsetM,
    dropoffOffsetM: r.dropoffOffsetM,
    soloFare: r.soloFare,
    tierCap: tierCapFor(r, riders, tierBaseFare),
  }));
  return splitEnRouteFares(segments, cfg, category);
}

// ── Reading the riders already on a trip ─────────────────────────────────────

/**
 * The riders currently on a trip, in the rich form the split needs.
 *
 * Trips created before this feature only carry `poolMembers: string[]`, and
 * share-link joiners never had a pickup point recorded at all. Those riders are
 * reconstructed as boarding at the trip's pickup and riding to its destination —
 * which is exactly the assumption their flat-tier fare was already built on, so
 * nothing they were quoted moves.
 */
export function ridersOnTrip(
  trip: FirebaseFirestore.DocumentData,
  corridor: Corridor,
  cfg: CityFareConfig,
): PoolRider[] {
  const stored = storedRiders(trip);
  if (stored) {
    const rosterByUid = new Map(rosterForTrip(trip).map((rider) => [rider.uid, rider] as const));
    return stored.map((rider) => ({
      ...rider,
      bookedForOther: rosterByUid.get(rider.uid)?.bookedForOther === true,
      mixedRideOk:
        rosterByUid.get(rider.uid)?.bookedForOther !== true &&
        rosterByUid.get(rider.uid)?.mixedOk === true,
    }));
  }

  const hostId = trip.passengerId as string;
  const members = (trip.poolMembers as string[] | undefined) ?? [hostId];
  const pickup = trip.pickup as { lat: number; lng: number; address?: string };
  const dropoff = trip.dropoff as { lat: number; lng: number; address?: string };
  const rideType = (trip.rideType as string) ?? 'mini';
  const soloFare = soloFareFor(cfg, rideType, pickup, dropoff);

  // Names and genders come from the destination-pool roster where there is one,
  // so an en-route pickup onto a shared booking does not wipe out the identities
  // the riders and the driver were already being shown. The geometry below is
  // unchanged: the roster records who is aboard, never where they sit on the road.
  const roster = new Map(
    rosterForTrip(trip).map((r) => [r.uid, r] as const),
  );

  return members.map((uid) => ({
    uid,
    name:
      roster.get(uid)?.firstName
      ?? (uid === hostId ? ((trip.passengerName as string) ?? 'Rider') : 'Rider'),
    gender:
      roster.get(uid)?.gender
      ?? (uid === hostId ? ((trip.passengerGender as string) ?? 'unspecified') : 'unspecified'),
    seats: 1,
    rideType,
    pickup,
    dropoff,
    boardM: 0,
    alightM: corridor.lengthM,
    pickupOffsetM: 0,
    dropoffOffsetM: 0,
    soloFare,
    fare: (trip.poolPerSeatFare as number) ?? soloFare,
    billableKm: corridor.lengthM / 1000,
    kind: uid === hostId ? 'host' : 'share',
    originTripId: null,
    bookedForOther: roster.get(uid)?.bookedForOther === true,
    mixedRideOk:
      roster.get(uid)?.bookedForOther !== true &&
      roster.get(uid)?.mixedOk === true,
  }));
}

const maleCount = (riders: PoolRider[]) =>
  riders.filter((r) => r.gender === 'male').reduce((n, r) => n + (r.seats || 1), 0);
const femaleCount = (riders: PoolRider[]) =>
  riders.filter((r) => r.gender === 'female').reduce((n, r) => n + (r.seats || 1), 0);

// ── Resolving the driver's corridor ──────────────────────────────────────────

/**
 * The trip the driver is currently carrying, if any. That trip is the "carrier":
 * the document riders, fares and the settlement all live on.
 */
async function activeCarrierTrip(
  driverId: string,
): Promise<FirebaseFirestore.QueryDocumentSnapshot | null> {
  const snap = await db
    .collection('trips')
    .where('driverId', '==', driverId)
    .where('status', 'in', [...CARRYING])
    .limit(1)
    .get();
  return snap.empty ? null : snap.docs[0]!;
}

/**
 * Work out the driver's corridor: where they are going, and the road they take.
 *
 * The endpoints are NEVER taken from the client. They come from the carrier trip
 * or the declared route already in Firestore, so a driver cannot widen their own
 * corridor to sweep up rides that are not on their way.
 *
 * The road between those endpoints comes from one of three places, in order:
 *
 *   1. A ROUTE WE ALREADY FETCHED. Cached on the trip / driver-route document.
 *      A driver polling their feed every 20 seconds does not re-buy the same road.
 *   2. GOOGLE, FROM HERE. When GOOGLE_MAPS_SERVER_KEY is set we fetch it
 *      ourselves and cache it. The client's polyline is not even looked at.
 *   3. THE CLIENT'S POLYLINE. Only when there is no server key. Validated against
 *      the endpoints above before it is trusted an inch (validateRoutePolyline),
 *      and every fare it produces is still capped at the rider's own solo fare —
 *      so a doctored one cannot overcharge anyone. This is the fallback, not the
 *      plan, and it is also what keeps the feature alive through a Maps outage.
 */
export async function resolveCorridor(
  driverId: string,
  clientPolyline: string | undefined,
  carrier: FirebaseFirestore.DocumentSnapshot | null,
): Promise<ResolvedCorridor> {
  const settings = await getEnRouteSettings();
  if (!settings.enabled) {
    throw new HttpsError('failed-precondition', 'En-route pickups are turned off right now.');
  }

  let source: 'trip' | 'driver_route';
  let origin: LatLng & { address?: string };
  let destination: LatLng & { address?: string };
  /** Where to write a freshly-fetched route so we only ever buy it once. */
  let cacheRef: FirebaseFirestore.DocumentReference;
  let cacheField: string;
  let cached: string | null = null;

  if (carrier) {
    // The corridor of a trip already under way is that trip's own route — unless
    // it was itself started from a declared route, in which case the driver is
    // still ultimately heading home and that longer corridor is the real one.
    const stored = carrier.get('enRoute') as
      | { origin?: LatLng; destination?: LatLng; source?: string; polyline?: string; polylineSource?: string }
      | undefined;
    if (stored?.origin && stored?.destination) {
      source = (stored.source as 'trip' | 'driver_route') ?? 'trip';
      origin = stored.origin;
      destination = stored.destination;
    } else {
      source = 'trip';
      origin = carrier.get('pickup') as LatLng & { address?: string };
      destination = carrier.get('dropoff') as LatLng & { address?: string };
    }
    // Only reuse a cached road that WE fetched. A polyline that came off a client
    // is never promoted to the cache, so it can never be silently re-trusted.
    if (stored?.polylineSource === 'server' && stored.polyline) cached = stored.polyline;
    cacheRef = carrier.ref;
    cacheField = 'enRoute';
  } else {
    const routeSnap = await db.doc(`driverRoutes/${driverId}`).get();
    if (!routeSnap.exists || routeSnap.get('status') !== 'active') {
      throw new HttpsError(
        'failed-precondition',
        'Set where you are heading first, then we can show you riders on your way.',
      );
    }
    const expiresAt = routeSnap.get('expiresAt') as FirebaseFirestore.Timestamp | undefined;
    if (expiresAt && expiresAt.toDate() < new Date()) {
      throw new HttpsError('failed-precondition', 'Your route has expired. Set it again.');
    }
    source = 'driver_route';
    origin = routeSnap.get('origin') as LatLng & { address?: string };
    destination = routeSnap.get('destination') as LatLng & { address?: string };
    if (routeSnap.get('polylineSource') === 'server') {
      cached = (routeSnap.get('polyline') as string | undefined) ?? null;
    }
    cacheRef = routeSnap.ref;
    cacheField = '';
  }

  // ── 1. The road we already bought ──
  if (cached) {
    const points = decodePolyline(cached);
    if (points.length >= 2) {
      return {
        source,
        origin,
        destination,
        polyline: cached,
        corridor: buildCorridor(points),
        settings,
        trusted: true,
      };
    }
  }

  // ── 2. Ask Google ourselves ──
  if (serverRoutingConfigured()) {
    const fetched = await fetchRouteServerSide(origin, destination);
    if (fetched) {
      const payload = {
        polyline: fetched.polyline,
        polylineSource: 'server' as const,
        routeLengthM: Math.round(fetched.corridor.lengthM),
        routeDurationSec: fetched.durationSec,
      };
      // Cache it. Best-effort: a failed write costs one extra Routes call later,
      // it must never cost the driver their feed.
      await cacheRef
        .set(
          cacheField ? { [cacheField]: payload, updatedAt: FieldValue.serverTimestamp() } : payload,
          { merge: true },
        )
        .catch((e) => logger.warn('enRoute: could not cache the route', e));

      return {
        source,
        origin,
        destination,
        polyline: fetched.polyline,
        corridor: fetched.corridor,
        settings,
        trusted: true,
      };
    }
    // Google said no (quota, outage, no road between the points). Fall through:
    // a Maps problem is not a reason nobody can earn today.
  }

  // ── 3. The client's polyline, trusted only as far as we can throw it ──
  if (!clientPolyline) {
    throw new HttpsError(
      'failed-precondition',
      'We could not work out your road route. Check your connection and try again.',
    );
  }
  const check = validateRoutePolyline(decodePolyline(clientPolyline), origin, destination);
  if (!check.ok) {
    throw new HttpsError('invalid-argument', POLYLINE_REJECTION_MESSAGE[check.reason]);
  }

  return {
    source,
    origin,
    destination,
    polyline: clientPolyline,
    corridor: check.corridor,
    settings,
    trusted: false,
  };
}

// ── setDriverRoute ───────────────────────────────────────────────────────────

const setRouteSchema = z.object({
  origin: geoSchema,
  destination: geoSchema,
  /**
   * Encoded road polyline from the driver's client. Only a fallback: when the
   * backend has GOOGLE_MAPS_SERVER_KEY it fetches the road itself and never
   * looks at this.
   */
  polyline: z.string().min(4).max(60_000).optional(),
});

/**
 * Feature 2 — the driver declares where they are going, so riders on the way can
 * be found. Replaces any route they already had.
 */
export const setDriverRoute = onCall(async (req) => {
  const ctx = requireRole(req, 'driver');
  await rateLimit(ctx.uid, 'setDriverRoute', 20, 60);
  const parsed = setRouteSchema.safeParse(req.data);
  if (!parsed.success) invalid(parsed.error.issues[0]?.message ?? 'Invalid route.');
  const { origin, destination, polyline } = parsed.data;

  const [driverSnap, walletSnap, commission, cancellation, settings] = await Promise.all([
    db.doc(`drivers/${ctx.uid}`).get(),
    db.doc(`wallets/${ctx.uid}`).get(),
    getCommissionSettings(),
    getCancellationSettings(),
    getEnRouteSettings(),
  ]);

  if (!settings.enabled) {
    throw new HttpsError('failed-precondition', 'Driver routes are turned off right now.');
  }
  if (driverSnap.get('verificationStatus') !== 'approved') {
    throw new HttpsError('permission-denied', 'Only approved drivers can set a route.');
  }
  // The same gates that stop a driver bidding also stop them touting a route.
  assertCommissionClear(driverSnap, commission, pktDayKey());
  assertOutstandingClear(
    walletSnap,
    cancellation,
    'driver',
    commissionBreakdown(driverSnap, commission, pktDayKey()).creditRemaining,
  );
  // …and drivers who have not photographed the car they are driving: the
  // plate on the passenger's screen has to mean something.
  assertVehicleConfirmed(driverSnap);
  assertFaceCheckedIn(driverSnap);

  // The road, from Google, fetched here. This is the corridor the driver will be
  // matched on, so it is worth owning: we buy it once, now, and cache it on the
  // route document rather than re-deriving it on every poll.
  let corridor: Corridor;
  let routePolyline: string;
  let polylineSource: 'server' | 'client';

  const fetched = serverRoutingConfigured()
    ? await fetchRouteServerSide(origin, destination)
    : null;

  if (fetched) {
    corridor = fetched.corridor;
    routePolyline = fetched.polyline;
    polylineSource = 'server';
  } else {
    // No key, or Google is having a bad day. Fall back to the driver's own map —
    // checked against the endpoints they gave us before we believe a word of it.
    if (!polyline) {
      throw new HttpsError(
        'failed-precondition',
        'We could not work out the road to there. Check your connection and try again.',
      );
    }
    const check = validateRoutePolyline(decodePolyline(polyline), origin, destination);
    if (!check.ok) {
      throw new HttpsError('invalid-argument', POLYLINE_REJECTION_MESSAGE[check.reason]);
    }
    corridor = check.corridor;
    routePolyline = polyline;
    polylineSource = 'client';
  }

  await db.doc(`driverRoutes/${ctx.uid}`).set({
    driverId: ctx.uid,
    origin,
    destination,
    polyline: routePolyline,
    polylineSource,
    routeLengthM: Math.round(corridor.lengthM),
    ...(fetched ? { routeDurationSec: fetched.durationSec } : {}),
    vehicleType: (driverSnap.get('vehicleType') as string) ?? 'mini',
    status: 'active',
    expiresAt: new Date(Date.now() + ROUTE_TTL_MS),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  logger.info('Driver route set', {
    driverId: ctx.uid,
    routeKm: Math.round(corridor.lengthM / 1000),
    polylineSource,
  });
  return {
    ok: true,
    routeLengthM: Math.round(corridor.lengthM),
    corridorRadiusM: settings.corridorRadiusM,
    destRadiusM: settings.destRadiusM,
  };
});

/** The driver is done — stop showing them riders on a road they are no longer on. */
export const endDriverRoute = onCall(async (req) => {
  const ctx = requireRole(req, 'driver');
  await db.doc(`driverRoutes/${ctx.uid}`).set(
    { status: 'ended', endedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  return { ok: true };
});

// ── getEnRouteMatches ────────────────────────────────────────────────────────

const matchesSchema = z.object({
  /**
   * The road route, encoded, from the driver's own map. Only used when the
   * backend has no Maps key of its own — with GOOGLE_MAPS_SERVER_KEY set the
   * server fetches the road itself and this is ignored entirely.
   */
  polyline: z.string().min(4).max(60_000).optional(),
  /** Where the driver is now, so riders they have already passed are dropped. */
  driverLat: z.number().min(-90).max(90).optional(),
  driverLng: z.number().min(-180).max(180).optional(),
  /**
   * How far off the road the driver will go for a pickup, as they chose it on
   * the screen. Kept within the admin's maximum; the admin default when absent.
   */
  radiusM: z.number().int().min(100).max(10_000).optional(),
});

/**
 * Pool requests that lie on the driver's corridor and that they are actually
 * allowed to take — seats, gender rules, fare gate and all.
 *
 * Every rejection reason a candidate can hit is evaluated here by the same
 * functions `acceptEnRouteRider` uses, so the feed can never show a ride that
 * would be refused on tap.
 */
export const getEnRouteMatches = onCall(async (req) => {
  const ctx = requireRole(req, 'driver');
  const parsed = matchesSchema.safeParse(req.data);
  if (!parsed.success) invalid('Provide your current route.');
  const { polyline, driverLat, driverLng, radiusM } = parsed.data;

  const carrier = await activeCarrierTrip(ctx.uid);
  if (carrier && ((carrier.get('paymentMethod') as string) ?? 'cash') !== 'cash') {
    return { matches: [], seatsLeft: 0, walletTrip: true };
  }
  const resolved = await resolveCorridor(ctx.uid, polyline, carrier);
  const cfg = await loadFareConfig(resolved.origin);
  const { corridor, destination } = resolved;
  // The driver's own corridor width, inside the admin's limit.
  const corridorM = effectiveCorridorRadiusM(resolved.settings, radiusM);
  const settings = { ...resolved.settings, corridorRadiusM: corridorM };
  const radius = {
    corridorRadiusM: corridorM,
    maxCorridorRadiusM: resolved.settings.maxCorridorRadiusM,
    defaultCorridorRadiusM: resolved.settings.corridorRadiusM,
    radiusOptionsM: corridorRadiusChoicesM(resolved.settings),
  };

  // How far along its own route the car already is — gate 4.
  const driverAlongM =
    typeof driverLat === 'number' && typeof driverLng === 'number'
      ? projectToCorridor(corridor, { lat: driverLat, lng: driverLng }).alongM
      : null;

  // What is already in the car (nothing, in driver-route mode).
  const existing: PoolRider[] = carrier ? ridersOnTrip(carrier.data()!, corridor, cfg) : [];
  const category =
    RIDE_TO_CAT[(carrier?.get('rideType') as string) ?? 'mini'] ?? 'mini';
  // The tiers are cut from the fare the host agreed, and "before" is what the
  // driver would actually be paid right now — not a re-pricing of the same car.
  const tierBase = carrier
    ? agreedFareOf(carrier.data()!, existing.find((r) => r.kind === 'host')?.soloFare ?? 0)
    : 0;
  const grossBefore = carrier ? agreedGrossOf(carrier.data()!) : 0;
  const seatsLeft = MAX_POOL_RIDERS - seatsUsed(existing);

  // A rider already in the car can ASK for somebody standing on the road to be
  // picked up, because every extra rider cuts their own fare (see
  // trips/enRouteRider.ts). Those requests are flagged here so the driver can
  // see whose idea it was. It changes nothing about who decides: the gates
  // below are identical, and the driver can still say no.
  const askedTripIds = new Set<string>(
    ((carrier?.get('enRouteAsks') as { candidateTripId?: string }[] | undefined) ?? [])
      .map((ask) => ask.candidateTripId)
      .filter((id): id is string => typeof id === 'string'),
  );

  if (seatsLeft <= 0) return { matches: [], seatsLeft: 0, ...radius, destRadiusM: settings.destRadiusM };

  // Only pool requests, ever — see the file header.
  const openSnap = await db
    .collection('openRequests')
    .where('pool', '==', true)
    .limit(150)
    .get();

  const matches: object[] = [];

  for (const doc of openSnap.docs) {
    if (carrier && doc.id === carrier.id) continue; // our own trip
    const d = doc.data();

    const pickup = d.pickup as { lat?: number; lng?: number; address?: string } | undefined;
    const dropoff = d.dropoff as { lat?: number; lng?: number; address?: string } | undefined;
    if (typeof pickup?.lat !== 'number' || typeof dropoff?.lat !== 'number') continue;

    const seats = (d.seats as number) ?? 1;
    if (seats > seatsLeft) continue;

    // Cash only — see the note on `acceptEnRouteRider`.
    if (((d.paymentMethod as string) ?? 'cash') !== 'cash') continue;

    // Gates 1–4: is this rider on our way at all?
    const fit = checkCorridorFit(
      corridor,
      destination,
      { lat: pickup.lat!, lng: pickup.lng! },
      { lat: dropoff.lat!, lng: dropoff.lng! },
      settings,
      driverAlongM,
    );
    if (!fit.ok) continue;

    const candidate = await buildCandidate(doc.id, d, fit.fit, cfg);
    if (!candidate) continue;

    // Gender rules — the same ones that govern every other pool in the app.
    const gate = genderGate(existing, candidate);
    if (!gate.allowed) continue;

    // Price the car as it would be with them in it.
    const priced = priceRiders([...existing, candidate], cfg, category, tierBase || candidate.soloFare);

    // Gate 5 — never charge them more than the fare they themselves offered. It
    // is what makes taking them without a further ask defensible: they wanted a
    // pool, they get one now, at or below their own price.
    const theirFare = priced.fares[candidate.uid]!;
    if (theirFare > (d.offeredFare as number)) continue;

    // INVARIANT 2 — and never for less than the driver was already making.
    if (!driverIsNotWorseOff(grossBefore, priced.driverGross)) continue;

    matches.push({
      tripId: doc.id,
      passengerName: (d.passengerName as string) ?? 'Passenger',
      passengerGender: candidate.gender,
      passengerRating: (d.passengerRating as number) ?? 5,
      rideType: candidate.rideType,
      seats,
      pickup,
      dropoff,
      /** What this rider will pay — already discounted for sharing. */
      fare: theirFare,
      soloFare: candidate.soloFare,
      offeredFare: d.offeredFare as number,
      /** What the driver's whole car will be worth with them aboard. */
      driverGrossAfter: priced.driverGross,
      driverGrossBefore: grossBefore,
      earnExtra: priced.driverGross - grossBefore,
      /** New fares for the people already in the car — never higher than now. */
      ridersAfter: existing.map((r) => ({
        uid: r.uid,
        name: r.name,
        fareNow: r.fare,
        fareAfter: priced.fares[r.uid]!,
      })),
      /** A rider in the car asked for this one specifically. */
      askedByRider: askedTripIds.has(doc.id),
      detourM: Math.round(fit.fit.detourM),
      pickupOffsetM: Math.round(fit.fit.pickupOffsetM),
      dropToDestM: Math.round(fit.fit.dropToDestM),
      alongM: Math.round(fit.fit.boardM),
    });
  }

  // The rider furthest along the route comes first: that is the next one the car
  // physically reaches.
  matches.sort((a, b) => (a as { alongM: number }).alongM - (b as { alongM: number }).alongM);

  return {
    matches,
    seatsLeft,
    ...radius,
    destRadiusM: settings.destRadiusM,
    mode: resolved.source,
  };
});

/** Build the rider record for an open request that has passed the corridor gates. */
export async function buildCandidate(
  tripId: string,
  d: FirebaseFirestore.DocumentData,
  fit: CorridorFit,
  cfg: CityFareConfig,
): Promise<PoolRider | null> {
  const tripSnap = await db.doc(`trips/${tripId}`).get();
  if (!tripSnap.exists || tripSnap.get('status') !== 'requested') return null;

  const uid = tripSnap.get('passengerId') as string;
  const userSnap = await db.doc(`users/${uid}`).get();
  if (userSnap.get('poolBookingBlocked') === true) return null;

  const pickup = d.pickup as { lat: number; lng: number; address?: string };
  const dropoff = d.dropoff as { lat: number; lng: number; address?: string };
  const rideType = (d.rideType as string) ?? 'mini';

  return {
    uid,
    name: firstNameOf(d.passengerName),
    gender: (d.passengerGender as string) ?? 'unspecified',
    seats: (d.seats as number) ?? 1,
    rideType,
    pickup,
    dropoff,
    boardM: fit.boardM,
    alightM: fit.alightM,
    pickupOffsetM: fit.pickupOffsetM,
    dropoffOffsetM: fit.dropoffOffsetM,
    soloFare: soloFareFor(cfg, rideType, pickup, dropoff),
    fare: 0, // filled in by the split
    billableKm: 0,
    kind: 'enroute',
    originTripId: tripId,
    bookedForOther: d.bookedForOther === true,
    mixedRideOk: userSnap.get('mixedRideOk') === true,
  } as PoolRider & { mixedRideOk: boolean };
}

/**
 * Every passenger needs a known gender. An opposite-gender join also requires
 * opt-in from the joiner and every passenger already seated.
 */
export function genderGate(
  existing: PoolRider[],
  candidate: PoolRider & { mixedRideOk?: boolean },
): { allowed: true } | { allowed: false; reason: string } {
  if (candidate.gender !== 'male' && candidate.gender !== 'female') {
    return { allowed: false, reason: 'Set your gender in your profile before joining a shared ride.' };
  }
  if (existing.length === 0) return { allowed: true }; // an empty car has no composition

  const { male, female, other } = genderCounts(existing);
  const composition = computeGenderAccess(male, female, MAX_POOL_RIDERS, 'any');

  return canJoinPool({
    currentComposition: composition,
    maleSeats: male,
    femaleSeats: female,
    joinerGender: candidate.gender,
    joinerMixedRideOk: candidate.bookedForOther !== true && candidate.mixedRideOk === true,
    aboardMixedRideOk: existing.map(
      (rider) => rider.bookedForOther !== true && rider.mixedRideOk === true,
    ),
    maxSeats: MAX_POOL_RIDERS,
    otherSeats: other,
  });
}

/**
 * The same gender rules, for someone joining a destination pool from "Pools
 * near you" or an invite link (trips/poolShare). Those joins used to skip every
 * rule — only the tally was bumped — so this is the one gate both doors to the
 * same car now go through.
 */
/** One seat's gender and that rider's own mixed-ride answer. */
export type AboardSeat = { gender?: string | null; mixedOk?: boolean; bookedForOther?: boolean };

/**
 * Opposite-gender passengers may share only when every passenger explicitly
 * opted in. Missing consent on an existing seat remains false.
 */
export function sameGenderGate(
  aboard: readonly AboardSeat[],
  joinerGender: string,
  joinerMixedOk = false,
): { allowed: true } | { allowed: false; reason: string } {
  const genders = aboard.map((a) => a.gender);
  const known = joinerGender === 'male' || joinerGender === 'female';
  if (!known) {
    return { allowed: false, reason: 'Set your gender in your profile before joining a shared ride.' };
  }
  if (aboard.length === 0 || genders.every((g) => g === joinerGender)) return { allowed: true };
  if (genders.some((g) => g !== 'male' && g !== 'female')) {
    return {
      allowed: false,
      reason: 'This ride has a passenger whose gender is unknown, so no additional seats can be matched safely.',
    };
  }
  if (
    !joinerMixedOk ||
    aboard.some((rider) => rider.mixedOk !== true || rider.bookedForOther === true)
  ) {
    return {
      allowed: false,
      reason: 'A mixed-gender ride requires every passenger to opt in before joining.',
    };
  }
  return { allowed: true };
}

export function poolJoinGenderGate(
  trip: FirebaseFirestore.DocumentData,
  joinerGender: string,
  joinerMixedRideOk: boolean,
): { allowed: true } | { allowed: false; reason: string } {
  const stored = trip.poolRiders as PoolRider[] | undefined;
  const roster = rosterForTrip(trip);
  const byUid = new Map(roster.map((r) => [r.uid, r] as const));
  const aboard: {
    gender?: string | null;
    seats?: number;
    mixedOk?: boolean;
    bookedForOther?: boolean;
  }[] =
    Array.isArray(stored) && stored.length > 0
      ? stored.map((r) => ({
          ...r,
          mixedOk:
            byUid.get(r.uid)?.bookedForOther !== true &&
            byUid.get(r.uid)?.mixedOk === true,
          bookedForOther: byUid.get(r.uid)?.bookedForOther === true,
        }))
      : roster.map((r) => ({
          gender: r.gender,
          mixedOk: r.bookedForOther !== true && r.mixedOk === true,
          bookedForOther: r.bookedForOther === true,
        }));
  if (aboard.length === 0) {
    return joinerGender === 'male' || joinerGender === 'female'
      ? { allowed: true }
      : { allowed: false, reason: 'Set your gender in your profile before joining a shared ride.' };
  }
  if (typeof trip.sharedPoolId === 'string') return sameGenderGate(aboard, joinerGender, joinerMixedRideOk);
  const { male, female, other } = genderCounts(aboard);
  return canJoinPool({
    currentComposition: computeGenderAccess(male, female, MAX_POOL_RIDERS, 'any'),
    maleSeats: male,
    femaleSeats: female,
    joinerGender,
    joinerMixedRideOk,
    aboardMixedRideOk: aboard.map(
      (rider) => rider.mixedOk === true && rider.bookedForOther !== true,
    ),
    maxSeats: MAX_POOL_RIDERS,
    otherSeats: other,
  });
}

// ── acceptEnRouteRider ───────────────────────────────────────────────────────

const acceptSchema = z.object({
  /** The open pool request the driver is taking. */
  tripId: docId,
  /** Fallback road route. Ignored when the backend has its own Maps key. */
  polyline: z.string().min(4).max(60_000).optional(),
  driverLat: z.number().min(-90).max(90).optional(),
  driverLng: z.number().min(-180).max(180).optional(),
  /** The corridor width the driver chose — the same one their feed was built with. */
  radiusM: z.number().int().min(100).max(10_000).optional(),
});

/**
 * The driver takes a rider from their corridor.
 *
 * Every gate `getEnRouteMatches` applied is applied again here, against freshly
 * read documents, inside the transaction that seats them — the feed the driver
 * tapped may be seconds stale, and a seat, a gender composition or a fare can all
 * have moved in that time.
 *
 * The rider's own request document is absorbed: it becomes `merged`, pointing at
 * the carrier trip, and their `activeTripId` follows. One car, one trip, one
 * settlement — which is what lets completion, cancellation, chat and the rules
 * carry on working exactly as they already do.
 */
export const acceptEnRouteRider = onCall(async (req) => {
  const ctx = requireRole(req, 'driver');
  await rateLimit(ctx.uid, 'acceptEnRouteRider', 20, 60);
  const parsed = acceptSchema.safeParse(req.data);
  if (!parsed.success) invalid('Provide the ride to pick up.');
  const { tripId, polyline, driverLat, driverLng, radiusM } = parsed.data;

  const [driverSnap, walletSnap, commission, cancellation] = await Promise.all([
    db.doc(`drivers/${ctx.uid}`).get(),
    db.doc(`wallets/${ctx.uid}`).get(),
    getCommissionSettings(),
    getCancellationSettings(),
  ]);
  if (driverSnap.get('verificationStatus') !== 'approved') {
    throw new HttpsError('permission-denied', 'Driver is not approved.');
  }
  if (driverSnap.get('online') !== true) {
    throw new HttpsError('failed-precondition', 'Go online before picking up riders.');
  }
  assertCommissionClear(driverSnap, commission, pktDayKey());
  assertOutstandingClear(
    walletSnap,
    cancellation,
    'driver',
    commissionBreakdown(driverSnap, commission, pktDayKey()).creditRemaining,
  );
  // …and drivers who have not photographed the car they are driving: the
  // plate on the passenger's screen has to mean something.
  assertVehicleConfirmed(driverSnap);
  assertFaceCheckedIn(driverSnap);

  const carrierSnap = await activeCarrierTrip(ctx.uid);
  const resolved = await resolveCorridor(ctx.uid, polyline, carrierSnap);
  const cfg = await loadFareConfig(resolved.origin);
  const { corridor, destination } = resolved;
  // Exactly the corridor the driver's feed used, so a rider it showed is not
  // refused on tap for being outside a narrower default.
  const settings = {
    ...resolved.settings,
    corridorRadiusM: effectiveCorridorRadiusM(resolved.settings, radiusM),
  };

  const driverAlongM =
    typeof driverLat === 'number' && typeof driverLng === 'number'
      ? projectToCorridor(corridor, { lat: driverLat, lng: driverLng }).alongM
      : null;

  // In driver-route mode the rider we are taking *becomes* the carrier trip: the
  // document the car's riders and fares live on from here on.
  const carrierRef = carrierSnap ? carrierSnap.ref : db.doc(`trips/${tripId}`);
  const candidateRef = db.doc(`trips/${tripId}`);
  const isFirstRider = !carrierSnap;

  const driverInfo = {
    driverId: ctx.uid,
    displayName: (driverSnap.get('fullName') as string) ?? 'Driver',
    photoURL: (driverSnap.get('photoDocUrl') as string | null) ?? null,
    vehicleLabel: (driverSnap.get('vehicleLabel') as string) ?? 'Vehicle',
    plate: (driverSnap.get('plate') as string) ?? '',
    rating: (driverSnap.get('rating') as number) ?? 5,
  };
  const driverPhone =
    (driverSnap.get('phone') as string | null) ??
    (driverSnap.get('phoneNumber') as string | null) ??
    null;

  const result = await db.runTransaction(async (tx) => {
    // ── Reads first, all of them ──
    const candidateSnap = await tx.get(candidateRef);
    if (!candidateSnap.exists) throw new HttpsError('not-found', 'That ride no longer exists.');
    if (candidateSnap.get('status') !== 'requested') {
      throw new HttpsError('failed-precondition', 'Another driver already took that ride.');
    }
    if (candidateSnap.get('pool') !== true) {
      throw new HttpsError(
        'failed-precondition',
        'Only riders who booked a pool can be picked up along your route.',
      );
    }
    const riderUid = candidateSnap.get('passengerId') as string;
    if (riderUid === ctx.uid) {
      throw new HttpsError('failed-precondition', 'That is your own ride request.');
    }

    const carrierData = isFirstRider ? candidateSnap.data()! : (await tx.get(carrierRef)).data()!;
    if (!isFirstRider && !CARRYING.has(carrierData.status as TripStatus)) {
      throw new HttpsError('failed-precondition', 'Your current trip is no longer active.');
    }

    // Cash only, on both sides. A wallet trip holds exactly the host's fare at
    // bid-acceptance and nothing else, so there is no held money to pay a driver
    // for an extra rider — and re-holding mid-trip against a balance that may
    // have moved is a way to strand a driver unpaid. Pool cash settlement already
    // works for many riders (completeTrip); this rides on it rather than
    // inventing a second, half-tested money path.
    if (((candidateSnap.get('paymentMethod') as string) ?? 'cash') !== 'cash') {
      throw new HttpsError(
        'failed-precondition',
        'Riders paying by wallet cannot be picked up along a route yet — cash only.',
      );
    }
    if (((carrierData.paymentMethod as string) ?? 'cash') !== 'cash') {
      throw new HttpsError(
        'failed-precondition',
        'Your current trip is paid by wallet, so extra riders cannot be added to it.',
      );
    }

    const userSnap = await tx.get(db.doc(`users/${riderUid}`));
    if (userSnap.get('poolBookingBlocked') === true) {
      throw new HttpsError(
        'permission-denied',
        'That rider is blocked from pool rides.',
      );
    }

    // The first rider becomes the driver's live trip, claimed on activeTripId
    // like acceptBid does — without it the driver could take a solo bid on top.
    if (isFirstRider) {
      const busyOn = (await tx.get(db.doc(`drivers/${ctx.uid}`))).get('activeTripId') as
        | string
        | null
        | undefined;
      if (busyOn && busyOn !== tripId) {
        const busySnap = await tx.get(db.doc(`trips/${busyOn}`));
        if (busySnap.exists && CARRYING.has(busySnap.get('status'))) {
          throw new HttpsError('failed-precondition', 'Finish your current ride before picking up another.');
        }
      }
    }

    // ── Re-run every gate against what is true right now ──
    const existing: PoolRider[] = isFirstRider
      ? []
      : ridersOnTrip(carrierData, corridor, cfg);

    const seatsLeft = MAX_POOL_RIDERS - seatsUsed(existing);
    const seats = (candidateSnap.get('seats') as number) ?? 1;
    if (seats > seatsLeft) {
      throw new HttpsError('failed-precondition', 'Not enough seats left in your car.');
    }

    const pickup = candidateSnap.get('pickup') as { lat: number; lng: number; address?: string };
    const dropoff = candidateSnap.get('dropoff') as { lat: number; lng: number; address?: string };

    const fitRes = checkCorridorFit(corridor, destination, pickup, dropoff, settings, driverAlongM);
    if (!fitRes.ok) {
      throw new HttpsError('failed-precondition', CORRIDOR_REJECTION_MESSAGE[fitRes.reason]);
    }
    const fit = fitRes.fit;

    const rideType = (candidateSnap.get('rideType') as string) ?? 'mini';
    const candidate: PoolRider & { mixedRideOk: boolean } = {
      uid: riderUid,
      // First name only: every co-rider can read the trip document.
      name: firstNameOf(
        (userSnap.get('name') as string | undefined) ?? (userSnap.get('displayName') as string | undefined),
      ),
      gender: (candidateSnap.get('passengerGender') as string) ?? 'unspecified',
      seats,
      bookedForOther: candidateSnap.get('bookedForOther') === true,
      rideType,
      pickup,
      dropoff,
      boardM: fit.boardM,
      alightM: fit.alightM,
      pickupOffsetM: fit.pickupOffsetM,
      dropoffOffsetM: fit.dropoffOffsetM,
      soloFare: soloFareFor(cfg, rideType, pickup, dropoff),
      fare: 0,
      billableKm: 0,
      kind: isFirstRider ? 'host' : 'enroute',
      originTripId: isFirstRider ? null : tripId,
      mixedRideOk: userSnap.get('mixedRideOk') === true,
    };

    const gate = genderGate(existing, candidate);
    if (!gate.allowed) throw new HttpsError('permission-denied', gate.reason);

    // ── Money ──
    const category = RIDE_TO_CAT[(carrierData.rideType as string) ?? 'mini'] ?? 'mini';
    // Tiers are cut from the fare the host agreed with the driver, and the
    // pickup has to beat what the driver would actually be paid right now.
    const tierBase = isFirstRider
      ? candidate.soloFare
      : agreedFareOf(carrierData, existing.find((r) => r.kind === 'host')?.soloFare ?? candidate.soloFare);
    const grossBefore = isFirstRider ? 0 : agreedGrossOf(carrierData);

    const nextRiders = [...existing, candidate];
    const priced = priceRiders(nextRiders, cfg, category, tierBase);

    const theirFare = priced.fares[candidate.uid]!;
    const offered = candidateSnap.get('offeredFare') as number;
    if (theirFare > offered) {
      throw new HttpsError(
        'failed-precondition',
        'The shared fare came out above what that rider offered.',
      );
    }
    if (!driverIsNotWorseOff(grossBefore, priced.driverGross)) {
      // Can only happen if a tier cap drags the gross down — refuse rather than
      // quietly pay the driver less for the same drive. INVARIANT 2.
      throw new HttpsError(
        'failed-precondition',
        'Taking that rider would lower your earnings for this trip.',
      );
    }

    // Fold the fares back onto the riders.
    const sealed: PoolRider[] = nextRiders.map((r) => ({
      ...r,
      fare: priced.fares[r.uid]!,
      billableKm: Math.round((priced.billableKm[r.uid] ?? 0) * 100) / 100,
      // Timestamp.now(), NOT serverTimestamp(): this is an array element, and a
      // sentinel inside an array makes Firestore reject the whole write — every
      // en-route pickup used to fail right here.
      joinedAt: r.joinedAt ?? Timestamp.now(),
    }));
    // `mixedRideOk` was only needed for the gate — it is not the trip's business.
    for (const r of sealed) delete (r as { mixedRideOk?: boolean }).mixedRideOk;

    const members = sealed.map((r) => r.uid);
    const male = maleCount(sealed);
    const female = femaleCount(sealed);
    const rosterBefore = rosterForTrip(carrierData).filter((r) => r.uid !== candidate.uid);
    const rosterAfter = isFirstRider
      ? rosterForTrip(carrierData)
      : [
          ...rosterBefore,
          enRouteRosterEntry({
            uid: candidate.uid,
            name: candidate.name,
            gender: candidate.gender,
            bookedForOther: candidate.bookedForOther,
            mixedOk: candidate.mixedRideOk,
            // Free of charge: `userSnap` is already read above for the gate.
            coRiderRating: userSnap.get('coRiderRating') as number | undefined,
            coRiderRatingCount: userSnap.get('coRiderRatingCount') as number | undefined,
            pickup: candidate.pickup,
            dropoff: candidate.dropoff,
          }),
        ];

    const enRoute = {
      active: true,
      source: resolved.source,
      origin: resolved.origin,
      destination: resolved.destination,
      polyline: resolved.polyline,
      // Which road these fares were computed against, and who supplied it. A
      // dispute months from now can be answered from the trip document alone.
      polylineSource: resolved.trusted ? 'server' : 'client',
      routeLengthM: Math.round(corridor.lengthM),
      corridorRadiusM: settings.corridorRadiusM,
      destRadiusM: settings.destRadiusM,
    };

    // ── Writes ──
    tx.set(
      carrierRef,
      {
        ...(isFirstRider
          ? {
              // The rider we just took becomes the trip the car runs on.
              status: 'matched' as TripStatus,
              driverId: ctx.uid,
              driverInfo,
              driverPhone,
              passengerPhone: (userSnap.get('phoneNumber') as string | null) ?? null,
              fare: theirFare,
              matchedAt: FieldValue.serverTimestamp(),
            }
          : // A co-rider can read this doc; the driver has getPoolRiders.
            { passengerPhone: FieldValue.delete() }),
        pool: true,
        poolRiders: sealed,
        poolMembers: members,
        poolFares: priced.fares,
        poolDriverGross: priced.driverGross,
        seats: seatsUsed(sealed),
        maleSeats: male,
        femaleSeats: female,
        genderComposition: computeGenderAccess(male, female, MAX_POOL_RIDERS, 'any'),
        // What people OUTSIDE the car read before joining it ("Pools near you",
        // the invite screen): the roster and the ♂/♀ tally. Both used to stop at
        // the riders who booked, so a picked-up man showed up as a nameless
        // "Rider" and was missing from the count a woman decides on.
        poolRoster: rosterAfter,
        poolGenders: { male, female },
        enRoute,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    // An audit line the passengers' screens read to say who joined and when.
    tx.set(carrierRef.collection('enRouteLog').doc(), {
      uid: candidate.uid,
      name: candidate.name,
      gender: candidate.gender,
      pickupAddress: pickup.address ?? null,
      dropoffAddress: dropoff.address ?? null,
      fare: theirFare,
      detourM: Math.round(fit.detourM),
      addedBy: ctx.uid,
      createdAt: FieldValue.serverTimestamp(),
    });

    if (!isFirstRider) {
      // Absorb the rider's own request into the carrier trip. It stops being a
      // trip in its own right, and its passenger now tracks the carrier.
      tx.set(
        candidateRef,
        {
          status: 'merged' as TripStatus,
          mergedIntoTripId: carrierRef.id,
          driverId: ctx.uid,
          driverInfo,
          fare: theirFare,
          mergedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }
    tx.set(db.doc(`users/${candidate.uid}`), { activeTripId: carrierRef.id }, { merge: true });
    if (isFirstRider) {
      tx.set(db.doc(`drivers/${ctx.uid}`), { activeTripId: carrierRef.id }, { merge: true });
    }

    // Off the open feed either way — it is taken.
    tx.delete(db.doc(`openRequests/${tripId}`));

    return {
      carrierTripId: carrierRef.id,
      riderUid: candidate.uid,
      riderName: candidate.name,
      riderGender: candidate.gender,
      pickupAddress: pickup.address ?? 'their pickup',
      fare: theirFare,
      driverGross: priced.driverGross,
      earnExtra: priced.driverGross - grossBefore,
      seated: existing.map((r) => ({ uid: r.uid, fareBefore: r.fare, fareAfter: priced.fares[r.uid]! })),
    };
  });

  // ── Tell everyone, immediately ──
  // The people already in the car find out who is getting in, and what it did to
  // their fare, before the car gets there. This is the whole safety story.
  await Promise.all([
    sendToUser(
      result.riderUid,
      '🚗 Driver found — shared ride',
      `You're on a sharing ride going your way. Fare: PKR ${result.fare}.`,
      { tripId: result.carrierTripId },
    ),
    ...result.seated.map((s) =>
      sendToUser(
        s.uid,
        `👤 ${result.riderName} is joining your sharing ride`,
        s.fareAfter < s.fareBefore
          ? `Picked up at ${result.pickupAddress}. Your fare drops to PKR ${s.fareAfter}.`
          : `Picked up at ${result.pickupAddress}. Your fare stays at PKR ${s.fareAfter}.`,
        { tripId: result.carrierTripId },
      ),
    ),
  ]).catch((e) => logger.warn('enRoute: notification failed', e));

  logger.info('En-route rider accepted', {
    driver: ctx.uid,
    carrierTripId: result.carrierTripId,
    rider: result.riderUid,
    fare: result.fare,
    driverGross: result.driverGross,
    earnExtra: result.earnExtra,
  });

  return { ok: true, ...result };
});

/**
 * Riders on a trip — who is in the car, for everybody in it.
 *
 * Two kinds of shared ride reach this, and the difference is where the roster
 * lives:
 *
 *   • EN-ROUTE trips carry `poolRiders`: every rider priced against their own
 *     slice of the driver's road. That array is the full picture and is used
 *     as-is.
 *   • DESTINATION pools (booked, then joined by invite or from discovery) carry
 *     `poolRoster` instead — same people, one shared route, one flat tier fare
 *     each. Before this existed the answer here was an empty list, which is why
 *     the driver's drop-off panel collapsed to a single "Complete trip" button
 *     and no passenger was ever told their ride was being shared.
 *
 * What each caller is allowed to see is the same either way. The driver has to
 * collect the right money from the right person and drive to their stop, so
 * they get full names, phone numbers, fares and coordinates. Co-riders get a
 * first name, a gender and the ends of the journey — enough to know who is in
 * the car with them, and nothing more.
 */
export const getPoolRiders = onCall(async (req) => {
  const ctx = requireAuth(req);
  const parsed = z.object({ tripId: docId }).safeParse(req.data);
  if (!parsed.success) invalid('Provide a valid tripId.');

  const snap = await db.doc(`trips/${parsed.data.tripId}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Trip not found.');

  const members = (snap.get('poolMembers') as string[] | undefined) ?? [];
  const isDriver = snap.get('driverId') === ctx.uid;
  if (!members.includes(ctx.uid) && !isDriver) {
    throw new HttpsError('permission-denied', 'You are not on this ride.');
  }

  const trip = snap.data() ?? {};
  const enRouteRiders =
    (snap.get('poolRiders') as (PoolRider & { droppedAt?: unknown })[] | undefined) ?? [];

  interface RiderRow {
    uid: string;
    name: string;
    gender: string;
    pickup?: { lat?: number; lng?: number; address?: string };
    dropoff?: { lat?: number; lng?: number; address?: string };
    kind: string;
    fare: number;
    droppedAt?: unknown;
    boardedAt?: unknown;
  }

  let riders: RiderRow[];
  if (enRouteRiders.length > 0) {
    riders = enRouteRiders;
  } else {
    // Destination pool. Everyone rode the same road, so everyone owes the same
    // tier fare — unless a leg-split already recorded something more specific.
    const roster = rosterForTrip(trip);
    const soloFare = (trip.fare as number | null) ?? (trip.offeredFare as number) ?? 0;
    const perSeat = poolPerSeatFare(soloFare, Math.max(1, roster.length));
    const poolFares = (trip.poolFares as Record<string, number> | undefined) ?? {};
    // A shared pool's riders stand at their own stops, kept off the trip doc.
    const own = typeof trip.sharedPoolId === 'string'
      ? new Map((await snap.ref.collection('stops').get()).docs.map((d) => [d.id, d.data()] as const))
      : new Map<string, FirebaseFirestore.DocumentData>();
    riders = roster.map((r) => ({
      uid: r.uid,
      name: r.firstName,
      gender: r.gender,
      pickup:  own.get(r.uid)?.pickup ?? { ...(trip.pickup  as object ?? {}), address: r.pickupAddress  ?? undefined },
      dropoff: own.get(r.uid)?.dropoff ?? { ...(trip.dropoff as object ?? {}), address: r.dropoffAddress ?? undefined },
      kind: r.kind,
      fare: poolFares[r.uid] ?? perSeat,
      droppedAt: r.droppedAt ?? undefined,
      boardedAt: r.boardedAt ?? undefined,
    }));
  }

  // A started shared car (sharedPools startSharedCar): who said they are coming.
  const confirm = trip.poolStartedAt ? ((trip.poolConfirm as Record<string, string> | undefined) ?? {}) : null;

  // The order the car collects and drops everyone — shortest path from where
  // the driver is, each rider in before they are out (trips/poolPricing).
  // Riders already out are done; once a shared car has started, the driver
  // gets a rider's stops when they confirm (or once they are aboard). One the
  // driver let in after Start was never asked — joining was their yes.
  const located = riders.filter(
    (r) => !r.droppedAt
      && (!confirm || confirm[r.uid] !== 'pending' || !!r.boardedAt)
      && typeof r.pickup?.lat === 'number' && typeof r.pickup?.lng === 'number'
      && typeof r.dropoff?.lat === 'number' && typeof r.dropoff?.lng === 'number',
  ) as (RiderRow & { pickup: LatLng; dropoff: LatLng })[];
  const driverAt = confirm && typeof trip.driverId === 'string'
    ? ((await db.doc(`drivers/${trip.driverId}`).get()).get('lastLocation') as LatLng | undefined) ?? null
    : null;
  const stops = orderStops(located, driverAt);

  // The driver's list is the one they work from at the kerb, so it carries the
  // full name and a number to ring when somebody is not where they said.
  const contacts = new Map<string, { name: string; phone: string | null }>();
  if (isDriver && riders.length > 0) {
    const snaps = await db.getAll(...riders.map((r) => db.doc(`users/${r.uid}`)));
    for (const u of snaps) {
      contacts.set(u.id, {
        name: (u.get('name') as string | undefined)
          ?? (u.get('displayName') as string | undefined)
          ?? '',
        phone: (u.get('phoneNumber') as string | null | undefined) ?? null,
      });
    }
  }

  return {
    riders: riders.map((r) => {
      const contact = contacts.get(r.uid);
      return {
        uid: r.uid,
        name: isDriver ? (contact?.name || r.name) : (r.name.split(' ')[0] ?? r.name),
        gender: r.gender,
        pickupAddress: r.pickup?.address ?? null,
        dropoffAddress: r.dropoff?.address ?? null,
        dropoffLat: isDriver ? (r.dropoff?.lat ?? null) : null,
        dropoffLng: isDriver ? (r.dropoff?.lng ?? null) : null,
        /** Where to collect them — an en-route rider stands somewhere along the road. Driver only. */
        pickupLat: isDriver ? (r.pickup?.lat ?? null) : null,
        pickupLng: isDriver ? (r.pickup?.lng ?? null) : null,
        /** Their own ride has started (see isBoarded). */
        boarded: isBoarded(r, riders, trip.status),
        /** So the driver can ring the passenger they cannot find. Driver only. */
        phone: isDriver ? (contact?.phone ?? null) : null,
        kind: r.kind,
        /**
         * Their own fare is theirs alone — except to the driver, who cannot ask
         * the right person for the right amount without knowing it.
         */
        fare: isDriver || r.uid === ctx.uid ? r.fare : null,
        /** Already let out. The driver's remaining-stops list is built from this. */
        droppedOff: !!r.droppedAt,
        /** A started shared car: 'pending' until they confirm they are coming. */
        confirm: confirm ? (confirm[r.uid] ?? null) : null,
      };
    }),
    yourFare: riders.find((r) => r.uid === ctx.uid)?.fare ?? null,
    driverGross: isDriver ? (snap.get('poolDriverGross') ?? null) : null,
    /** Every pickup and drop-off still to come, in the order to make them. */
    stops,
  };
});
