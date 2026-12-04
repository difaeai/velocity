import { Redirect, Stack, usePathname, useSegments } from 'expo-router';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AdBanner } from '../../src/ads';
import { colors } from '../../src/config';
import { useAuth } from '../../src/auth/AuthContext';

/**
 * The two screens under `/passenger/become-driver` that are FOR a signed-out
 * person: the sign-up/sign-in choice, and the phone + OTP that follows it.
 *
 * They live under this layout only because the rest of the driver registration
 * does, and the rest of it genuinely needs a uid — the document uploads write
 * to the signed-in user's storage path. These two come before there is one.
 *
 * Reaching them signed out became possible when "Become Driver" was put on the
 * login screen (owner, 2026-11-17): a driver should be able to say they are a
 * driver on the first screen rather than sign up as a passenger first. Without
 * this allowance the guard below would bounce them straight back to the login
 * screen they just tapped, which is the loop the owner was describing.
 */
const SIGNED_OUT_DRIVER_DOOR = ['account', 'login'];

/**
 * Where "back" lands when there is nothing to go back to (owner, 2026-11-17:
 * leaving the referral-code screen dropped riders into Bikes).
 *
 * The root layout is a `<Slot />`, not a Stack, so a root-level route such as
 * `/referral-code` shares no history with anything under `/passenger`. Pressing
 * back there falls through to this group's ANCHOR — and with no `index.tsx`
 * here and no anchor declared, expo-router picked the first route in the
 * directory, which is how a rider leaving the referral screen ended up looking
 * at bike booking.
 *
 * Naming the anchor fixes it for every screen in the group at once, not just
 * the one that was reported, which is why it is here rather than in a back
 * handler. Home is the only honest answer: it is where a passenger with no
 * history belongs.
 */
export const unstable_settings = { anchor: 'home', initialRouteName: 'home' };

/**
 * The passenger screens that carry a banner — an ALLOWLIST, not a blocklist.
 *
 * Ads belong where somebody is reading or browsing and nothing is at stake. A
 * new screen added to this group therefore ships with NO ads until it is named
 * here, which is the right default: the screens where a banner does damage are
 * the ones nobody thinks about, and a stray tap next to "Confirm" or an ad
 * beside a live ride is how an AdMob account gets limited.
 *
 * Deliberately absent, and why:
 *   home            a map with a draggable sheet over it — a pinned strip
 *                   fights the sheet and the screen is the product
 *   booking · trip · pool-* · intercity-trip · en-route   mid-task, or a ride
 *                   in progress: Google's own guidance forbids both
 *   support-chat · voice      somebody asking for help, or talking to the app
 *   business-ads · offer · offer-query   an advertiser's own money and their
 *                   customers' questions. We are already paid here, by them
 *   ambassador · verify-cnic · become-driver · delete-account   documents,
 *                   bank details and irreversible choices
 *   payment-methods           money being set up
 */
const ADS_ON = [
  '/passenger/activity',
  '/passenger/intercity-activity',
  '/passenger/notifications',
  '/passenger/messages',
  '/passenger/saved-places',
  '/passenger/scheduled-rides',
  '/passenger/suggested-rides',
  '/passenger/daily-routes',
  '/passenger/profile',
  '/passenger/settings',
  '/passenger/fleet',
  '/passenger/wallet',
];

export default function PassengerLayout() {
  const { user, initializing } = useAuth();
  const segments = useSegments();
  const pathname = usePathname();
  if (initializing) return null;

  const atDriverDoor =
    segments.includes('become-driver') &&
    SIGNED_OUT_DRIVER_DOOR.includes(segments[segments.length - 1] ?? '');

  if (!user && !atDriverDoor) return <Redirect href="/auth/sign-in" />;
  // Drivers are welcome here too: anyone signed in can ride as a passenger.
  // (App launch still lands drivers on /driver/home via the root index; the
  // drawer's "Ride as Passenger" / "Driver mode" buttons switch between the
  // two experiences, so nobody ever gets stuck in one.)
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ flex: 1 }}>
        <Stack screenOptions={{ headerShown: false }} />
      </View>
      {/* Pinned below the stack rather than added inside each screen: one
          place to read the policy, and one place to change it. AdBanner takes
          no height until an ad actually loads, so a no-fill leaves no gap. */}
      {ADS_ON.includes(pathname) && (
        <SafeAreaView edges={['bottom']} style={{ backgroundColor: colors.background }}>
          <AdBanner />
        </SafeAreaView>
      )}
    </View>
  );
}
