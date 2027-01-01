import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Text, TextInput } from '../../src/ui/Text';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { FirebaseError } from 'firebase/app';
import { doc, getDoc } from 'firebase/firestore';

import { db } from '../../src/firebase';
import {
  api,
  type BookedFor,
  type CommuteDay,
  type SharedFareQuote,
  type SuggestedRide,
} from '../../src/api/client';
import { colors } from '../../src/config';
import { themed } from '../../src/theme';
import { AdBanner } from '../../src/ads';
import { useAuth } from '../../src/auth/AuthContext';
import { useFeatureFlags } from '../../src/hooks/driver';
import { useCurrentLocation } from '../../src/hooks/location';
import { useActiveTrip } from '../../src/hooks/useActiveTrip';
import { useForegroundInterval } from '../../src/hooks/useForegroundInterval';
import { POOL_AUDIENCE_CHIP, poolAudience, poolGenderSummary } from '../../src/lib/genderAccess';
import { useGenderPref } from '../../src/hooks/genderPref';
import { usePassengerTrips, useRecentDestinations, type RecentDestination } from '../../src/hooks/passenger';
import {
  usePlacesAutocomplete,
  fetchPlaceDetail,
  geocodeAddress,
  type PlacePrediction,
} from '../../src/hooks/places';
import { DraggableSheet } from '../../src/ui/DraggableSheet';
import { LiveMap } from '../../src/ui/LiveMap';
import { ClockIcon } from '../../src/ui/ServiceIcons';
import {
  AcIcon,
  BoltIcon,
  CalendarIcon,
  CashIcon,
  DestinationPinIcon,
  GlobeIcon,
  LinkIcon,
  LockIcon,
  MiniIcon,
  MotoIcon,
  PickupDotIcon,
  PoolIcon,
  PremiumIcon,
  SoloIcon,
  WalletIcon,
  type RideIconProps,
} from '../../src/ui/RideIcons';
import {
  BASE_FARES,
  BOOKABLE_PAYMENT_METHODS,
  MAX_SEATS,
  PAYMENT_METHOD_LABELS,
  RIDE_TYPE_LABELS,
  fareBounds,
  settlementChannel,
  type Gender,
  type PaymentMethod,
  type PoolVisibility,
  type RideType,
} from '../../src/domain/types';
import {
  CityFareConfig, VehicleCategory,
  calculateFare, round5,
} from '../../src/lib/fareEngine';
import {
  CityMarketRates, Competitor, MarketComparison, MarketComparisonSettings,
  DEFAULT_MARKET_SETTINGS, compareToMarket, describeMarketGap, restateAgainstOffer,
} from '../../src/lib/marketRates';
import { MarketCompare } from '../../src/ui/MarketCompare';
import { useTrafficAlerts } from '../../src/hooks/trafficAlerts';
import { useRouteInfo } from '../../src/hooks/directions';
import { BookingForPicker } from '../../src/ui/BookingForPicker';
import { CnicWarningBanner, useNeedsCnic } from '../../src/ui/CnicGate';
import { ShareGenderSheet, useNeedsShareGender } from '../../src/ui/ShareGenderSelector';
import { PriceNotice } from '../../src/ui/PriceNotice';
import { TrafficStrip } from '../../src/ui/TrafficStrip';
import { EdgeFade } from '../../src/ui/components';
import { MicIcon } from '../../src/ui/ServiceIcons';
import { isRecognitionAvailable } from '../../src/voice/speech';

/** A booking dictated on the voice screen, ready to seed this screen's state. */
interface VoicePrefill {
  readonly dropoff: string;
  /** Present only when the destination came from a past trip, which stores them. */
  readonly coords: { lat: number; lng: number } | null;
  readonly rideType: RideType | null;
  readonly pool: boolean;
  readonly seats: number;
}

/**
 * Read a destination handed to this screen, or null for a normal typed booking.
 *
 * Two senders, one shape. The voice screen fills the `voice*` params; a saved
 * route's reminder notification fills the plain ones (`dropoff`,
 * `dropoffLat`, `dropoffLng` — see src/lib/notificationRoute.ts), because a
 * route reminder is not a spoken booking and should not have to pretend to be
 * one to get its destination across.
 *
 * Everything is validated rather than trusted: the params survive a round trip
 * through the URL, so a ride type is checked against the real list and the seat
 * count is clamped to what a vehicle actually holds.
 */
function readVoicePrefill(params: Record<string, string | string[] | undefined>): VoicePrefill | null {
  const text = (v: string | string[] | undefined) => (typeof v === 'string' ? v.trim() : '');
  const dropoff = text(params.voiceDropoff) || text(params.dropoff);
  if (!dropoff) return null;

  const lat = Number(params.voiceDropoffLat ?? params.dropoffLat);
  const lng = Number(params.voiceDropoffLng ?? params.dropoffLng);
  const coords =
    Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;

  const spokenRide = params.voiceRideType;
  const rideType =
    typeof spokenRide === 'string' && spokenRide in BASE_FARES
      ? (spokenRide as RideType)
      : null;

  const spokenSeats = Number(params.voiceSeats);
  const seats = Number.isFinite(spokenSeats)
    ? Math.min(Math.max(Math.round(spokenSeats), 1), MAX_SEATS)
    : 1;

  return { dropoff, coords, rideType, pool: params.voicePool === '1', seats };
}

// Map app RideType keys to fareEngine VehicleCategory keys
const RIDE_TO_CAT: Record<RideType, VehicleCategory> = {
  mini:    'mini',
  bike:    'moto',
  auto:    'rickshaw',
  ac:      'ac_car',
  comfort: 'luxury',
  xl:      'luxury',
};

// How far out to look for pools to join. The rider picks; we remember it, so
// someone who always searches 15 km never has to say so twice. Capped at the
// 25 km the backend accepts.
const POOL_RADIUS_OPTIONS = [2, 5, 10, 15, 25] as const;
const POOL_RADIUS_KEY = 'velocity.poolRadiusKm';
const DEFAULT_POOL_RADIUS_KM = 5;

// The ride sheet opens comfortably tall — it carries the whole booking now —
// but the map behind it stays worth looking at, so the first snap still shows
// the route. The Book bar is pinned outside the sheet at every height.
const RIDE_SNAP_POINTS = [0.44, 0.70, 0.94];

// The booking sheet's own surface. Named because the horizontal rows inside it
// fade into this exact colour at their edges, and a fade to the wrong colour is
// more obviously wrong than no fade at all. The opaque twin is what the fade
// uses: the sheet is 97% opaque over the map, and a gradient that ends
// translucent dissolves the chips into the road instead of into the sheet.
const RIDE_SHEET_BG = 'rgba(11,13,12,0.97)';
const RIDE_SHEET_SOLID = '#0b0d0c';

// Stand-in shown the moment coordinates land, before the reverse-geocoded
// street address does. The backend receives real coordinates either way, so this
// is only ever a label.
const CURRENT_LOCATION_LABEL = 'Current location';

// Every fare document on this screen is keyed by city. One city is live, so it
// is a constant rather than a lookup; when the second one opens this becomes a
// function of the pickup coordinates and nothing else here changes.
const CITY_ID = 'islamabad_rawalpindi';

// The fallback for a city or vehicle class we have no verified competitor rates
// for. It is a flat step under our own recommended fare — a position rather than
// a comparison, which is why nothing is shown to the rider about it. Where real
// rate cards exist, `marketFor` below overrides this with the actual undercut.
// display = recommendedFare × ANCHOR_FACTOR, clamped to the allowed bid range.
const ANCHOR_FACTOR = 0.8;

function anchorFare(est: { recommendedFare: number; minAcceptableBid: number; suggestedMaxBid: number }): number {
  const target = est.recommendedFare * ANCHOR_FACTOR;
  return round5(Math.min(est.suggestedMaxBid, Math.max(est.minAcceptableBid, target)));
}

/** "7:12" — how long a pool still gathering riders has left to take them. */
function poolCountdown(endsAt: number, now: number): string {
  const secs = Math.ceil(Math.max(0, endsAt - now) / 1000);
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.asin(Math.sqrt(h));
}

function uuidv4() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// Pool fare breakdown — percentage of solo fare per seat based on total riders
// 2 riders total (you + 1 joins): each pays 55%
// 3 riders total (you + 2 join):  each pays 45%
// 4 riders total (you + 3 join):  each pays 35%
// Mirrors POOL_SEAT_PCT in backend/functions/src/domain/fares.ts.
const POOL_TIERS = [
  { extra: 1, pct: 0.55, label: '+1 joins' },
  { extra: 2, pct: 0.45, label: '+2 join'  },
  { extra: 3, pct: 0.35, label: '+3 join'  },
];
function poolFareFor(soloFare: number, extra: number): number {
  const tier = POOL_TIERS.find(t => t.extra === extra);
  // In whole percents, as the backend does: 400 × 0.55 is 220.00000000000003, which ceil makes 221.
  return Math.ceil((soloFare * Math.round((tier?.pct ?? 1) * 100)) / 100);
}

// Vehicle catalogue for the carousel — brand SVG marks, not emoji, so every
// Android skin renders the same thing.
const RIDE_OPTIONS: {
  key: RideType;
  label: string;
  desc: string;
  seats: number;
  Icon: (props: RideIconProps) => ReactElement;
}[] = [
  { key: 'mini',    label: 'Mini',     desc: 'Everyday, no AC',   seats: 4, Icon: MiniIcon },
  { key: 'bike',    label: 'Moto',     desc: 'Motorbike · Fast',  seats: 1, Icon: MotoIcon },
  { key: 'ac',      label: 'Ride A/C', desc: 'Cool cars, AC on',  seats: 4, Icon: AcIcon },
  { key: 'comfort', label: 'Premium',  desc: 'Top sedans, AC',    seats: 4, Icon: PremiumIcon },
];

export default function Booking() {
  const router = useRouter();
  /** Prefill handed over by the voice screen; empty for a typed booking. */
  const params = useLocalSearchParams<{
    voiceDropoff?: string;
    voiceDropoffLat?: string;
    voiceDropoffLng?: string;
    voiceRideType?: string;
    voicePool?: string;
    voiceSeats?: string;
    /** 'solo' when home's Ride Solo tile opened this screen — see below. */
    mode?: string;
    /** 'bike' from home's Bike screen: Moto picked, solo. */
    rideType?: string;
    /** A saved route's reminder, carrying where that route goes. */
    dropoff?: string;
    dropoffLat?: string;
    dropoffLng?: string;
  }>();
  const { user, role } = useAuth();
  // Woken while the rider is choosing, so Book does not wait on a cold start.
  useForegroundInterval(() => { api.warmRide('createTrip').catch(() => {}); }, 5 * 60_000);
  // The ride sheet is absolutely pinned to the screen bottom; edge-to-edge
  // Android draws it behind the system navigation bar unless padded.
  const insets = useSafeAreaInsets();
  const { coords, address: currentAddress, status: locStatus, request: requestLocation } =
    useCurrentLocation();
  const recents = useRecentDestinations(user?.uid);
  // The backend refuses a second active trip, so without this the rider would
  // pick a destination, tune a fare, press Book and only THEN be told they
  // already have a ride running. Offer the ride instead of the dead end.
  const { active: activeTrip } = useActiveTrip(user?.uid);

  // Full ride history — every past trip that reached a real destination, with
  // date/fare so the rider can spot the exact trip and rebook it. Tucked behind
  // a small button next to "Recent destinations" so it never crowds the list.
  const { trips } = usePassengerTrips(user?.uid);
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyRows = useMemo(() => {
    return trips
      .map((t) => {
        const address = t.dropoff?.address?.trim();
        if (!address) return null;
        const seconds = (t as { createdAt?: { seconds?: number } }).createdAt?.seconds;
        const date = seconds
          ? new Date(seconds * 1000).toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: 'numeric' })
          : '';
        return {
          id: t.id,
          address,
          lat: t.dropoff?.lat,
          lng: t.dropoff?.lng,
          date,
          fare: t.fare ?? t.offeredFare ?? null,
          pool: !!t.pool,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .slice(0, 30);
  }, [trips]);

  /**
   * A booking spoken on the voice screen (app/passenger/voice.tsx), read once.
   *
   * Voice fills the slots and stops; it never books. Everything that touches
   * money — the real fare from the fare engine, the map, the final confirm —
   * happens here, on exactly the screen a typed booking would have reached.
   * One pricing path, not two, and a mis-heard destination surfaces as
   * something the rider can see and change rather than a wrong charge.
   */
  const voicePrefill = useMemo(() => readVoicePrefill(params), []);
  // Whether this handset can listen at all — read once, it cannot change.
  const [voiceAvailable] = useState(() => isRecognitionAvailable());

  // Two steps, and only two: say where you're going, then book. Pool-or-Solo
  // used to be a screen of its own between them; it is a pair of cards on the
  // ride sheet now, because it was never a question worth a whole screen.
  const [stage, setStage] = useState<'route' | 'ride'>(voicePrefill ? 'ride' : 'route');
  // Extras — payment, pool visibility, scheduling — are folded away by
  // default. Cash and a public pool cover almost every booking, so
  // the rider who wants none of it never has to look at any of it.
  const [moreOpen, setMoreOpen] = useState(false);
  // The pool search radius only unfolds when the rider asks for it.
  const [radiusOpen, setRadiusOpen] = useState(false);
  // Measured height of the pinned Book bar, so the sheet's scroll can clear it.
  const [ctaHeight, setCtaHeight] = useState(96);
  const [pickup, setPickup] = useState('');
  const [dropoff, setDropoff] = useState(voicePrefill?.dropoff ?? '');
  // Resolved coords for the selected dropoff place — this is what puts the
  // destination pin + route line on the map, so every selection path below
  // (autocomplete, recents, free-typed) must eventually fill it.
  // Seeded from the voice screen when the destination came from the rider's own
  // past trips — those records already carry coordinates, so that path costs no
  // geocoding at all.
  const [dropoffCoords, setDropoffCoords] = useState<{ lat: number; lng: number } | null>(
    voicePrefill?.coords ?? null,
  );
  // A destination pick invalidates any still-running coordinate lookup from a
  // previous pick, so a slow response can't clobber the newer selection.
  const destSeq = useRef(0);
  // Places API (New) requires session tokens to be UUID v4
  const sessionTokenRef = useRef(uuidv4());

  function newSession() { sessionTokenRef.current = uuidv4(); }

  // Whether the rider has taken the pickup field over. Until they do, the field
  // belongs to their device location — nobody opening "Where to?" should have to
  // type where they are already standing.
  const [pickupEdited, setPickupEdited] = useState(false);

  /**
   * Fill the pickup from the device as soon as there is ANYTHING to show, and
   * refine it as better data lands: coordinates arrive from the GPS watch in a
   * second or two, while the reverse-geocoded street address can take several
   * more (or never resolve at all indoors). Waiting for the address — which is
   * what this used to do — left the rider staring at an empty "Search pickup
   * location…" box for the whole of that gap.
   */
  useEffect(() => {
    if (pickupEdited) return;
    if (currentAddress) setPickup(currentAddress);
    else if (coords) setPickup(CURRENT_LOCATION_LABEL);
  }, [currentAddress, coords?.lat, coords?.lng, pickupEdited]);

  /** Hand the field back to the device location after the rider has edited it. */
  function useMyLocationForPickup() {
    setPickupEdited(false);
    if (currentAddress) setPickup(currentAddress);
    else if (coords) setPickup(CURRENT_LOCATION_LABEL);
    else requestLocation();
  }

  /**
   * The rate card to price this rider against — fuel-adjusted, from the server.
   *
   * This used to be `getDoc(doc(db, 'fareConfig', CITY_ID))`. Two bugs in one
   * line, both of which made the rider's screen disagree with the money:
   *
   *  · The STORED card is never fuel-adjusted. `pricing/fuel.ts` derives the
   *    adjustment on read and deliberately leaves the document as the admin
   *    authored it, so reading it directly priced the rider off a table the
   *    pricing engine had already moved. Fuel reached what the server charged
   *    and validated, and never reached what the rider was shown.
   *  · CITY_ID was hardcoded to Islamabad/Rawalpindi while every server path
   *    resolves the city from the pickup coordinates. A Karachi rider saw
   *    Islamabad's rates on a trip priced from Karachi's.
   *
   * `peak` comes back in the same call and is fed into `calculateFare` below as
   * `surgeMultiplier`, because pricing the app at 1.0 while the server
   * validates at the zone's real factor is the same disagreement wearing a
   * different hat.
   */
  const [fareConfig, setFareConfig] = useState<CityFareConfig | null>(null);
  /**
   * The city the SERVER resolved from the pickup, not the one this screen
   * assumed. `CITY_ID` remains the value everything starts at and falls back to
   * — a rider with location off is priced exactly as they were before — but
   * once the pickup is known, this is the city whose rate card and whose
   * competitor rates apply. Karachi has its own of both.
   */
  const [cityId, setCityId] = useState<string>(CITY_ID);
  const [priceCtx, setPriceCtx] = useState<{
    peak: { multiplier: number; label: string | null; maxMultiplier: number };
    fuel: { note: string | null };
  } | null>(null);

  // What the other apps charge here, and the rule for staying under them.
  // Read straight from Firestore rather than through a callable: the rider
  // changes vehicle class several times on this screen and each change would
  // otherwise be a network round trip. The backend recomputes the same
  // comparison when the trip is actually created — that copy is the one that
  // decides money.
  const [marketRates, setMarketRates] = useState<CityMarketRates | null>(null);
  const [marketSettings, setMarketSettings] = useState<MarketComparisonSettings>(DEFAULT_MARKET_SETTINGS);
  useEffect(() => {
    // Keyed on the resolved city: the comparison sets the displayed fare in the
    // "rates available" regime, so holding Islamabad's competitor card against
    // a Karachi trip would undercut the wrong numbers.
    getDoc(doc(db, 'marketRates', cityId)).then((snap) => {
      if (snap.exists()) setMarketRates(snap.data() as CityMarketRates);
      else setMarketRates(null);
    }).catch(() => {});
    getDoc(doc(db, 'config', 'marketComparison')).then((snap) => {
      if (snap.exists()) {
        setMarketSettings({ ...DEFAULT_MARKET_SETTINGS, ...(snap.data() as Partial<MarketComparisonSettings>) });
      }
    }).catch(() => {});
  }, [cityId]);

  // Details state — one explicit booking mode; Solo and Pool can never be
  // "selected" at the same time, and one CTA reflects the active mode.
  // Sharing is the default. It is the cheaper ride and the one the business
  // runs on, it costs the rider nothing to start (a share that nobody joins is
  // simply a solo ride at the solo price), and anyone who wants the car to
  // themselves is one tap away. A voice booking that explicitly said "alone"
  // still gets Solo.
  const [mode, setMode] = useState<'solo' | 'pool'>(
    // Home's "Ride Solo" tile is an answer to this question, not a shortcut to
    // the screen that asks it: arriving with mode=solo means the rider has
    // already said they want the car to themselves, and re-defaulting them into
    // sharing would be overruling the tap they just made.
    params.mode === 'solo' || params.rideType === 'bike' || (voicePrefill && !voicePrefill.pool) ? 'solo' : 'pool',
  );
  const [rideType, setRideType] = useState<RideType>(
    voicePrefill?.rideType ?? (params.rideType === 'bike' ? 'bike' : 'mini'),
  );

  useEffect(() => {
    let alive = true;
    api.getFareContext({
      // Before the first fix the pickup was not sent at all. Without coords the
      // server falls back to the default city, which is what this screen always
      // assumed — so a rider with location off is no worse off than before.
      ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
      category: RIDE_TO_CAT[rideType],
    }).then((res) => {
      if (!alive) return;
      setFareConfig(res.config);
      setCityId(res.cityId);
      setPriceCtx({ peak: res.peak, fuel: res.fuel });
    }).catch(() => {
      // Leave the card null and let the screen's built-in BASE_FARES stand, as
      // it already does before this resolves. A fare estimate that cannot be
      // fetched must not block the rider from booking — the server prices the
      // trip authoritatively at creation either way.
    });
    return () => { alive = false; };
  }, [coords?.lat, coords?.lng, rideType]);
  const [fare, setFare] = useState<number>(BASE_FARES.mini);
  const [fareText, setFareText] = useState<string>(String(BASE_FARES.mini));
  /**
   * The one fare a shared ride costs, straight from the server.
   *
   * A shared ride has no stepper and no bidding. The host used to name the
   * fare, and that is the single thing that broke pools most often: haggle it
   * somewhere no driver will go and everyone who had already taken a seat loses
   * the car. So the number is the server's, the rider is shown it rather than
   * asked for it, and `createTrip` recomputes the same figure when the ride is
   * actually booked — the client cannot move it even by lying.
   */
  const [sharedQuote, setSharedQuote] = useState<SharedFareQuote | null>(null);
  const [sharedQuoteLoading, setSharedQuoteLoading] = useState(false);
  /**
   * Who is travelling. Asked ONLY on a shared ride, because it is the only
   * place the answer changes anything: a woman booking for her brother needs to
   * be shown men's rides, not hers. A solo rider is never asked — the question
   * has no bearing on a car nobody else is getting into, and putting it in
   * everybody's path is how a booking flow loses people.
   */
  const [bookedFor, setBookedFor] = useState<BookedFor>('self');
  /**
   * Whether this rider still owes us the "who will you share with?" answer, and
   * the sheet that collects it. Sharing is this screen's DEFAULT mode, so the
   * gate also has to fire for a rider who never touches the selector at all —
   * see the effect below.
   */
  const needsShareGender = useNeedsShareGender();

  /**
   * No ride without an identity card (owner, 2026-12-31). The server refuses it
   * too — see assertRiderCanBook — so this is here to spend nobody's time: a
   * rider is sent to upload the card instead of naming a destination, a fare and
   * a payment method first and being turned away at the end.
   *
   * Returns true when it took over. The red bar above the inputs has already
   * said why, so this navigates rather than opening another dialogue on top.
   */
  const needsCnic = useNeedsCnic();
  function divertToCnic(): boolean {
    if (!needsCnic) return false;
    router.push('/passenger/verify-cnic');
    return true;
  }

  const [genderGateOpen, setGenderGateOpen] = useState(false);
  // Voice booking can arrive with a passenger count already spoken ("do banday
  // hain"). The typed flow has no seat picker and never calls the setter.
  const [seats, setSeats] = useState(voicePrefill?.seats ?? 1);
  /**
   * The rider's gender, from their profile — this used to be a `useState`
   * pinned to 'unspecified', which meant every pool booked here was created
   * with an empty gender tally. createTrip now reads the profile itself and
   * ignores what we send, so this is for the scheduled-ride path and the
   * driver feed; it is still read from the one source of truth rather than
   * guessed, so the two can never disagree.
   */
  const { gender: profileGender } = useGenderPref();
  const gender: Gender =
    profileGender === 'male' || profileGender === 'female' ? profileGender : 'unspecified';
  const [autoAccept, setAutoAccept] = useState(false);
  /**
   * Everything the rider is willing to pay with. A list, not a choice: a rider
   * who will take cash OR JazzCash is a rider more drivers will pick up, and
   * the driver picks from what was offered when the ride ends.
   *
   * Cash starts selected because it is how almost every ride here is paid and
   * nobody should have to tap to get the default. Emptying the list is allowed
   * while the rider is deciding; the Book button is what refuses to proceed.
   */
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>(['cash']);

  function togglePaymentMethod(m: PaymentMethod) {
    setPaymentMethods((prev) =>
      prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m],
    );
  }
  // Pool rides: public → nearby riders can discover and join; private → only
  // people with the share link can join.
  const [poolVisibility, setPoolVisibility] = useState<PoolVisibility>('public');
  const [nearbyPools, setNearbyPools] = useState<SuggestedRide[]>([]);
  const [poolsLoading, setPoolsLoading] = useState(false);
  /** Ticks the "gathering riders" countdowns on the rows below. */
  const [poolNow, setPoolNow] = useState(() => Date.now());
  const [poolRadiusKm, setPoolRadiusKm] = useState<number>(DEFAULT_POOL_RADIUS_KM);
  const [joinCode, setJoinCode] = useState('');
  // Wallet ride payments depend on wallet top-ups, which are "Coming Soon" for
  // launch — until then rides are cash-only.
  const { walletTopupEnabled } = useFeatureFlags();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Scheduled (frequent) rides — auto-booked by the backend at the set time.
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [schedDays, setSchedDays] = useState<CommuteDay[]>(['mon', 'tue', 'wed', 'thu', 'fri']);
  const [schedHour, setSchedHour] = useState(8);
  const [schedMin, setSchedMin] = useState(30);
  const [schedSaving, setSchedSaving] = useState(false);

  const bounds = fareBounds(rideType);

  /**
   * Road alerts for this trip.
   *
   * `useRouteInfo` is the SAME memoised route the map above is already drawing
   * — the hook hands back a cached hit rather than buying a second Routes call
   * for a road we have paid for once. Passing its encoded polyline is what
   * turns "something is shut in this city" into "something is shut 4 km into
   * your journey", which is the only version a driver or a rider can act on.
   */
  const bookingRoute = useRouteInfo(coords, dropoffCoords);
  const traffic = useTrafficAlerts(coords, bookingRoute?.encoded);

  // Compute engine estimate whenever route + config are available
  const distKm = coords && dropoffCoords ? haversineKm(coords, dropoffCoords) : null;
  // `surgeMultiplier` is the zone's live peak factor from the server. Omitting
  // it priced this screen at 1.0 while `offeredFareBounds` validated the offer
  // against the real factor — so the rider could be shown a fare the server
  // would then refuse as below the floor. Pool fares do NOT come through here:
  // `getSharedRideFare` prices those server-side and already carries the
  // factor, so passing it again would apply it twice.
  const engineEst = fareConfig && distKm
    ? calculateFare(fareConfig, {
        category: RIDE_TO_CAT[rideType],
        distanceKm: distKm,
        durationMin: Math.round(distKm * 3.5),
        surgeMultiplier: priceCtx?.peak.multiplier,
      })
    : null;

  // Auto-fill the offer from the admin-configured fare engine — but never
  // override a fare the passenger has typed or bumped for this route.
  const userEditedFare = useRef(false);
  useEffect(() => {
    userEditedFare.current = false;
  }, [dropoffCoords, rideType]);

  /**
   * The comparison for the currently selected vehicle class, and the fare that
   * falls out of it.
   *
   * Two regimes, and the difference matters. With verified competitor cards for
   * this city and class we price against them — `compareToMarket` puts us
   * `undercutPct` below the cheaper of the two, never through the driver floor.
   * With no cards the ANCHOR_FACTOR fallback above stands, exactly as it did
   * before any of this existed: a flat step under our own recommended fare.
   * The second regime is a position, not a comparison, which is why it shows
   * the rider no competitor numbers.
   */
  const marketFor = (
    rt: RideType,
  ): { fare: number; comparison: MarketComparison | null; emptyReason: string | null } => {
    const est = fareConfig && distKm
      ? calculateFare(fareConfig, {
          category: RIDE_TO_CAT[rt],
          distanceKm: distKm,
          durationMin: Math.round(distKm * 3.5),
          surgeMultiplier: priceCtx?.peak.multiplier,
        })
      : null;
    if (!est || !distKm) {
      return { fare: BASE_FARES[rt], comparison: null, emptyReason: 'No route yet.' };
    }

    const comparison = compareToMarket({
      cityRates: marketRates,
      settings: marketSettings,
      category: RIDE_TO_CAT[rt],
      distanceKm: distKm,
      durationMin: Math.round(distKm * 3.5),
      velocityFare: est.recommendedFare,
      floorFare: est.minAcceptableBid,
    });

    return {
      fare: comparison.available ? comparison.velocityFare : anchorFare(est),
      comparison: comparison.available ? comparison : null,
      emptyReason: comparison.available ? null : describeMarketGap(comparison, marketSettings),
    };
  };

  /**
   * Keep the shared-ride fare in step with the route and the vehicle.
   *
   * Only fetched in sharing mode: a solo rider never sees this number, and a
   * call per keystroke on a screen they are not looking at is waste. Failure is
   * silent and leaves the quote null, which the card below renders as "working
   * it out" rather than as an error — the fare is re-derived server-side at
   * booking time regardless, so a missing quote never books a wrong price.
   */
  useEffect(() => {
    if (stage === 'route' || mode !== 'pool' || !coords || !dropoffCoords) {
      setSharedQuote(null);
      return;
    }
    let alive = true;
    setSharedQuoteLoading(true);
    api.getSharedRideFare({
      rideType,
      pickup: { lat: coords.lat, lng: coords.lng },
      dropoff: { lat: dropoffCoords.lat, lng: dropoffCoords.lng },
    })
      .then((q) => { if (alive) setSharedQuote(q); })
      .catch(() => { if (alive) setSharedQuote(null); })
      .finally(() => { if (alive) setSharedQuoteLoading(false); });
    return () => { alive = false; };
  }, [stage, mode, rideType, coords?.lat, coords?.lng, dropoffCoords?.lat, dropoffCoords?.lng]);

  const marketNow = marketFor(rideType);

  /**
   * The comparison as the rider's own offer makes it true.
   *
   * `marketNow.comparison` is priced off our recommendation. The fare below is
   * theirs to move, and once they move it the card has to move with it —
   * otherwise the strip over the map goes on claiming a discount against a
   * number the rider has already replaced. Display only: the prefill and the
   * vehicle-card prices still come from `marketFor`.
   */
  const marketDisplay = marketNow.comparison
    ? restateAgainstOffer(marketNow.comparison, fare)
    : null;

  /**
   * Whether the payment-method row has anything behind its edges.
   *
   * Two rules this code has to obey, and I broke both on the first pass.
   *
   * A scroll event is recycled the instant its handler returns, so every
   * measurement is read out of `nativeEvent` SYNCHRONOUSLY and only the plain
   * number goes anywhere else. Reading `e.nativeEvent.layout.width` from inside
   * a setState updater — which runs after the handler has gone — is how this
   * screen came up as "Cannot read property 'layout' of null".
   *
   * And state here is the two booleans, not the pixels. `onScroll` fires about
   * sixty times a second and this component is the entire booking screen;
   * storing the offset re-rendered all of it on every frame of a flick. The
   * measurements live in a ref, and state changes only when a fade actually
   * has to appear or go.
   */
  const [payFade, setPayFade] = useState({ left: false, right: false });
  const payMetrics = useRef({ x: 0, view: 0, content: 0 });
  const syncPayFade = () => {
    const { x, view, content } = payMetrics.current;
    const left = x > 4;
    const right = content - view - x > 4;
    setPayFade((f) => (f.left === left && f.right === right ? f : { left, right }));
  };


  const prefillAnchor = engineEst
    ? marketNow.fare
    : fareConfig
      ? fareConfig.categories[RIDE_TO_CAT[rideType]]?.minFare ?? null
      : null;
  useEffect(() => {
    if (prefillAnchor == null || userEditedFare.current) return;
    setFare(prefillAnchor);
    setFareText(String(prefillAnchor));
  }, [prefillAnchor]);

  /**
   * Price shown on a vehicle card. Same path as the selected class takes, so
   * the carousel and the offer below it can never disagree.
   */
  function priceFor(rt: RideType): number {
    return marketFor(rt).fare;
  }

  /**
   * Sharing is this screen's default mode, so most riders reach a shared-seat
   * price without ever touching the Solo/Sharing selector that `pickMode`
   * guards. This is that path's gate: the first time the ride sheet is shown
   * with sharing active and the question unanswered, ask it.
   *
   * Once per visit — the ref is what stops a rider who dismissed the sheet
   * from being handed it again on the next render.
   */
  const genderGateShown = useRef(false);
  useEffect(() => {
    if (stage !== 'ride' || mode !== 'pool') return;
    if (!needsShareGender || genderGateShown.current) return;
    genderGateShown.current = true;
    setGenderGateOpen(true);
  }, [stage, mode, needsShareGender]);

  function selectRide(rt: RideType) {
    setRideType(rt);
    if (rt === 'bike' && mode === 'pool') {
      setMode('solo');
    }
    const base = priceFor(rt);
    setFare(base);
    setFareText(String(base));
  }

  function pickMode(next: 'solo' | 'pool') {
    // Reaching for a shared seat without having said who you will share with.
    // Home gates its own shared-ride tiles the same way; this is the other door
    // into the same thing, and a rider who typed a destination first must not
    // slip past the question. The switch happens as soon as it is answered.
    if (next === 'pool' && needsShareGender) {
      setGenderGateOpen(true);
      return;
    }
    setMode(next);
    if (next === 'pool' && rideType === 'bike') selectRide('mini'); // bikes have one seat — nothing to pool
  }

  // Public pools already heading where this rider is going. This is the whole of
  // pool discovery now — the home screen no longer has its own "find rides"
  // entry point, so the moment a destination is picked we look up who is going
  // that way and offer those seats BEFORE offering to start a new pool.
  //
  // The pickup is gated to the radius the rider chose; once we know their
  // drop-off the destination is gated by the same distance, so the list really
  // is "rides going your way" rather than "any pool nearby".
  useEffect(() => {
    if (stage === 'route' || !coords) return;
    let alive = true;
    setPoolsLoading(true);
    api.getSuggestedRides({
      lat: coords.lat,
      lng: coords.lng,
      radiusKm: poolRadiusKm,
      ...(dropoffCoords
        ? { destLat: dropoffCoords.lat, destLng: dropoffCoords.lng, destRadiusKm: poolRadiusKm }
        : {}),
    })
      .then((r) => { if (alive) setNearbyPools(r.rides); })
      .catch(() => { if (alive) setNearbyPools([]); /* discovery is best-effort */ })
      .finally(() => { if (alive) setPoolsLoading(false); });
    return () => { alive = false; };
  }, [stage, poolRadiusKm, coords?.lat, coords?.lng, dropoffCoords?.lat, dropoffCoords?.lng]);

  // One ticker for every countdown in the list, and only while there is one to
  // count: a pool still gathering riders is the only row with a clock on it.
  const hasGatheringPool = nearbyPools.some((p) => !p.hasDriver && p.joinWindowEndsAt != null);
  useEffect(() => {
    if (!hasGatheringPool) return;
    const t = setInterval(() => setPoolNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [hasGatheringPool]);

  // Remembered search radius, restored before the first lookup runs.
  useEffect(() => {
    AsyncStorage.getItem(POOL_RADIUS_KEY)
      .then((saved) => {
        const km = Number(saved);
        if (POOL_RADIUS_OPTIONS.some((o) => o === km)) setPoolRadiusKm(km);
      })
      .catch(() => {});
  }, []);

  /**
   * Open one of the suggested rides.
   *
   * The three pooling subsystems have three different join surfaces, and the
   * rider is not required to know that. A booking-flow pool has a proper join
   * screen — driver, companions, gender mix, fare breakdown — so it goes there.
   * The other two are joined from the Suggested Rides list, which knows how to
   * call each of them and how to report a request that needs a driver's yes.
   */
  function openSuggestedRide(ride: SuggestedRide) {
    if (ride.kind === 'trip') {
      router.push(`/passenger/pool-join/${ride.id}` as Parameters<typeof router.push>[0]);
      return;
    }
    router.push('/passenger/suggested-rides');
  }

  function changePoolRadius(km: number) {
    setPoolRadiusKm(km);
    AsyncStorage.setItem(POOL_RADIUS_KEY, String(km)).catch(() => {});
  }

  function bumpFare(delta: number) {
    userEditedFare.current = true;
    const min = engineEst?.minAcceptableBid ?? bounds.min;
    const max = engineEst?.suggestedMaxBid  ?? bounds.max;
    setFare((f) => {
      const next = Math.min(max, Math.max(min, f + delta));
      setFareText(String(next));
      return next;
    });
  }

  function commitFareText() {
    userEditedFare.current = true;
    const parsed  = parseInt(fareText, 10);
    const min     = engineEst?.minAcceptableBid ?? bounds.min;
    const max     = engineEst?.suggestedMaxBid  ?? bounds.max;
    const clamped = isNaN(parsed) ? fare : Math.min(max, Math.max(min, parsed));
    setFare(clamped);
    setFareText(String(clamped));
  }

  async function selectPrediction(pred: PlacePrediction) {
    if (divertToCnic()) return;
    const seq = ++destSeq.current;
    setDropoff(pred.fullText);
    setDropoffCoords(null);
    setStage('ride');
    // Fetch real lat/lng in the background; draws the route and prices the trip
    const detail = await fetchPlaceDetail(pred, sessionTokenRef.current);
    newSession(); // rotate token after detail call closes the billing session
    if (detail && destSeq.current === seq) {
      setDropoffCoords({ lat: detail.lat, lng: detail.lng });
    } else if (!detail && destSeq.current === seq) {
      // Details call failed (key restriction, network) — geocode the text so
      // the map still gets a pin and a route instead of silently staying blank.
      const geo = await geocodeAddress(pred.fullText);
      if (geo && destSeq.current === seq) setDropoffCoords({ lat: geo.lat, lng: geo.lng });
    }
  }

  function selectLocation(dest: RecentDestination | string) {
    if (divertToCnic()) return;
    const seq = ++destSeq.current;
    const address = typeof dest === 'string' ? dest : dest.address;
    setDropoff(address);
    setStage('ride');
    // Recents rebooked from past trips already know their coordinates — the
    // route draws instantly. BUT: trips booked before geocoding existed saved
    // the rider's own location as the "destination", so coords sitting on top
    // of the current pickup are that artifact, not a real drop-off — those go
    // through the geocoder like a free-typed address.
    const known = typeof dest !== 'string' && dest.lat != null && dest.lng != null
      ? { lat: dest.lat, lng: dest.lng }
      : null;
    if (known && (!coords || haversineKm(coords, known) > 0.25)) {
      setDropoffCoords(known);
      return;
    }
    setDropoffCoords(null);
    geocodeAddress(address).then((geo) => {
      if (geo && destSeq.current === seq) setDropoffCoords({ lat: geo.lat, lng: geo.lng });
    });
  }

  /**
   * Resolve a spoken destination that arrived without coordinates.
   *
   * Only the geocode needs to happen after mount — every other slot from the
   * voice screen is applied straight into the state initialisers above, so the
   * screen renders once, already correct, with no flash of an empty form.
   */
  useEffect(() => {
    if (!voicePrefill || voicePrefill.coords) return;

    const seq = ++destSeq.current;
    geocodeAddress(voicePrefill.dropoff).then((geo) => {
      if (geo && destSeq.current === seq) setDropoffCoords({ lat: geo.lat, lng: geo.lng });
    });
  }, [voicePrefill]);

  async function submitRide() {
    setError(null);
    if (!dropoff.trim()) {
      setError('Enter your destination first.');
      setStage('route');
      return;
    }
    if (!coords) {
      setError('We need your location to set the pickup. Please enable location access.');
      requestLocation();
      return;
    }
    // The Book button is already disabled without one, so this only catches a
    // press that raced the state — but a ride whose driver cannot tell how they
    // get paid is not a ride worth creating.
    if (paymentMethods.length === 0) {
      setError('Choose at least one way to pay before booking.');
      return;
    }
    // Clamp the offer into the allowed band before it reaches the backend, in
    // case the fare field is still focused and never got its onBlur clamp.
    const min = engineEst?.minAcceptableBid ?? bounds.min;
    const max = engineEst?.suggestedMaxBid  ?? bounds.max;
    const safeFare = Math.min(max, Math.max(min, fare));
    if (safeFare !== fare) {
      setFare(safeFare);
      setFareText(String(safeFare));
    }
    setLoading(true);
    try {
      const isPool = mode === 'pool';
      const pickupAddress = pickup.trim() || currentAddress || 'Current location';
      // The backend stores coordinates but matches by the public request feed,
      // not distance, and there is no geocoder yet — so the destination carries
      // the rider's coordinates and the typed address as the meaningful field.
      const destCoords = dropoffCoords ?? { lat: coords.lat, lng: coords.lng };
      const res = await api.createTrip({
        rideType,
        /**
         * Solo only. On a shared ride the backend ignores this outright and
         * prices the trip itself, so the number sent here has no effect — we
         * still send the quote we displayed rather than a stale stepper value,
         * so the request and the screen agree if anyone ever reads both.
         */
        offeredFare: isPool ? (sharedQuote?.fare ?? safeFare) : safeFare,
        seats: isPool ? 1 : seats,
        passengerGender: gender,
        /** Asked only on shared rides; a solo ride is always the rider's own. */
        bookedFor: isPool ? bookedFor : undefined,
        /**
         * This screen shows the server's fixed fare for a shared ride (no
         * stepper), so the backend may book at that figure. Builds that still
         * showed a stepper do not send this and are never charged above what
         * they displayed — see createTrip's fare block.
         */
        sharedFareFixed: true,
        pool: isPool,
        poolVisibility: isPool ? poolVisibility : undefined,
        paymentMethods,
        preferFemaleDriver: false,
        pickup: { lat: coords.lat, lng: coords.lng, address: pickupAddress },
        dropoff: { lat: destCoords.lat, lng: destCoords.lng, address: dropoff.trim() },
      });
      // Straight to the Uber-style finding-driver map. Pool rides open the
      // share sheet once so the host can invite riders immediately.
      router.replace(`/passenger/trip/${res.tripId}${isPool ? '?shareNow=1' : ''}` as Parameters<typeof router.replace>[0]);
    } catch (e) {
      setError(e instanceof FirebaseError ? e.message : 'Could not create the ride.');
    } finally {
      setLoading(false);
    }
  }

  /**
   * The rider tells us what inDrive or Yango quoted them for this exact trip.
   *
   * Best-effort on purpose: a failed report must never interrupt a booking, so
   * it swallows its own errors. The report is stored unreviewed and moves no
   * price by itself — the pricing desk fits it into a rate card.
   */
  async function reportCompetitorQuote(competitor: Competitor, quotedFare: number) {
    if (!distKm) return;
    try {
      await api.reportCompetitorQuote({
        cityId,
        competitor,
        category: RIDE_TO_CAT[rideType],
        quotedFare,
        distanceKm: +distKm.toFixed(2),
        durationMin: Math.round(distKm * 3.5),
      });
    } catch {
      // Nothing to say to the rider — this was a favour to us, not a booking step.
    }
  }

  function toggleSchedDay(day: CommuteDay) {
    setSchedDays(prev => prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day]);
  }

  async function saveSchedule() {
    if (!dropoff.trim()) {
      Alert.alert('Destination needed', 'Pick your destination first, then schedule the ride.');
      return;
    }
    if (!coords) {
      Alert.alert('Location needed', 'Enable location access so we know your pickup point.');
      requestLocation();
      return;
    }
    if (schedDays.length === 0) {
      Alert.alert('Pick days', 'Choose at least one day for this ride.');
      return;
    }
    setSchedSaving(true);
    try {
      const time = `${String(schedHour).padStart(2, '0')}:${String(schedMin).padStart(2, '0')}`;
      const pickupAddress = pickup.trim() || currentAddress || 'Current location';
      const destCoords = dropoffCoords ?? { lat: coords.lat, lng: coords.lng };
      await api.upsertScheduledRide({
        pickup:  { lat: coords.lat, lng: coords.lng, address: pickupAddress },
        dropoff: { lat: destCoords.lat, lng: destCoords.lng, address: dropoff.trim() },
        rideType,
        offeredFare: fare,
        seats,
        passengerGender: gender,
        paymentMethods,
        days: schedDays,
        time,
      });
      setScheduleOpen(false);
      Alert.alert(
        'Ride scheduled 🗓️',
        `We'll request this ride automatically at ${time} on your selected days — no need to book it manually.`,
        [
          { text: 'View my schedules', onPress: () => router.push('/passenger/scheduled-rides' as Parameters<typeof router.push>[0]) },
          { text: 'Done' },
        ],
      );
    } catch (e) {
      Alert.alert('Could not schedule', e instanceof FirebaseError ? e.message : 'Please try again.');
    } finally {
      setSchedSaving(false);
    }
  }

  const { predictions, loading: placesLoading, apiStatus, apiMessage } = usePlacesAutocomplete(dropoff, sessionTokenRef.current);
  const query = dropoff.trim().toLowerCase();
  const filteredRecents = query
    ? recents.filter((r) => r.address.toLowerCase().includes(query))
    : recents;

  // Pickup field state: "finding you" only while there is genuinely nothing to
  // show yet; "your location" whenever the field still mirrors the device.
  const locatingPickup = !pickupEdited && !coords && locStatus !== 'denied' && locStatus !== 'unavailable';
  const usingCurrentPickup = !pickupEdited && !!coords;

  const maxSavePct = Math.round((1 - (POOL_TIERS[POOL_TIERS.length - 1]?.pct ?? 1)) * 100);
  const fareMin = engineEst?.minAcceptableBid ?? bounds.min;
  const fareMax = engineEst?.suggestedMaxBid  ?? bounds.max;
  // The best case a pool can reach: a full car. Never the price we lead with —
  // the rider pays the full fare until somebody actually joins.
  const poolShareFare = poolFareFor(fare, POOL_TIERS[POOL_TIERS.length - 1]?.extra ?? 3);
  // The ledger this booking lands in. EasyPaisa, JazzCash and a bank transfer
  // are money that reaches the driver directly, so they settle exactly like
  // cash; only a wallet-only ride settles inside Velocity.
  const paymentMethod = settlementChannel(paymentMethods);
  const noPaymentChosen = paymentMethods.length === 0;
  const onlyPayment = paymentMethods.length === 1 ? paymentMethods[0] : undefined;
  const payLabel = paymentMethods.length === 0
    ? 'Choose how you pay'
    : onlyPayment
      ? `Pay by ${PAYMENT_METHOD_LABELS[onlyPayment].toLowerCase()}`
      : `${paymentMethods.length} ways to pay offered`;

  /* ════════════════════ STAGE 1 — ROUTE ENTRY ════════════════════ */
  if (stage === 'route') {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <View style={styles.titleRow}>
              <Text style={styles.headerTitle}>Where to?</Text>
              {/* ── "Bol kar book karein", beside the words (owner, 2026-11-18) ──
                  It belongs on THIS screen, not on home: this is where somebody
                  is actually answering "where to?", and speaking it is the same
                  job as typing it into the box below. Right next to the
                  question, so the two ways to answer it sit together.

                  Absent where there is no speech recogniser (typically no-GMS
                  handsets) rather than present and dead. ── */}
              {voiceAvailable ? (
                <Pressable
                  style={({ pressed }) => [styles.titleMic, pressed && styles.titleMicOn]}
                  onPress={() => router.push('/passenger/voice')}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Bol kar book karein — say where you are going"
                >
                  <MicIcon size={16} color={colors.primary} />
                  <Text style={styles.titleMicTxt} numberOfLines={1}>
                    Bol kar book karein
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <Text style={styles.headerSub}>Set your destination — you name the fare</Text>
          </View>
          <Pressable
            style={styles.closeBtn}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/passenger/home'))}
          >
            <Text style={styles.closeTxt}>✕</Text>
          </Pressable>
        </View>

        {activeTrip ? (
          <Pressable
            style={({ pressed }) => [styles.activeTripBanner, pressed && { opacity: 0.9 }]}
            onPress={() => router.replace(`/passenger/trip/${activeTrip.id}` as Parameters<typeof router.replace>[0])}
            accessibilityRole="button"
            accessibilityLabel="Return to your ride in progress"
          >
            <View style={styles.activeTripDot} />
            <View style={{ flex: 1 }}>
              <Text style={styles.activeTripBannerTitle}>You already have a ride running</Text>
              <Text style={styles.activeTripBannerSub} numberOfLines={1}>
                {activeTrip.dropoffAddress ?? 'Your ride is still going'} · tap to track
              </Text>
            </View>
            <Text style={styles.activeTripBannerGo}>→</Text>
          </Pressable>
        ) : null}

        {/* The second place the CNIC ask appears: over the pickup and drop-off
            boxes, while a rider is naming them. It warns, it does not block —
            see src/ui/CnicGate.tsx. */}
        <CnicWarningBanner onPress={() => router.push('/passenger/verify-cnic')} />

        {/* Route rail — pickup dot, dashed leg, destination pin */}
        <View style={styles.routeInputsCard}>
          <View style={styles.inputRow}>
            <View style={styles.inputIconWrap}>
              <PickupDotIcon size={19} color="rgba(255,255,255,0.75)" />
            </View>
            <View style={{ flex: 1 }}>
              <View style={styles.pickupLabelRow}>
                <Text style={styles.inputLabel}>PICKUP</Text>
                {locatingPickup ? (
                  <>
                    <ActivityIndicator size="small" color={colors.muted} />
                    <Text style={styles.pickupStatus}>Finding you…</Text>
                  </>
                ) : usingCurrentPickup ? (
                  <Text style={styles.pickupStatusOn}>Your location</Text>
                ) : null}
              </View>
              <TextInput
                value={pickup}
                onChangeText={(t) => { setPickupEdited(true); setPickup(t); }}
                placeholder={locatingPickup ? 'Finding your location…' : 'Search pickup location…'}
                placeholderTextColor={colors.muted}
                style={styles.textInput}
              />
            </View>
            {/* Only offered once it would actually change something: after the
                rider has typed over the field, or when location is off. */}
            {!usingCurrentPickup && !locatingPickup ? (
              <Pressable onPress={useMyLocationForPickup} hitSlop={10} style={styles.useLocBtn}>
                <Text style={styles.useLocBtnText}>
                  {coords ? 'Use my location' : 'Enable location'}
                </Text>
              </Pressable>
            ) : null}
          </View>

          <View style={styles.railLegRow}>
            <View style={styles.railLeg} />
            <View style={styles.inputDivider} />
          </View>

          <View style={[styles.inputRow, styles.inputRowActive]}>
            <View style={styles.inputIconWrap}>
              <DestinationPinIcon size={19} color={colors.primary} accent={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.inputLabel, { color: colors.primary }]}>DESTINATION</Text>
              <TextInput
                value={dropoff}
                onChangeText={setDropoff}
                placeholder="Search destination…"
                placeholderTextColor={colors.muted}
                style={styles.textInput}
                autoFocus
              />
            </View>
            {dropoff.length > 0 && (
              <Pressable onPress={() => setDropoff('')} style={styles.clearBtn}>
                <Text style={styles.clearTxt}>✕</Text>
              </Pressable>
            )}
          </View>
        </View>

        {/* Section header — History tucks into the right corner beside it */}
        <View style={styles.resultsHeaderRow}>
          <Text style={styles.sectionHeader}>
            {placesLoading ? 'Searching…' : (query && predictions.length > 0 ? 'Suggestions' : 'Recent destinations')}
          </Text>
          {placesLoading ? <ActivityIndicator size="small" color={colors.primary} style={{ marginLeft: 6 }} /> : null}
          <View style={{ flex: 1 }} />
          {historyRows.length > 0 && (
            <Pressable style={styles.historyChip} onPress={() => setHistoryOpen(true)} hitSlop={8}>
              <ClockIcon size={13} color={colors.primary} />
              <Text style={styles.historyChipText}>History</Text>
            </Pressable>
          )}
        </View>

        <ScrollView style={styles.resultsScroll} keyboardShouldPersistTaps="handled">
          {/* Google Places suggestions */}
          {query && predictions.length > 0 && predictions.map((pred) => (
            <Pressable
              key={pred.placeId}
              style={styles.resultItem}
              onPress={() => selectPrediction(pred)}
            >
              <View style={styles.resultIconCircle}>
                <DestinationPinIcon size={17} color="#c9cfcc" />
              </View>
              <View style={styles.resultMeta}>
                <Text style={styles.resultName} numberOfLines={1}>{pred.mainText}</Text>
                <Text style={styles.resultAddress} numberOfLines={1}>{pred.secondaryText}</Text>
              </View>
              <Text style={styles.resultGo}>→</Text>
            </Pressable>
          ))}

          {/* Recent destinations (shown when no Places results or no query) */}
          {(!query || predictions.length === 0) && filteredRecents.map((loc) => (
            <Pressable
              key={loc.address}
              style={styles.resultItem}
              onPress={() => selectLocation(loc)}
            >
              <View style={styles.resultIconCircle}>
                <ClockIcon size={16} color="#c9cfcc" />
              </View>
              <View style={styles.resultMeta}>
                <Text style={styles.resultName} numberOfLines={1}>{loc.address}</Text>
                <Text style={styles.resultAddress}>Recent destination</Text>
              </View>
              <Text style={styles.resultGo}>→</Text>
            </Pressable>
          ))}

          {/* API error hint */}
          {apiStatus && apiStatus !== 'OK' && apiStatus !== 'ZERO_RESULTS' && query.length > 1 && (
            <View style={styles.emptyResults}>
              <Text style={[styles.emptyResultsText, { color: colors.danger }]}>
                Places API: {apiStatus}
              </Text>
              {apiMessage ? (
                <Text style={[styles.emptyResultsText, { color: colors.danger, fontSize: 11, marginTop: 2 }]}>
                  {apiMessage}
                </Text>
              ) : null}
            </View>
          )}

          {/* Empty / fallback */}
          {query && predictions.length === 0 && filteredRecents.length === 0 && !placesLoading && (
            <View style={styles.emptyResults}>
              <Text style={styles.emptyResultsText}>No results found. You can still continue with what you typed.</Text>
              <Pressable style={styles.useTypedBtn} onPress={() => selectLocation(dropoff.trim())}>
                <Text style={styles.useTypedBtnText}>{'Continue to "' + dropoff.trim() + '"'}</Text>
              </Pressable>
            </View>
          )}

          {!query && recents.length === 0 && (
            <View style={styles.emptyResults}>
              <Text style={styles.emptyResultsText}>Type your destination above to search for places.</Text>
            </View>
          )}
        </ScrollView>

        {/* Banner sits BELOW the suggestion list, never inside it — a scrolling
            ad between tappable destination rows is the classic accidental-click
            trap, and accidental clicks count as invalid traffic. The component's
            own top border draws the line between "app" and "ad", and it yields
            the space entirely while the keyboard is up. */}
        <AdBanner hideOnKeyboard />
      </SafeAreaView>
    );
  }

  /* ══════════════ STAGE 2 — the whole booking, over the route map ══════════════ */
  return (
    <View style={styles.safe}>
      {/* Real live map: pickup pin + destination pin + road-following route */}
      <View style={styles.mapContainer}>
        <LiveMap coords={coords} pickup={coords} dropoff={dropoffCoords} />
      </View>

      {/* Top: back + route summary */}
      <SafeAreaView style={styles.floatingHeaderArea} pointerEvents="box-none">
        <View style={styles.floatingHeaderBar}>
          <Pressable
            style={styles.floatingBackBtn}
            onPress={() => setStage('route')}
          >
            <Text style={styles.floatingBackTxt}>←</Text>
          </Pressable>
          <View style={styles.floatingRouteCard}>
            <View style={styles.floatingRoutePoint}>
              <PickupDotIcon size={14} color="rgba(255,255,255,0.7)" />
              <Text style={styles.floatingRouteText} numberOfLines={1}>
                {pickup.trim() || currentAddress || 'Current location'}
              </Text>
            </View>
            <View style={styles.floatingRouteDivider} />
            <View style={styles.floatingRoutePoint}>
              <DestinationPinIcon size={14} color={colors.primary} />
              <Text style={styles.floatingRouteText} numberOfLines={1}>
                {dropoff.trim() || 'Destination'}
              </Text>
            </View>
          </View>
        </View>

        {/* What the same trip costs on the other apps, over the route rather
            than in the sheet. It belongs here for two reasons: the rider can
            see it the entire time they are choosing, instead of only after
            scrolling past the car list; and the sheet keeps the height, which
            is the scarcest thing on this screen.

            Renders only when there is a fresh, well-sampled rate card for this
            city and vehicle class. No data, no card: never a guess. An admin
            sees why it is empty instead of nothing, because "broken or
            unconfigured" is otherwise unanswerable from the rider's screen. */}
        <View style={styles.marketSlot} pointerEvents="box-none">
          <MarketCompare
            variant="map"
            comparison={marketDisplay}
            disclaimer={marketSettings.disclaimer}
            onReport={reportCompetitorQuote}
            // __DEV__ too, not just admins: the phone testing this is signed in
            // as an ordinary rider, so "why is the card missing" would otherwise
            // be unanswerable on the exact device where it is being asked. Never
            // reaches a release build.
            showEmptyReason={role === 'admin' || __DEV__}
            emptyReason={marketNow.emptyReason}
          />
          {/* Why this fare is what it is, beside the number rather than in a
              help article: the zone's peak factor with its ceiling stated, and
              the notified pump price when fuel has moved the per-km rate.
              Renders nothing at all in the ordinary case — see PriceNotice. */}
          <PriceNotice
            peak={priceCtx?.peak}
            fuel={priceCtx?.fuel}
            // A shared ride is sold at a fixed price taken at creation, so a
            // "fares may rise" line on it would describe something that cannot
            // happen to this rider. The fuel line stays: that is a cost which
            // already moved, not a fare that still might.
            hidePeak={mode === 'pool'}
          />
          {/* ══ What is closed, blocked or crashed between here and there ══
               Directly under the pump price, because the two answer the same
               kind of question — what is true outside the car right now that
               changes this trip — and because a rider reads this column once,
               top to bottom, while they decide.

               Route alerts win over city ones: once a destination is picked,
               "something is shut in Karachi" is noise next to "something is
               shut on YOUR road". Before that, the city list is the best
               answer there is. The strip renders a quiet grey "no road alerts"
               when there are none, deliberately — see TrafficStrip. */}
          <TrafficStrip
            alerts={traffic.route.length > 0 ? traffic.route : traffic.city}
            loaded={traffic.loaded}
            variant="map"
            audience="rider"
          />
        </View>
      </SafeAreaView>

      {/* ══════════════ ONE SHEET: choose, price, book ══════════════
          This was two screens — a Solo/Pool chooser, then a details screen.
          Two problems, one cause: the rider had to walk through a chooser that
          told them nothing they couldn't already see here, and the Book button
          lived inside the sheet, below its own bottom edge, so at every snap
          point but the tallest it sat off-screen and the ride could never be
          requested. Everything a rider decides now lives on this single sheet,
          and the button that books is pinned to the screen OUTSIDE the sheet,
          where no drag and no scroll can hide it. */}
      <DraggableSheet style={styles.rideSheet} snapPoints={RIDE_SNAP_POINTS}>
        <ScrollView
          style={styles.rideScroll}
          contentContainerStyle={[styles.rideScrollBody, { paddingBottom: ctaHeight + 14 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* ══ Shared rides already going this way — FIRST, before anything ══
               This used to sit below the fare stepper, three sections down the
               sheet, where a rider had to scroll past every decision they were
               making to find out that somebody was already driving their route
               with a spare seat at half the price. Almost nobody did, so almost
               nobody pooled, and the cheapest option in the app was effectively
               hidden.
               It leads now, because it is the only thing on this screen that
               can make the ride cost less, and because it is the one choice
               that stops mattering the moment they price their own ride.
               Everything in this list is a CONFIRMED ride: a driver has agreed
               a fare with the host and is on their way. A pool still haggling
               with drivers never appears — a seat in a car nobody has agreed to
               drive is not a seat.
               With nothing to join it collapses to a single tappable line
               rather than taking room it has not earned. ── */}
          {poolsLoading || nearbyPools.length > 0 || radiusOpen ? (
            <>
              <View style={styles.goingYourWayHeader}>
                <PoolIcon size={14} color={colors.primary} accent={colors.primary} />
                <Text style={styles.goingYourWayLabel}>JOIN A RIDE ALREADY GOING YOUR WAY</Text>
                {nearbyPools.length > 0 && (
                  <View style={styles.goingYourWayCount}>
                    <Text style={styles.goingYourWayCountText}>{nearbyPools.length}</Text>
                  </View>
                )}
                <View style={{ flex: 1 }} />
                <Pressable onPress={() => setRadiusOpen((v) => !v)} hitSlop={10}>
                  <Text style={styles.radiusHint}>within {poolRadiusKm} km {radiusOpen ? '⌃' : '⌄'}</Text>
                </Pressable>
              </View>

              {/* The rider owns the search radius — 2 km for "must be right
                  here", 25 km to sweep the whole city when nothing turns up. */}
              {radiusOpen ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.radiusRow}
                  keyboardShouldPersistTaps="handled"
                >
                  {POOL_RADIUS_OPTIONS.map((km) => {
                    const on = km === poolRadiusKm;
                    return (
                      <Pressable
                        key={km}
                        style={[styles.radiusChip, on && styles.radiusChipOn]}
                        onPress={() => changePoolRadius(km)}
                      >
                        <Text style={[styles.radiusChipText, on && styles.radiusChipTextOn]}>{km} km</Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}

              {poolsLoading && nearbyPools.length === 0 ? (
                <View style={styles.poolFindRow}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={styles.poolFindText}>Looking for rides going your way…</Text>
                </View>
              ) : nearbyPools.length > 0 ? (
                nearbyPools.slice(0, 4).map((p) => (
                  <Pressable
                    key={`${p.kind}:${p.id}`}
                    style={({ pressed }) => [styles.matchRow, pressed && { opacity: 0.75 }]}
                    onPress={() => openSuggestedRide(p)}
                  >
                    <View style={styles.matchIcon}>
                      <PoolIcon size={17} color={colors.primary} accent={colors.primary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.matchDest} numberOfLines={1}>{p.destinationAreaName}</Text>
                      <Text style={styles.matchMeta} numberOfLines={1}>
                        {p.distanceKm} km away · {p.seatsLeft} seat{p.seatsLeft !== 1 ? 's' : ''} left of {p.seatsTotal}
                      </Text>
                      {/* Who's already in the car. Riders decide on this before
                          fare — sharing with the opposite gender is a real
                          consideration here. Named as the women's / men's /
                          mixed car first, then the count, because that is the
                          order the question is actually asked in. */}
                      <Text style={styles.matchGender} numberOfLines={1}>
                        {POOL_AUDIENCE_CHIP[poolAudience(p)]} · {poolGenderSummary(p.males, p.females)}
                        {p.companions && p.companions.length > 0
                          ? ` · with ${p.companions.map((c) => c.firstName).join(', ')}`
                          : ''}
                      </Text>
                      {/* The one line that decides it: a car that is coming, or
                          a pool still filling up that you get into instantly.
                          Both are worth joining; they are worth joining for
                          different reasons, and the row has to say which. */}
                      <Text style={styles.matchDriver} numberOfLines={1}>
                        {p.hasDriver
                          ? `🚗 ${p.driverName ?? 'Driver confirmed'}${p.driverVehicle ? ` · ${p.driverVehicle}` : ''} — on the way`
                          : p.joinWindowEndsAt != null
                            ? `⏳ Gathering riders · ${poolCountdown(p.joinWindowEndsAt, poolNow)} left to join`
                            : '⏳ Looking for a driver'}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={styles.matchFare}>PKR {p.farePerSeat}</Text>
                      <Text style={styles.matchJoin}>
                        {p.needsDriverApproval ? 'Ask →' : 'Join →'}
                      </Text>
                    </View>
                  </Pressable>
                ))
              ) : (
                <Text style={styles.noMatchHint}>
                  No shared ride within {poolRadiusKm} km going your way has a seat free — widen the
                  search above, or book your own below as a Share Ride. Yours then shows up here for
                  everyone else for ten minutes, which is how these fill up.
                </Text>
              )}
            </>
          ) : (
            <Pressable style={styles.widenRow} onPress={() => setRadiusOpen(true)}>
              <PoolIcon size={14} color={colors.muted} accent={colors.muted} />
              <Text style={styles.widenText}>
                No shared ride with a free seat within {poolRadiusKm} km — tap to search wider
              </Text>
            </Pressable>
          )}

          {/* ── 1. The only choice that changes the ride: share it, or don't ──
               Two taps' worth of screen, not two screens. Both cards show the
               same price on purpose — a pool IS the full fare until someone
               actually joins, and pretending otherwise is the one thing riders
               get wrong about pooling.

               The fare you name here is yours to name, and it stays yours: you
               are the one who offers it to drivers and the one who can raise
               it. Riders who join afterwards take the per-seat share of it as
               it stands — there is no second negotiation inside a pool. */}
          <Text style={styles.stepLabel}>OR BOOK YOUR OWN</Text>
          <View style={styles.pickRow}>
            <Pressable
              style={({ pressed }) => [styles.pickCard, mode === 'pool' && styles.pickCardOn, pressed && styles.pickCardPressed]}
              onPress={() => pickMode('pool')}
            >
              <View style={styles.pickHeadRow}>
                <PoolIcon
                  size={16}
                  color={mode === 'pool' ? colors.primary : '#c9cfcc'}
                  accent={mode === 'pool' ? colors.primary : '#c9cfcc'}
                />
                <Text style={[styles.pickTitle, mode === 'pool' && { color: colors.primary }]}>Share Ride</Text>
                <View style={{ flex: 1 }} />
                {mode === 'pool' ? (
                  <View style={styles.pickTick}><Text style={styles.pickTickTxt}>✓</Text></View>
                ) : null}
              </View>
              {/* The shared fare, which is a different number from the solo
                  one and no longer the same as whatever the stepper says. Both
                  cards used to show `fare` on purpose, because a pool WAS the
                  solo fare until someone joined. It is not any more: a shared
                  ride is priced as a shared ride from the start. */}
              <Text style={styles.pickPrice}>
                {sharedQuote ? `PKR ${sharedQuote.fare}` : `PKR ${fare}`}
              </Text>
              {/* Two lines, not four. This sentence set the height of both
                  cards — Solo is only as tall as Share Ride is. The clause that
                  had to survive the cut is "going your way": who can join is
                  the thing riders get wrong about sharing. */}
              <Text style={styles.pickSub}>
                Others going your way can join for 10 min — then PKR{' '}
                {sharedQuote?.perSeat[sharedQuote.perSeat.length - 1] ?? poolShareFare} each.
              </Text>
              <View style={styles.saveBadge}>
                <Text style={styles.saveBadgeText}>SAVE {maxSavePct}%</Text>
              </View>
            </Pressable>

            <Pressable
              style={({ pressed }) => [styles.pickCard, mode === 'solo' && styles.pickCardOn, pressed && styles.pickCardPressed]}
              onPress={() => pickMode('solo')}
            >
              <View style={styles.pickHeadRow}>
                <SoloIcon
                  size={16}
                  color={mode === 'solo' ? colors.primary : '#c9cfcc'}
                  accent={mode === 'solo' ? colors.primary : '#c9cfcc'}
                />
                <Text style={[styles.pickTitle, mode === 'solo' && { color: colors.primary }]}>Solo</Text>
                <View style={{ flex: 1 }} />
                {mode === 'solo' ? (
                  <View style={styles.pickTick}><Text style={styles.pickTickTxt}>✓</Text></View>
                ) : null}
              </View>
              <Text style={styles.pickPrice}>PKR {fare}</Text>
              <Text style={styles.pickSub}>The whole car to yourself. Fastest pickup.</Text>
            </Pressable>
          </View>

          {/* ── 2. Which vehicle ──
               Sized down with the cards above it for one reason: everything on
               this sheet before "WHAT WILL YOU PAY?" is a choice most riders
               make once and then leave alone, while the fare stepper is the
               control they came here to touch. The carousel keeps its shape —
               icon, name, price, seats — at about three quarters of the height,
               which is enough to read at a glance and no longer enough to push
               the stepper off the first snap point. ── */}
          <Text style={styles.stepLabel}>WHICH CAR?</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.vehicleRow}
          >
            {RIDE_OPTIONS
              .map((rt) => {
                const active = rideType === rt.key;
                return (
                  <Pressable
                    key={rt.key}
                    style={[styles.vehicleCard, active && styles.vehicleCardActive]}
                    onPress={() => selectRide(rt.key)}
                  >
                    <View style={[styles.vehicleIconWrap, active && styles.vehicleIconWrapActive]}>
                      <rt.Icon size={25} color={active ? colors.primary : '#e6eae8'} />
                    </View>
                    <Text style={[styles.vehicleName, active && { color: colors.primary }]}>{rt.label}</Text>
                    <Text style={styles.vehicleDesc} numberOfLines={1}>{rt.desc}</Text>
                    <Text style={[styles.vehiclePrice, active && { color: colors.primary }]}>
                      PKR {priceFor(rt.key)}
                    </Text>
                    <Text style={styles.vehicleSeats}>{rt.seats > 1 ? `${rt.seats} seats` : '1 seat'}</Text>
                  </Pressable>
                );
              })}
          </ScrollView>

          {/* ── 3. The fare ──
               Two different things depending on the ride, because they ARE two
               different things.

               A shared ride has a price: one number, computed by the server,
               that nobody can move. The host used to own it, and that was the
               commonest way a pool died — haggle it somewhere no driver will go
               and every rider who had already taken a seat loses the car. There
               is nothing to steer here, so there is no stepper to steer it with.

               A solo ride keeps the stepper and the bidding exactly as they
               were. A negotiation that fails there costs nobody but the two
               people having it. ── */}
          {mode === 'pool' ? (
            <>
              <Text style={styles.stepLabel}>THE FARE</Text>
              <View style={styles.fareCard}>
                <View style={styles.fixedFareRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fixedFareAmount}>
                      {sharedQuote ? `PKR ${sharedQuote.fare}` : sharedQuoteLoading ? 'Working it out…' : `PKR ${fare}`}
                    </Text>
                    <Text style={styles.fixedFareNote}>
                      Fixed — the same for every rider. No bargaining on shared rides.
                    </Text>
                  </View>
                  <View style={styles.fixedFareLock}>
                    <Text style={styles.fixedFareLockTxt}>✓</Text>
                  </View>
                </View>

                {/* What the car costs each person as it fills. The saving is
                    here, not in a negotiation — which is the thing riders get
                    wrong about sharing. */}
                {sharedQuote ? (
                  <View style={styles.seatLadder}>
                    {sharedQuote.perSeat.map((amount, i) => (
                      <View key={i} style={[styles.seatRung, i === 0 && styles.seatRungNow]}>
                        <Text style={[styles.seatRungWho, i === 0 && styles.seatRungWhoNow]}>
                          {i === 0 ? 'Just you' : `${i + 1} sharing`}
                        </Text>
                        <Text style={[styles.seatRungAmount, i === 0 && styles.seatRungAmountNow]}>
                          {amount}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}

                {/* Only ever shown when there is a real rate card behind it. */}
                {sharedQuote?.comparedTo ? (
                  <Text style={styles.fareRangeHint}>
                    {distKm ? `~${distKm.toFixed(1)} km · ` : ''}
                    Other apps around PKR {sharedQuote.comparedTo} for this trip
                  </Text>
                ) : null}
              </View>

              {/* ── Who is actually travelling ──
                   The question that stops a man being seated in a women's ride
                   by accident. A rider booking for a sibling of the other
                   gender is matched against the rides that PERSON can share,
                   not the ones the booker can.

                   It was a pair of chips reading "Me / Someone else", which is
                   true and tells a rider nothing about what the answer does. It
                   asks for the passenger's GENDER now, and defaults to the
                   booker's own — so the common case needs no tap and the
                   uncommon one is named in the words it actually matters in.
                   What goes on the wire is unchanged and still a relationship,
                   never a gender: see BookingForPicker.

                   It sits here, inside the sharing branch, and nowhere else: a
                   solo rider is never asked, because for them the answer
                   changes nothing at all. ── */}
              <Text style={styles.stepLabel}>WHICH GENDER IS THIS RIDE FOR?</Text>
              <View style={styles.forWhoWrap}>
                <BookingForPicker value={bookedFor} onChange={setBookedFor} gender={profileGender} />
              </View>
            </>
          ) : (
          <>
          <Text style={styles.stepLabel}>WHAT WILL YOU PAY?</Text>
          <View style={styles.fareCard}>
            <View style={styles.fareStepperRow}>
              <Pressable style={styles.stepperCircle} onPress={() => bumpFare(-50)}>
                <Text style={styles.stepperText}>−</Text>
              </Pressable>
              <View style={{ alignItems: 'center', flex: 1 }}>
                <View style={styles.fareInputRow}>
                  <Text style={styles.fareInputPrefix}>PKR</Text>
                  <TextInput
                    value={fareText}
                    onChangeText={(t) => setFareText(t.replace(/[^0-9]/g, ''))}
                    onBlur={commitFareText}
                    keyboardType="number-pad"
                    style={styles.fareInput}
                    selectTextOnFocus
                    returnKeyType="done"
                    onSubmitEditing={commitFareText}
                  />
                </View>
                <Text style={styles.stepperLabel}>drivers see this — tap to edit or use − +</Text>
              </View>
              <Pressable style={styles.stepperCircle} onPress={() => bumpFare(50)}>
                <Text style={styles.stepperText}>+</Text>
              </Pressable>
            </View>
            {/* The recommendation has to be the number the rest of the screen
                is selling. When a market comparison is live, that is the
                undercut fare we prefilled — NOT the fare engine's own figure,
                which sits above it by design. Printing the engine number here
                told a rider offering our own recommended 560 that Velocity
                recommended 625, which reads as "you are lowballing" and quietly
                argues against the comparison card two inches above it. */}
            <Text style={styles.fareRangeHint}>
              {engineEst
                ? `${distKm ? `~${distKm.toFixed(1)} km · ` : ''}Recommended PKR ${marketNow.comparison?.available ? marketNow.fare : engineEst.recommendedFare} · Allowed PKR ${fareMin}–${fareMax}${engineEst.surgeApplied > 1 ? ` · Surge ${engineEst.surgeApplied.toFixed(1)}×` : ''}`
                : `Allowed range PKR ${fareMin}–${fareMax}`}
            </Text>
          </View>
          </>
          )}

          {/* ── 5. How you will pay ──
               The last thing between the rider and a driver, and the one part
               of the sheet that will not accept an empty answer. Offering more
               than one method is not a formality: the driver sees every method
               on the request and takes the ride knowing they can be paid a way
               that suits them. ── */}
          <Text style={styles.stepLabel}>HOW WILL YOU PAY? · PICK AT LEAST ONE</Text>
          <View style={styles.payRow}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.payWrap}
              scrollEventThrottle={16}
              onScroll={(e) => {
                payMetrics.current.x = e.nativeEvent.contentOffset.x;
                syncPayFade();
              }}
              onLayout={(e) => {
                payMetrics.current.view = e.nativeEvent.layout.width;
                syncPayFade();
              }}
              onContentSizeChange={(w) => {
                payMetrics.current.content = w;
                syncPayFade();
              }}
            >
              {/* The wallet chip is not shown at all until the wallet economy
                  officially launches — a greyed-out "Wallet (soon)" still
                  advertises it, and the booking screen should read as a
                  cash/EasyPaisa/JazzCash/bank world until then. */}
              {BOOKABLE_PAYMENT_METHODS.filter((m) => m !== 'wallet' || walletTopupEnabled).map((m) => {
                const on = paymentMethods.includes(m);
                return (
                  <Pressable
                    key={m}
                    style={[styles.payChip, on && styles.payChipOn]}
                    onPress={() => togglePaymentMethod(m)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={PAYMENT_METHOD_LABELS[m]}
                  >
                    {m === 'cash' ? (
                      <CashIcon size={16} color={on ? colors.primary : colors.muted} accent={on ? colors.primary : colors.muted} />
                    ) : m === 'wallet' ? (
                      <WalletIcon size={16} color={on ? colors.primary : colors.muted} accent={on ? colors.primary : colors.muted} />
                    ) : null}
                    <Text style={[styles.payChipTxt, on && styles.payChipTxtOn]}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </Text>
                    {on ? <Text style={styles.payChipTick}>✓</Text> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
            {/* Only ever on the side with something behind it, so the fade is a
                statement about the content and not decoration on the sheet. */}
            {payFade.left ? <EdgeFade side="left" colour={RIDE_SHEET_SOLID} /> : null}
            {payFade.right ? <EdgeFade side="right" colour={RIDE_SHEET_SOLID} /> : null}
          </View>
          {paymentMethods.length === 0 ? (
            <Text style={styles.payWarn}>Choose at least one way to pay before you book.</Text>
          ) : null}

          {/* ── Everything else. A first-time rider can book without ever
               opening this: a public pool is the default, and
               they are what almost every rider wants anyway. ── */}
          <Pressable style={styles.moreToggle} onPress={() => setMoreOpen((v) => !v)}>
            <Text style={styles.moreToggleText}>
              {moreOpen ? 'Hide extra options' : 'Pool settings & more'}
            </Text>
            <Text style={styles.moreChevron}>{moreOpen ? '⌃' : '⌄'}</Text>
          </Pressable>

          {moreOpen ? (
            <View style={styles.moreBody}>
              <View style={styles.optionTogglesRow}>
                {mode === 'solo' && (
                  <Pressable style={styles.optionToggle} onPress={() => setAutoAccept(v => !v)}>
                    <BoltIcon size={15} color={autoAccept ? colors.primary : colors.muted} />
                    <Text style={[styles.optionToggleLabel, autoAccept && { color: colors.primary }]}>
                      Auto-accept offer of PKR {fare}
                    </Text>
                    <View style={[styles.toggleSwitchSmall, autoAccept && { backgroundColor: colors.primary }]}>
                      <View style={[styles.toggleSwitchKnobSmall, autoAccept && styles.toggleKnobOn]} />
                    </View>
                  </Pressable>
                )}
              </View>

              {mode === 'pool' && (
                <>
                  {/* Everyone's fare drops as riders join — you always offer the
                      solo fare, and this table is the proof of that. */}
                  <Text style={styles.sectionLabel}>WHAT YOU PAY, RIDER BY RIDER</Text>
                  <View style={styles.poolTierTable}>
                    <View style={[styles.poolTierRow, styles.poolTierRowNow]}>
                      <View style={styles.poolTierLeft}>
                        <SoloIcon size={15} color={colors.text} accent={colors.text} />
                        <Text style={[styles.poolTierRiders, styles.poolTierRidersNow]}>Just you</Text>
                      </View>
                      <Text style={styles.poolTierFareSolo}>PKR {fare}</Text>
                      <View style={styles.poolTierNowBadge}>
                        <Text style={styles.poolTierNowText}>YOU START HERE</Text>
                      </View>
                    </View>
                    {POOL_TIERS.map((tier, i) => {
                      const tierFare = poolFareFor(fare, tier.extra);
                      const savePct  = Math.round((1 - tier.pct) * 100);
                      return (
                        <View key={tier.extra} style={[styles.poolTierRow, i === POOL_TIERS.length - 1 && { borderBottomWidth: 0 }]}>
                          <View style={styles.poolTierLeft}>
                            <PoolIcon size={15} color={colors.muted} />
                            <Text style={styles.poolTierRiders}>{tier.label}</Text>
                          </View>
                          <Text style={styles.poolTierFare}>PKR {tierFare}</Text>
                          <View style={[styles.poolTierSavingBadge, i === POOL_TIERS.length - 1 && styles.poolTierSavingBest]}>
                            <Text style={[styles.poolTierSavingText, i === POOL_TIERS.length - 1 && { color: colors.primary }]}>
                              -{savePct}%
                            </Text>
                          </View>
                        </View>
                      );
                    })}
                  </View>

                  <Text style={styles.sectionLabel}>WHO CAN JOIN YOUR RIDE</Text>
                  <View style={styles.visRow}>
                    <Pressable
                      style={[styles.visOpt, poolVisibility === 'public' && styles.visOptActive]}
                      onPress={() => setPoolVisibility('public')}
                    >
                      <GlobeIcon size={19} color={poolVisibility === 'public' ? colors.primary : '#c9cfcc'} />
                      <Text style={[styles.visOptTitle, poolVisibility === 'public' && { color: colors.primary }]}>Public</Text>
                      <Text style={styles.visOptSub}>Riders nearby can see & join</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.visOpt, poolVisibility === 'private' && styles.visOptActive]}
                      onPress={() => setPoolVisibility('private')}
                    >
                      <LockIcon size={19} color={poolVisibility === 'private' ? colors.primary : '#c9cfcc'} />
                      <Text style={[styles.visOptTitle, poolVisibility === 'private' && { color: colors.primary }]}>Private</Text>
                      <Text style={styles.visOptSub}>Only people with your link</Text>
                    </Pressable>
                  </View>
                  <Text style={styles.poolShareHint}>
                    You get an invite link right after booking — share it on WhatsApp. The more people
                    who actually join, the less each of you pays.
                  </Text>

                  {/* Manual code entry — mirrors the code shown on the link page */}
                  <View style={styles.poolCodeRow}>
                    <View style={styles.poolCodeInputWrap}>
                      <LinkIcon size={15} color={colors.muted} accent={colors.muted} />
                      <TextInput
                        value={joinCode}
                        onChangeText={(t) => setJoinCode(t.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                        placeholder="Have an invite code?"
                        placeholderTextColor={colors.muted}
                        autoCapitalize="characters"
                        style={styles.poolCodeInput}
                        maxLength={12}
                      />
                    </View>
                    <Pressable
                      style={[styles.poolCodeGoBtn, !joinCode.trim() && { opacity: 0.4 }]}
                      disabled={!joinCode.trim()}
                      onPress={() => router.push(`/passenger/pool-join/${joinCode.trim()}` as Parameters<typeof router.push>[0])}
                    >
                      <Text style={styles.poolCodeGoTxt}>Open</Text>
                    </Pressable>
                  </View>
                </>
              )}

              {mode === 'solo' && (
                <>
                  {/* Schedule this ride (frequent rides) */}
                  <Pressable style={styles.scheduleCard} onPress={() => setScheduleOpen(true)}>
                    <View style={styles.scheduleIconWrap}>
                      <CalendarIcon size={20} color={colors.primary} accent={colors.primary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.scheduleCardTitle}>Schedule this ride</Text>
                      <Text style={styles.scheduleCardSub}>
                        Ride this route often? We'll request it automatically at your time — no manual booking.
                      </Text>
                    </View>
                    <Text style={styles.scheduleCardChevron}>›</Text>
                  </Pressable>
                  <Pressable
                    style={styles.scheduleManageLink}
                    onPress={() => router.push('/passenger/scheduled-rides' as Parameters<typeof router.push>[0])}
                  >
                    <Text style={styles.scheduleManageText}>View my scheduled rides →</Text>
                  </Pressable>
                </>
              )}

              <Text style={styles.taxNoticeText}>
                ⓘ Fare doesn't include state entry tax, tolls, or parking fees
              </Text>
            </View>
          ) : null}
        </ScrollView>
      </DraggableSheet>

      {/* ══ The Book button. Pinned to the screen, not to the sheet — the sheet
           is taller than the screen at every snap point but the last, so
           anything laid out below its scroll area can sit past the bottom edge
           with no way to reach it. This is the one control a rider must always
           be able to press. ══ */}
      <View
        style={[styles.ctaBar, { paddingBottom: insets.bottom + 12 }]}
        onLayout={(e) => setCtaHeight(e.nativeEvent.layout.height)}
      >
        {!coords && locStatus !== 'loading' ? (
          <Pressable onPress={requestLocation}>
            <Text style={styles.locHint}>Tap to enable location for your pickup point</Text>
          </Pressable>
        ) : null}

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        <Pressable
          style={({ pressed }) => [
            styles.bookButton,
            pressed && { opacity: 0.85 },
            (loading || noPaymentChosen) && { opacity: 0.7 },
          ]}
          onPress={submitRide}
          disabled={loading || noPaymentChosen}
          accessibilityRole="button"
          accessibilityState={{ disabled: loading || noPaymentChosen }}
          accessibilityLabel={`Book ride for ${fare} rupees`}
        >
          <Text style={styles.bookButtonText}>
            {loading
              ? 'Booking…'
              : noPaymentChosen
                ? 'Choose how you will pay'
                : `Book Ride · PKR ${fare}`}
          </Text>
        </Pressable>

        <Text style={styles.bookCaption}>
          {noPaymentChosen
            ? 'Pick at least one payment method above — drivers need to know how they get paid.'
            : mode === 'pool'
              ? `${payLabel} · PKR ${fare} if you ride alone, PKR ${poolShareFare} each when full`
              : `${payLabel} · drivers bid on your offer — no surge tricks`}
        </Text>
        {/* Said before Book, not first in the car: the driver's dash cam records every ride. */}
        <Text style={styles.bookCaption}>
          Every ride is recorded by the driver&apos;s dash cam for everyone&apos;s safety. You can
          watch yours for 24 hours after it ends.
        </Text>
      </View>

      {/* ══ Instant hand-off ══
           createTrip is a callable: a cold function in asia-south1 can take a
           couple of seconds to answer, and for all of that time the rider was
           left looking at the same sheet with a button that said "Booking…".
           It read as a dead tap, and riders pressed it again. This covers the
           screen the moment the press lands — before the network is touched —
           so the ride visibly starts immediately and the real trip screen
           replaces it as soon as the id comes back. ══ */}
      {loading ? (
        <View style={[styles.bookingOverlay, { paddingBottom: insets.bottom }]} pointerEvents="auto">
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={styles.bookingOverlayTitle}>Requesting your ride…</Text>
          <Text style={styles.bookingOverlayRoute} numberOfLines={2}>
            {(pickup.trim() || currentAddress || 'Current location')} → {dropoff.trim() || 'Destination'}
          </Text>
          <View style={styles.bookingOverlayFareRow}>
            <Text style={styles.bookingOverlayFare}>PKR {fare}</Text>
            <Text style={styles.bookingOverlayFareUnit}>
              {mode === 'pool' ? 'shared · drops as riders join' : 'solo'}
            </Text>
          </View>
          <Text style={styles.bookingOverlaySub}>
            {"Telling nearby drivers — they'll offer in a moment."}
          </Text>
        </View>
      ) : null}

      {/* Schedule-ride modal */}
      <Modal visible={scheduleOpen} transparent animationType="slide" onRequestClose={() => setScheduleOpen(false)}>
        <View style={styles.schedOverlay}>
          <View style={[styles.schedBox, { paddingBottom: 24 + insets.bottom }]}>
            <View style={styles.schedTitleRow}>
              <CalendarIcon size={20} color={colors.primary} accent={colors.primary} />
              <Text style={styles.schedTitle}>Schedule this ride</Text>
            </View>
            <Text style={styles.schedSub}>
              {`${(pickup.trim() || currentAddress || 'Current location')} → ${dropoff.trim() || 'Destination'}`}
            </Text>
            <Text style={styles.schedSub}>
              {RIDE_TYPE_LABELS[rideType]} · PKR {fare} ·{' '}
              {paymentMethods.map((m) => PAYMENT_METHOD_LABELS[m]).join(' / ') || 'No payment method'}
            </Text>

            <Text style={styles.schedLabel}>REPEAT ON</Text>
            <View style={styles.schedDaysRow}>
              {([['mon', 'M'], ['tue', 'T'], ['wed', 'W'], ['thu', 'T'], ['fri', 'F'], ['sat', 'S'], ['sun', 'S']] as [CommuteDay, string][]).map(([day, letter], i) => {
                const on = schedDays.includes(day);
                return (
                  <Pressable
                    key={`${day}-${i}`}
                    style={[styles.schedDayChip, on && styles.schedDayChipOn]}
                    onPress={() => toggleSchedDay(day)}
                  >
                    <Text style={[styles.schedDayText, on && styles.schedDayTextOn]}>{letter}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.schedLabel}>PICKUP TIME</Text>
            <View style={styles.schedTimeRow}>
              <View style={styles.schedTimeStepper}>
                <Pressable style={styles.schedTimeBtn} onPress={() => setSchedHour(h => (h + 23) % 24)}>
                  <Text style={styles.schedTimeBtnText}>−</Text>
                </Pressable>
                <Text style={styles.schedTimeVal}>{String(schedHour).padStart(2, '0')}</Text>
                <Pressable style={styles.schedTimeBtn} onPress={() => setSchedHour(h => (h + 1) % 24)}>
                  <Text style={styles.schedTimeBtnText}>+</Text>
                </Pressable>
              </View>
              <Text style={styles.schedTimeColon}>:</Text>
              <View style={styles.schedTimeStepper}>
                <Pressable style={styles.schedTimeBtn} onPress={() => setSchedMin(m => (m + 45) % 60)}>
                  <Text style={styles.schedTimeBtnText}>−</Text>
                </Pressable>
                <Text style={styles.schedTimeVal}>{String(schedMin).padStart(2, '0')}</Text>
                <Pressable style={styles.schedTimeBtn} onPress={() => setSchedMin(m => (m + 15) % 60)}>
                  <Text style={styles.schedTimeBtnText}>+</Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.schedActions}>
              <Pressable style={styles.schedCancelBtn} onPress={() => setScheduleOpen(false)}>
                <Text style={styles.schedCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.schedSaveBtn, schedSaving && { opacity: 0.6 }]}
                onPress={saveSchedule}
                disabled={schedSaving}
              >
                <Text style={styles.schedSaveText}>{schedSaving ? 'Saving…' : 'Save schedule'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Ride history — full past-trip list, opened from the header chip */}
      <Modal
        visible={historyOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setHistoryOpen(false)}
      >
        <View style={styles.historyOverlay}>
          <View style={styles.historySheet}>
            <View style={styles.historyGrabber} />
            <View style={styles.historyHeaderRow}>
              <Text style={styles.historyHeaderTitle}>Your ride history</Text>
              <Pressable onPress={() => setHistoryOpen(false)} hitSlop={12}>
                <Text style={styles.historyClose}>✕</Text>
              </Pressable>
            </View>

            {historyRows.length > 0 ? (
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 8 }}>
                {historyRows.map((h) => (
                  <Pressable
                    key={h.id}
                    style={styles.historyRow}
                    onPress={() => {
                      setHistoryOpen(false);
                      selectLocation({ address: h.address, lat: h.lat, lng: h.lng });
                    }}
                  >
                    <View style={styles.historyIconCircle}>
                      <ClockIcon size={15} color={colors.muted} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.historyRowName} numberOfLines={1}>{h.address}</Text>
                      <Text style={styles.historyRowMeta} numberOfLines={1}>
                        {h.date}{h.fare ? ` · PKR ${h.fare}` : ''}{h.pool ? ' · Shared' : ''}
                      </Text>
                    </View>
                    <Text style={styles.historyGo}>↺</Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : (
              <View style={styles.historyEmpty}>
                <Text style={styles.historyEmptyText}>
                  No past trips yet. Book your first ride to see it here.
                </Text>
              </View>
            )}

            <Pressable
              style={styles.historyAllLink}
              onPress={() => {
                setHistoryOpen(false);
                router.push('/passenger/activity');
              }}
            >
              <Text style={styles.historyAllLinkText}>View full request history →</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* "Who will you share with?" — asked before a shared seat is priced,
          never after. Dismissing it without answering drops this booking to
          Solo rather than quietly booking a shared ride on a preference the
          rider has not given; the Sharing card is one tap away either way. */}
      <ShareGenderSheet
        open={genderGateOpen}
        onClose={(chosen) => {
          setGenderGateOpen(false);
          if (!chosen) setMode('solo');
        }}
        onChosen={() => {
          setMode('pool');
          if (rideType === 'bike') selectRide('mini');
        }}
        reason={'One question before a shared seat. It decides which shared cars you are offered '
          + 'and who can sit beside you — riding solo is never affected.'}
      />
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.background,
  },

  /* A live ride, surfaced before the rider spends effort on one they cannot book. */
  activeTripBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 20,
    marginBottom: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: colors.glassLime,
    borderWidth: 1.5,
    borderColor: colors.primary,
  },
  activeTripDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.primary,
  },
  activeTripBannerTitle: {
    fontSize: 13.5,
    fontWeight: '900',
    color: colors.text,
  },
  activeTripBannerSub: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.muted,
    marginTop: 2,
  },
  activeTripBannerGo: {
    fontSize: 18,
    fontWeight: '900',
    color: colors.primary,
  },

  /* ════════ Stage 1 — route entry ════════ */
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: '900',
    color: colors.text,
    letterSpacing: -0.3,
  },
  /** "Where to?" and the mic, on one line. */
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  titleMic: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(204,255,0,0.35)',
    backgroundColor: 'rgba(204,255,0,0.10)',
  },
  titleMicOn: { backgroundColor: 'rgba(204,255,0,0.22)' },
  titleMicTxt: { fontSize: 11, fontWeight: '800', color: colors.primary },
  headerSub: {
    fontSize: 12,
    color: colors.muted,
    marginTop: 3,
    fontWeight: '600',
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.glassChip,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeTxt: {
    fontSize: 16,
    color: '#c9cfcc',
  },
  routeInputsCard: {
    backgroundColor: colors.surface,
    marginHorizontal: 16,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 6,
  },
  inputRowActive: {
    backgroundColor: 'rgba(204,255,0,0.06)',
    borderWidth: 1.2,
    borderColor: colors.glassLimeBorder,
    borderRadius: 14,
    paddingHorizontal: 10,
    marginHorizontal: -10,
  },
  inputIconWrap: {
    width: 22,
    alignItems: 'center',
  },
  inputLabel: {
    fontSize: 9,
    fontWeight: '800',
    color: colors.muted,
    letterSpacing: 1,
  },
  /* ── Pickup: device-location state next to the label ── */
  pickupLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  pickupStatus: {
    fontSize: 9,
    fontWeight: '700',
    color: colors.muted,
    letterSpacing: 0.3,
  },
  pickupStatusOn: {
    fontSize: 9,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 0.3,
  },
  useLocBtn: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.glassLimeBorder,
    backgroundColor: colors.glassLime,
    paddingHorizontal: 9,
    paddingVertical: 5,
    marginLeft: 6,
  },
  useLocBtnText: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.primary,
  },
  textInput: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
    height: 26,
    padding: 0,
  },
  railLegRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  railLeg: {
    width: 0,
    height: 16,
    marginLeft: 10,
    borderLeftWidth: 1.6,
    borderColor: 'rgba(255,255,255,0.28)',
    borderStyle: 'dashed',
  },
  inputDivider: {
    flex: 1,
    height: 1,
    backgroundColor: colors.border,
    marginLeft: 22,
  },
  clearBtn: {
    padding: 6,
  },
  clearTxt: {
    color: colors.muted,
    fontSize: 14,
  },
  resultsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginTop: 18,
    marginBottom: 6,
  },
  sectionHeader: {
    color: colors.muted,
    fontWeight: '800',
    fontSize: 11,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  resultsScroll: {
    flex: 1,
    paddingHorizontal: 16,
  },
  resultItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.07)',
    gap: 12,
  },
  resultIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.glassChip,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultMeta: {
    flex: 1,
    gap: 2,
  },
  resultName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  resultAddress: {
    fontSize: 12,
    color: colors.muted,
  },
  resultGo: {
    fontSize: 14,
    color: colors.primary,
    fontWeight: '800',
  },

  /* ── History chip (right corner of the "Recent destinations" header) ── */
  historyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(204,255,0,0.10)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  historyChipText: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 0.3,
  },

  /* ── History modal ── */
  historyOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  historySheet: {
    maxHeight: '78%',
    backgroundColor: colors.glassPanel,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    borderColor: colors.glassStrong,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 24,
  },
  historyGrabber: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignSelf: 'center',
    marginBottom: 12,
  },
  historyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  historyHeaderTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: colors.text,
  },
  historyClose: {
    fontSize: 18,
    color: colors.muted,
    fontWeight: '700',
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  historyIconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(204,255,0,0.10)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyRowName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  historyRowMeta: {
    fontSize: 11,
    color: colors.muted,
    marginTop: 2,
  },
  historyGo: { fontSize: 15, color: colors.primary, fontWeight: '800' },
  historyEmpty: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  historyEmptyText: {
    fontSize: 13,
    color: colors.muted,
    textAlign: 'center',
    lineHeight: 19,
    paddingHorizontal: 20,
  },
  historyAllLink: {
    marginTop: 14,
    alignItems: 'center',
    paddingVertical: 10,
  },
  historyAllLinkText: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.primary,
  },
  emptyResults: {
    paddingHorizontal: 4,
    paddingVertical: 20,
    gap: 14,
  },
  emptyResultsText: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
  },
  useTypedBtn: {
    alignSelf: 'flex-start',
    backgroundColor: colors.glassLime,
    borderWidth: 1,
    borderColor: colors.glassLimeBorder,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  useTypedBtnText: {
    color: colors.primary,
    fontWeight: '800',
    fontSize: 14,
  },

  /* ════════ Shared map + floating header ════════ */
  mapContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: '42%',
    backgroundColor: '#151b22',
  },
  floatingHeaderArea: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  /* Left rail under the route summary. Left-aligned so it sits clear of the
     road line, which runs from the pickup pin down toward the sheet. */
  marketSlot: {
    alignSelf: 'flex-start',
    paddingLeft: 14,
    paddingTop: 10,
  },
  floatingHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  floatingBackBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(16,19,18,0.88)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  floatingBackTxt: {
    color: colors.text,
    fontSize: 19,
    fontWeight: 'bold',
  },
  floatingRouteCard: {
    flex: 1,
    backgroundColor: 'rgba(16,19,18,0.92)',
    borderRadius: 16,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 6,
  },
  floatingRoutePoint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  floatingRouteText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  floatingRouteDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.10)',
    marginLeft: 22,
  },
  /* ════════ Stage 2 — the one booking sheet ════════ */
  /* Height is the rider's, via DraggableSheet — this only skins the surface. */
  rideSheet: {
    backgroundColor: RIDE_SHEET_BG,
  },
  rideScroll: {
    flex: 1,
  },
  rideScrollBody: {
    paddingHorizontal: 18,
    gap: 10,
  },
  /* Numbered so the sheet reads as a short list of steps rather than a wall of
     controls — a first-time rider can see there are only three of them. */
  stepLabel: {
    fontSize: 10.5,
    fontWeight: '900',
    color: colors.muted,
    letterSpacing: 1.1,
    marginTop: 4,
  },

  /* ── Pool vs Solo, side by side. Both show the same price because both COST
       the same until a rider actually joins a pool. ── */
  pickRow: {
    flexDirection: 'row',
    gap: 8,
  },
  pickCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: colors.border,
    padding: 10,
    gap: 2,
  },
  pickCardOn: {
    backgroundColor: colors.glassLime,
    borderColor: colors.primary,
  },
  pickCardPressed: { opacity: 0.8 },
  pickHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pickTitle: {
    fontSize: 14,
    fontWeight: '900',
    color: colors.text,
  },
  pickTick: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickTickTxt: {
    fontSize: 10,
    fontWeight: '900',
    color: '#0b0d0c',
  },
  pickPrice: {
    fontSize: 18,
    fontWeight: '900',
    color: colors.text,
    letterSpacing: -0.4,
  },
  pickSub: {
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: '600',
    color: '#a9b0ad',
  },

  /* Collapsed stand-in for the pool search when nothing is going the rider's
     way — one line instead of a header, five chips and an empty state. */
  widenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  widenText: {
    flex: 1,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: '600',
    color: colors.muted,
  },

  /* ── The fold that keeps this screen simple ── */
  moreToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 2,
  },
  moreToggleText: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.text,
  },
  moreChevron: {
    fontSize: 15,
    fontWeight: '900',
    color: colors.muted,
  },
  moreBody: {
    gap: 8,
  },

  /* ── "Rides going your way" — pool matches on this route ── */
  poolFindRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 4,
  },
  poolFindText: {
    fontSize: 12,
    color: colors.muted,
    fontWeight: '600',
  },
  goingYourWayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginBottom: -4,
  },
  goingYourWayLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 0.9,
  },
  goingYourWayCount: {
    minWidth: 18,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 9,
    backgroundColor: colors.glassLime,
    alignItems: 'center',
  },
  goingYourWayCountText: {
    fontSize: 10,
    fontWeight: '900',
    color: colors.primary,
  },
  radiusHint: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  radiusRow: {
    flexDirection: 'row',
    gap: 7,
    paddingRight: 4,
  },
  radiusChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  radiusChipOn: {
    backgroundColor: colors.glassLime,
    borderColor: colors.glassLimeBorder,
  },
  radiusChipText: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.muted,
  },
  radiusChipTextOn: { color: colors.primary },
  noMatchHint: {
    fontSize: 12,
    color: colors.muted,
    lineHeight: 17,
    fontWeight: '600',
  },
  matchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.glassLimeBorder,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  matchIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.glassLime,
    alignItems: 'center',
    justifyContent: 'center',
  },
  matchDest: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  matchMeta: {
    fontSize: 11,
    color: colors.muted,
    fontWeight: '600',
    marginTop: 2,
  },
  matchGender: {
    fontSize: 11,
    color: colors.primary,
    fontWeight: '800',
    marginTop: 2,
  },
  // The line that makes a listed pool read as a car rather than a wish: it
  // names the driver who has already agreed to carry it.
  matchDriver: {
    fontSize: 10.5,
    color: colors.muted,
    fontWeight: '700',
    marginTop: 2,
  },
  matchFare: {
    fontSize: 14,
    fontWeight: '900',
    color: colors.text,
  },
  matchJoin: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.primary,
    marginTop: 1,
  },
  saveBadge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.primary,
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1,
    marginTop: 2,
    flexShrink: 1, // never push the POOL eyebrow off a narrow card
  },
  saveBadgeText: {
    fontSize: 8.5,
    fontWeight: '900',
    color: '#0b0d0c',
    letterSpacing: 0.6,
  },

  /* ════════ Ride options — vehicle, fare, pool detail ════════ */

  // Vehicle carousel
  vehicleRow: {
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 5,
  },
  vehicleCard: {
    width: 110,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: colors.border,
    padding: 10,
    gap: 1,
  },
  vehicleCardActive: {
    backgroundColor: colors.glassLime,
    borderColor: colors.primary,
  },
  vehicleIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  vehicleIconWrapActive: {
    backgroundColor: 'rgba(204,255,0,0.12)',
  },
  vehicleName: {
    fontSize: 12.5,
    fontWeight: '900',
    color: colors.text,
  },
  vehicleDesc: {
    fontSize: 9,
    color: colors.muted,
    fontWeight: '600',
  },
  vehiclePrice: {
    fontSize: 12.5,
    fontWeight: '900',
    color: '#e6eae8',
    marginTop: 2,
  },
  vehicleSeats: {
    fontSize: 9,
    color: colors.muted,
    fontWeight: '700',
  },

  // Fare offer card
  fareCard: {
    marginHorizontal: 20,
    marginTop: 8,
    backgroundColor: colors.glassLime,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.glassLimeBorder,
    paddingVertical: 12,
    paddingHorizontal: 14,
    gap: 6,
  },
  fareStepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stepperCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperText: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
  },
  fareInputRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  fareInputPrefix: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.muted,
  },
  fareInput: {
    fontSize: 30,
    fontWeight: '900',
    color: colors.text,
    padding: 0,
    minWidth: 70,
    textAlign: 'center',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(204,255,0,0.4)',
  },
  stepperLabel: {
    fontSize: 10,
    color: colors.muted,
    fontWeight: '600',
    marginTop: 2,
  },
  fareRangeHint: {
    color: '#8cc840',
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'center',
  },

  /* ── The shared ride's one fare ──
     Deliberately not stepper-shaped. The solo card is built around a control
     the rider operates; this one is built around a number they are being told,
     and it should not look like something that can be nudged. ── */
  fixedFareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  fixedFareAmount: {
    fontSize: 30,
    fontWeight: '900',
    color: colors.primary,
    letterSpacing: -0.5,
  },
  fixedFareNote: {
    fontSize: 11,
    fontWeight: '700',
    color: '#8cc840',
    marginTop: 2,
  },
  fixedFareLock: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  fixedFareLockTxt: {
    fontSize: 15,
    fontWeight: '900',
    color: '#0b0f0c',
  },

  /* Where the saving actually comes from: the car filling up, not a haggle. */
  seatLadder: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 4,
  },
  seatRung: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.glassLimeBorder,
  },
  seatRungNow: {
    borderColor: colors.primary,
    backgroundColor: colors.glassLime,
  },
  seatRungWho: {
    fontSize: 9,
    fontWeight: '800',
    color: colors.muted,
    letterSpacing: 0.2,
  },
  seatRungWhoNow: { color: colors.primary },
  seatRungAmount: {
    fontSize: 13,
    fontWeight: '900',
    color: colors.text,
    marginTop: 1,
  },
  seatRungAmountNow: { color: colors.primary },

  /* ── "Which gender is this ride for?" ── sharing only; see the note at
     its usage. The control draws itself (BookingForPicker); this only gives it
     the same 20px gutter every other block on this full-bleed sheet takes. */
  forWhoWrap: {
    marginHorizontal: 20,
    marginTop: 8,
  },
  sectionLabel: {
    fontSize: 10.5,
    fontWeight: '800',
    color: colors.muted,
    letterSpacing: 1,
    marginTop: 16,
    marginBottom: 8,
    paddingHorizontal: 20,
  },

  poolTierTable: {
    marginHorizontal: 20,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 2,
  },
  poolTierRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  poolTierLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  poolTierRiders: {
    fontSize: 13,
    fontWeight: '700',
    color: '#d8dcda',
  },
  /* The "just you" row is the DEFAULT outcome, not a footnote — it is tinted
     and labelled so it can't be skimmed past on the way to the cheapest row. */
  poolTierRowNow: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 10,
    marginVertical: 2,
    paddingHorizontal: 8,
  },
  poolTierRidersNow: { color: colors.text, fontWeight: '800' },
  poolTierNowBadge: {
    borderRadius: 8,
    paddingVertical: 3,
    paddingHorizontal: 6,
    backgroundColor: 'rgba(255,255,255,0.10)',
  },
  poolTierNowText: {
    fontSize: 9,
    fontWeight: '900',
    color: '#d8dcda',
    letterSpacing: 0.3,
  },
  /* Full fare — the amount actually charged when nobody joins, so it reads as
     loud as the discounted rows below it rather than greyed out. */
  poolTierFareSolo: {
    fontSize: 13,
    fontWeight: '900',
    color: colors.text,
    marginRight: 12,
  },
  poolTierFare: {
    fontSize: 13,
    fontWeight: '900',
    color: colors.text,
    marginRight: 12,
  },
  poolTierSavingBadge: {
    width: 48,
    borderRadius: 8,
    paddingVertical: 3,
    backgroundColor: 'rgba(255,255,255,0.07)',
    alignItems: 'center',
  },
  poolTierSavingBest: {
    backgroundColor: colors.glassLime,
    borderWidth: 1,
    borderColor: colors.glassLimeBorder,
  },
  poolTierSavingText: {
    fontSize: 11,
    fontWeight: '900',
    color: '#c9cfcc',
  },

  // Pool visibility
  visRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 20,
  },
  visOpt: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: colors.border,
    padding: 12,
    gap: 4,
  },
  visOptActive: {
    borderColor: colors.primary,
    backgroundColor: colors.glassLime,
  },
  visOptTitle: {
    fontSize: 13,
    fontWeight: '900',
    color: colors.text,
  },
  visOptSub: {
    fontSize: 10,
    color: colors.muted,
    fontWeight: '600',
    lineHeight: 14,
  },
  poolShareHint: {
    fontSize: 11,
    color: '#6b7280',
    lineHeight: 16,
    marginTop: 8,
    paddingHorizontal: 20,
  },
  poolCodeRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    paddingHorizontal: 20,
  },
  poolCodeInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
  },
  poolCodeInput: {
    flex: 1,
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 1,
    padding: 0,
  },
  poolCodeGoBtn: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: colors.glassLime,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  poolCodeGoTxt: {
    fontSize: 13,
    fontWeight: '900',
    color: colors.primary,
  },

  // Schedule (solo)
  scheduleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    marginTop: 12,
    marginHorizontal: 20,
  },
  scheduleIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: colors.glassLime,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scheduleCardTitle: { fontSize: 14, fontWeight: '800', color: colors.text },
  scheduleCardSub: { fontSize: 11, color: colors.muted, marginTop: 2, lineHeight: 15 },
  scheduleCardChevron: { fontSize: 20, color: colors.muted },
  scheduleManageLink: { alignItems: 'center', paddingVertical: 8 },
  scheduleManageText: { fontSize: 12, fontWeight: '700', color: colors.primary },

  taxNoticeText: {
    fontSize: 10.5,
    color: '#6b7280',
    textAlign: 'center',
    marginTop: 12,
    paddingHorizontal: 20,
  },

  /* ── How you will pay. A wrapping row of toggles rather than a segmented
       control, because more than one of them can be on at once. ── */
  payRow: { position: 'relative' },
  payWrap: {
    flexDirection: 'row',
    gap: 8,
    paddingRight: 20,
  },
  payChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    height: 42,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  payChipOn: {
    backgroundColor: colors.glassLime,
    borderColor: colors.primary,
  },
  payChipOff: { opacity: 0.5 },
  payChipTxt: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.muted,
  },
  payChipTxtOn: { color: colors.primary },
  payChipTick: {
    fontSize: 12,
    fontWeight: '900',
    color: colors.primary,
  },
  payWarn: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.danger,
    lineHeight: 16,
  },
  optionTogglesRow: {
    flexDirection: 'row',
    gap: 8,
  },
  optionToggle: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  optionToggleLabel: {
    flex: 1,
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
  },
  toggleSwitchSmall: {
    width: 34,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.15)',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  toggleSwitchKnobSmall: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#ffffff',
  },
  toggleKnobOn: {
    alignSelf: 'flex-end',
    backgroundColor: '#0b0d0c',
  },
  locHint: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  errorText: {
    color: colors.danger,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },


  /* ══ The pinned Book bar ══
     Deliberately NOT a child of the sheet. The sheet is as tall as its tallest
     snap point and slides down to shrink, so anything below its scroll area
     ends up off the bottom of the screen — which is exactly how the old
     "Find Driver" button became unreachable. This sits on the screen itself. */
  ctaBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 20,
    paddingHorizontal: 18,
    paddingTop: 12,
    gap: 8,
    backgroundColor: 'rgba(9,11,10,0.98)',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.10)',
  },
  bookButton: {
    // No `flex: 1` here — a standalone child of a column collapses to zero
    // height with flexBasis:0, which would make the primary CTA invisible.
    alignSelf: 'stretch',
    height: 56,
    borderRadius: 16,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bookButtonText: {
    color: '#0b0d0c',
    fontSize: 17,
    fontWeight: '900',
    letterSpacing: 0.2,
  },
  bookingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 40,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 10,
  },
  bookingOverlayTitle: {
    fontSize: 20,
    fontWeight: '900',
    color: colors.text,
    marginTop: 6,
  },
  bookingOverlayRoute: {
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '700',
    color: colors.muted,
    textAlign: 'center',
  },
  bookingOverlayFareRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 4,
  },
  bookingOverlayFare: {
    fontSize: 26,
    fontWeight: '900',
    color: colors.primary,
    letterSpacing: -0.5,
  },
  bookingOverlayFareUnit: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
  },
  bookingOverlaySub: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#8f9694',
    textAlign: 'center',
    marginTop: 2,
  },
  bookCaption: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '700',
    color: '#8cc840',
    textAlign: 'center',
  },

  // Schedule-ride modal
  schedOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  schedBox: { backgroundColor: '#151816', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, gap: 10 },
  schedTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  schedTitle: { fontSize: 18, fontWeight: '900', color: colors.text },
  schedSub: { fontSize: 12, color: colors.muted },
  schedLabel: { fontSize: 11, fontWeight: '800', color: colors.muted, letterSpacing: 0.6, marginTop: 8 },
  schedDaysRow: { flexDirection: 'row', gap: 8 },
  schedDayChip: { width: 38, height: 38, borderRadius: 19, borderWidth: 1.5, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
  schedDayChipOn: { borderColor: colors.primary, backgroundColor: `${colors.primary}20` },
  schedDayText: { fontSize: 13, fontWeight: '800', color: colors.muted },
  schedDayTextOn: { color: colors.primary },
  schedTimeRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  schedTimeStepper: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.background, borderRadius: 12, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 8, paddingVertical: 6 },
  schedTimeBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  schedTimeBtnText: { fontSize: 16, fontWeight: '900', color: colors.primary },
  schedTimeVal: { fontSize: 20, fontWeight: '900', color: colors.text, minWidth: 34, textAlign: 'center' },
  schedTimeColon: { fontSize: 20, fontWeight: '900', color: colors.text },
  schedActions: { flexDirection: 'row', gap: 12, marginTop: 12 },
  schedCancelBtn: { flex: 1, height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  schedCancelText: { fontSize: 14, fontWeight: '700', color: colors.muted },
  schedSaveBtn: { flex: 1, height: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  schedSaveText: { fontSize: 14, fontWeight: '900', color: '#000' },
}));
