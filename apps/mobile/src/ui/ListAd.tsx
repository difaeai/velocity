import { useWindowDimensions, View } from 'react-native';

import { NativeAdCard, useNativeAd } from '../ads';

/**
 * One native ad card, sized for a list.
 *
 * The same unit the Travel Partner deck uses, in the two lists people scroll
 * without anything at stake: ride history, and the foot of the shared-rides
 * list. It renders nothing at all when there is no fill or the user pays —
 * `useNativeAd` returns null and a list with no ad in it is just a list.
 *
 * WHERE IT GOES MATTERS MORE THAN HOW IT LOOKS
 * In ride history it sits between cards, because tapping a past trip costs
 * nothing. In the shared-rides list it is pinned to the FOOT, never between
 * rows: every row there books a seat, and an ad in that column buys mis-taps
 * on somebody's ride — and accidental clicks are invalid traffic, which is how
 * an AdMob account gets limited.
 */
export function ListAd() {
  const { ad } = useNativeAd();
  const { width } = useWindowDimensions();
  if (!ad) return null;

  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center' }}>
      <NativeAdCard ad={ad} width={width - 32} height={300} />
    </View>
  );
}
