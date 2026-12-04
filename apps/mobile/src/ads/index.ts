/**
 * Ads — AdMob banners and interstitials.
 *
 * Placements (all gated on useAdsEnabled, so paying users see none of them):
 *
 *   Banner        Travel Partner  → above the tab bar on Feed, Groups and Profile
 *                                   (not Home, which carries the native card),
 *                                   and pinned to the bottom of Matches
 *                 Passenger       → pinned under the stack on the browsing
 *                                   screens listed in app/passenger/_layout
 *                                   (history, notifications, messages, saved
 *                                   places, scheduled, shared rides, routes,
 *                                   profile, settings, my fleet, wallet)
 *                 Driver          → earnings, ride history and wallet only
 *                                   (app/driver/_layout)
 *                 "Where to?"     → below the destination results list
 *   Native        Travel Partner deck → one video card every 4 profiles
 *                 Ride history        → one card after the third trip
 *                 Shared rides        → one card at the FOOT of the list, never
 *                                       between two bookable rows (src/ui/ListAd)
 *   Interstitial  travel-partner-discover → refreshing the swipe deck once it runs dry
 *                 ride-complete           → after the rider sends the driver's
 *                                           rating, never on opening the trip
 *
 * The two layout gates are ALLOWLISTS: a screen added to either group carries
 * no ads until it is named there. The screens left out are named, with why, in
 * those files — live rides, booking, support, documents, money being moved, and
 * an advertiser's own Find-my-Customers screens, where we are already paid.
 *
 * Everything reads its unit IDs from EXPO_PUBLIC_ADMOB_* and falls back to
 * Google's test inventory when unset — see ids.ts.
 *
 * The public surface is deliberately just these. `ids` and `provider`
 * import the native SDK at module scope, and re-exporting them here would drag
 * it into the react-native-web graph through this barrel — which fails the web
 * bundle outright, since the SDK reaches into react-native internals that web
 * does not support. Both stay internal, reached only through AdBanner /
 * useInterstitial / NativeAdCard, each of which has a `.web` stub that renders nothing.
 */
export { AdBanner } from './AdBanner';
export { useInterstitial } from './useInterstitial';
export { NativeAdCard, useNativeAd } from './NativeAdCard';
export { useAdsEnabled } from './useAdsEnabled';
