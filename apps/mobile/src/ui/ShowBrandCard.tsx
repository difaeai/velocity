import { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { colors } from '../config';
import { themed } from '../theme';
import { ArrowIcon } from './ServiceIcons';
import { AD_PRICE_DEFAULTS } from '../lib/adPricing';
import { formatPKR } from './partner';

/**
 * Home-screen entry point for "Show Your Brand" — Find my Customers, sold to
 * the person who owns a shop rather than to the person who wants a job.
 *
 * It took the slot Earn with Velocity had (owner, 2026-12-03) and keeps that
 * card's visual family deliberately — shimmer sweep, animated arrow, lime
 * accents, one framed number — because the slot is the same promise to the same
 * thumb: something you can do with this app besides ride in a car.
 *
 * What it leads with is reach, not salary. The art is a signboard with rings
 * going out from it: a brand, and the neighbourhood it is being shown to. The
 * number underneath is the day rate, which is the whole pitch — three hundred
 * rupees is a price a shopkeeper can say yes to standing in their own doorway.
 *
 * The price is this build's own ladder (src/lib/adPricing) rather than a
 * fetched one: a card on the home screen must paint on the first frame, and
 * the screen it opens re-prices everything from the server anyway. A reprice
 * that the server knows about shows up there, one tap later.
 */
export function ShowBrandCard({ onPress }: { onPress: () => void }) {
  const ring1 = useRef(new Animated.Value(0)).current;
  const ring2 = useRef(new Animated.Value(0)).current;
  const sign = useRef(new Animated.Value(0)).current;
  const arrow = useRef(new Animated.Value(0)).current;
  const shimmer = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    // Rings leaving the signboard: the offer going out across the area. The
    // second starts halfway through the first, so there is always one in flight.
    const ping = (val: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, {
            toValue: 1,
            duration: 1800,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(val, { toValue: 0, duration: 0, useNativeDriver: true }),
        ]),
      );
    // The board gives a small nod, like a sign catching the eye.
    const signLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(sign, { toValue: -4, duration: 480, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(sign, { toValue: 0, duration: 480, easing: Easing.bounce, useNativeDriver: true }),
        Animated.delay(1800),
      ]),
    );
    const arrowLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(arrow, { toValue: 6, duration: 500, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(arrow, { toValue: 0, duration: 500, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.delay(700),
      ]),
    );
    const shimmerLoop = Animated.loop(
      Animated.sequence([
        Animated.delay(2000),
        Animated.timing(shimmer, { toValue: 1, duration: 1100, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.timing(shimmer, { toValue: 0, duration: 0, useNativeDriver: true }),
      ]),
    );

    const loops = [ping(ring1, 0), ping(ring2, 900), signLoop, arrowLoop, shimmerLoop];
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [ring1, ring2, sign, arrow, shimmer]);

  const ringStyle = (val: Animated.Value) => ({
    transform: [{ scale: val.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1.9] }) }],
    opacity: val.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.5, 0] }),
  });
  const shimmerX = shimmer.interpolate({ inputRange: [0, 1], outputRange: [-240, 240] });

  return (
    <Pressable style={styles.card} onPress={onPress}>
      <Animated.View
        pointerEvents="none"
        style={[styles.shimmer, { transform: [{ rotate: '12deg' }, { translateX: shimmerX }] }]}
      />

      {/* A signboard, and the area it reaches. */}
      <View style={styles.artWrap}>
        <Animated.View style={[styles.ring, ringStyle(ring1)]} />
        <Animated.View style={[styles.ring, ringStyle(ring2)]} />
        <Animated.View style={[styles.sign, { transform: [{ translateY: sign }] }]}>
          <View style={styles.signLineLong} />
          <View style={styles.signLineShort} />
        </Animated.View>
        <View style={styles.signPost} />
      </View>

      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>Show Your Brand</Text>
          <View style={styles.newPill}>
            <Text style={styles.newPillText}>NEW</Text>
          </View>
        </View>

        <View style={styles.moneyBlock}>
          <Text style={styles.moneyLabel}>FROM</Text>
          <View style={styles.moneyRow}>
            <Text style={styles.moneyValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
              {formatPKR(AD_PRICE_DEFAULTS.basePkr)}
            </Text>
            <Text style={styles.moneyPer}>/day</Text>
          </View>
        </View>

        <Text style={styles.sub}>
          Show your brand to everyone that travels on Velocity Rides. Your brand will be visible
          to every rider around your shop — on their phone, before they arrive.
        </Text>
        <Text style={styles.fine}>
          You pick the kilometres around your door. Everyone inside gets your offer.
        </Text>

        <View style={styles.chipsRow}>
          <View style={styles.chip}>
            <Text style={styles.chipText}>Any radius</Text>
          </View>
          <View style={[styles.chip, styles.chipSolid]}>
            <Text style={styles.chipSolidText}>Find my Customers</Text>
          </View>
        </View>
      </View>

      {/* Drawn, not typed: the text arrow renders as "ʼn" on some handsets. */}
      <Animated.View style={{ transform: [{ translateX: arrow }] }}>
        <ArrowIcon size={22} color={colors.primary} />
      </Animated.View>
    </Pressable>
  );
}

const styles = themed(() => StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#111a04',
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: '#ccff0040',
    padding: 16,
    gap: 12,
    overflow: 'hidden',
  },
  shimmer: {
    position: 'absolute',
    top: -60,
    bottom: -60,
    width: 70,
    backgroundColor: '#ccff0022',
  },

  artWrap: { width: 62, height: 56, alignItems: 'center', justifyContent: 'center' },
  ring: {
    position: 'absolute',
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 2,
    borderColor: colors.primary,
  },
  sign: {
    width: 38,
    height: 26,
    borderRadius: 6,
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: '#eaffa3',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    marginBottom: 8,
  },
  // Two bars, not a word: a sign that reads "YOUR BRAND" in 6pt is a smudge,
  // and any real word here would be somebody's actual brand.
  signLineLong: { width: 22, height: 3, borderRadius: 2, backgroundColor: '#0b0d0c' },
  signLineShort: { width: 13, height: 3, borderRadius: 2, backgroundColor: '#0b0d0c88' },
  signPost: { position: 'absolute', bottom: 8, width: 3, height: 12, backgroundColor: '#ccff0066' },

  body: { flex: 1, gap: 6 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 16, fontWeight: '900', color: colors.primary },
  newPill: {
    backgroundColor: colors.primary,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  newPillText: { fontSize: 9, fontWeight: '900', color: '#0b0d0c', letterSpacing: 0.6 },

  moneyBlock: {
    alignSelf: 'flex-start',
    backgroundColor: '#ccff000f',
    borderWidth: 1,
    borderColor: '#ccff0033',
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginTop: 1,
  },
  moneyLabel: { fontSize: 9, fontWeight: '900', color: '#8fa06a', letterSpacing: 1.1 },
  moneyRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  moneyValue: { fontSize: 22, fontWeight: '900', color: colors.primary, letterSpacing: -0.4 },
  moneyPer: { fontSize: 11, fontWeight: '800', color: '#d3e9a6' },

  sub: { fontSize: 12, color: '#9aa398', lineHeight: 17 },
  fine: { fontSize: 10, color: '#6f7a68', lineHeight: 14 },

  chipsRow: { flexDirection: 'row', gap: 6, marginTop: 2 },
  chip: {
    borderWidth: 1,
    borderColor: '#ccff0045',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  chipText: { fontSize: 10, fontWeight: '800', color: '#d3e9a6' },
  chipSolid: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipSolidText: { fontSize: 10, fontWeight: '900', color: '#0b0d0c' },
}));
