/**
 * "Tap me!" — the pointer that teaches one control, once.
 *
 * It sits in the layout beside the thing it is talking about rather than
 * floating over a measured target: a spotlight that has to find a button's
 * coordinates breaks the moment a list is one row longer, and this cannot. An
 * arrow inside the bubble is what does the pointing — a nib on the edge needs
 * a corner of the bubble's own border erased behind it, which neither Android
 * nor react-native-web will reliably do, and a half-hidden one reads as a
 * floating diamond.
 *
 * Each tip knows its own id, asks `tour.ts` whether it has already been read,
 * and writes itself off when the customer taps it. A screen can therefore
 * scatter these freely: on the fiftieth launch they are all gone and the layout
 * is exactly what it would have been without them.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';

import { tipDone, tipPending } from '../tour';
import { C, R } from '../theme';
import { ArrowUpIcon, CloseIcon } from './Icons';

/** Where the thing being pointed at is, relative to the bubble. */
export type Point = 'up' | 'up-left' | 'up-right' | 'down' | 'down-left' | 'down-right' | 'none';

/** How far to turn the arrow so it points that way. */
const TURN: Record<Point, string> = {
  up: '0deg',
  'up-left': '-45deg',
  'up-right': '45deg',
  down: '180deg',
  'down-left': '-135deg',
  'down-right': '135deg',
  none: '0deg',
};

export default function Tip({
  id,
  text,
  point = 'up',
  style,
}: {
  /** Unique and stable: it is what gets written down as read. */
  id: string;
  text: string;
  point?: Point;
  style?: object;
}) {
  // Decided at mount, so dismissing a tip does not re-ask mid-animation.
  const [live, setLive] = useState(() => tipPending(id));
  const pulse = useRef(new Animated.Value(0)).current;
  const out = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!live) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [live, pulse]);

  if (!live) return null;

  const dismiss = () => {
    tipDone(id);
    Animated.timing(out, { toValue: 0, duration: 180, easing: Easing.in(Easing.quad), useNativeDriver: true }).start(
      ({ finished }) => finished && setLive(false),
    );
  };

  const breathe = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.015] });
  // The arrow nudges the way it points, which is what catches the eye.
  const nudge = pulse.interpolate({ inputRange: [0, 1], outputRange: [2, -2] });

  return (
    <Animated.View style={[st.wrap, style, { opacity: out, transform: [{ scale: breathe }] }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Got it: ${text}`}
        onPress={dismiss}
        style={({ pressed }) => [st.bubble, pressed && { opacity: 0.8 }]}
      >
        {point === 'none' ? null : (
          <Animated.View style={[st.arrow, { transform: [{ translateY: nudge }, { rotate: TURN[point] }] }]}>
            <ArrowUpIcon size={16} color={C.lime} />
          </Animated.View>
        )}
        <Text style={st.text}>{text}</Text>
        <View style={st.close}>
          <CloseIcon size={12} color={C.lime} />
        </View>
      </Pressable>
    </Animated.View>
  );
}

const st = StyleSheet.create({
  wrap: { alignSelf: 'stretch', marginBottom: 10 },

  bubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: R.md,
    borderWidth: 1,
    borderColor: 'rgba(195,255,55,0.55)',
    backgroundColor: 'rgba(195,255,55,0.12)',
    paddingVertical: 10,
    paddingHorizontal: 13,
  },
  text: { color: C.text, flex: 1, fontSize: 12.5, fontWeight: '700', lineHeight: 17.5 },
  close: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.25)',
  },

  arrow: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.22)',
  },
});
