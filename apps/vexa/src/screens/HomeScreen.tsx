import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useEnter } from '../anim';
import { GoogleMark, InstagramMark, LinkedinMark, MetaMark, TiktokMark, XMark, YoutubeMark } from '../components/BrandMarks';
import Glass from '../components/Glass';
import {
  ActivityIcon,
  BarsIcon,
  BoltIcon,
  ChartUpIcon,
  ChevronRight,
  DocPenIcon,
  MegaphoneIcon,
  RobotIcon,
  SendIcon,
  SparkleIcon,
  UsersIcon,
} from '../components/Icons';
import Tip from '../components/Tip';
import VexaStage from '../components/VexaStage';
import { useDb } from '../store';
import { C, R } from '../theme';

/** A loop of its own length, so no two tiles bob together. */
function useDrift(duration: number) {
  const t = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(t, { toValue: 1, duration, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(t, { toValue: 0, duration, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [t, duration]);

  return t;
}

function Tile({
  icon,
  label,
  style,
  delay,
  drift,
  onPress,
}: {
  icon: React.ReactNode;
  label: string;
  style: object;
  delay: number;
  /** How long this tile takes to bob up and back. */
  drift: number;
  onPress: () => void;
}) {
  const enter = useEnter(delay, { y: 0, scale: 0.78 });
  const t = useDrift(drift);
  const press = useRef(new Animated.Value(0)).current;

  const y = t.interpolate({ inputRange: [0, 1], outputRange: [4, -6] });
  const halo = t.interpolate({ inputRange: [0, 1], outputRange: [0.16, 0.5] });
  const haloScale = t.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.12] });
  const squeeze = press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.93] });

  const to = (v: number) =>
    Animated.spring(press, { toValue: v, useNativeDriver: true, friction: 7, tension: 140 }).start();

  return (
    <Animated.View style={[st.tileWrap, style, enter]}>
      <Animated.View style={{ transform: [{ translateY: y }, { scale: squeeze }] }}>
        <Pressable onPress={onPress} onPressIn={() => to(1)} onPressOut={() => to(0)}>
          <Glass style={st.tile} radius={R.lg} lit>
            <View style={st.tileInner}>
              <View style={st.iconDisc}>
                <Animated.View style={[st.iconHalo, { opacity: halo, transform: [{ scale: haloScale }] }]} />
                {icon}
              </View>
              <Text style={st.tileLabel}>{label}</Text>
            </View>
          </Glass>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

/** The accounts orb: it breathes, and a ring pushes out of it like a signal. */
function Orb({ onPress }: { onPress: () => void }) {
  const t = useDrift(2900);
  const ping = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(ping, { toValue: 1, duration: 2600, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [ping]);

  const y = t.interpolate({ inputRange: [0, 1], outputRange: [5, -5] });
  const ringScale = ping.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1.35] });
  const ringFade = ping.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.45, 0] });

  return (
    <Animated.View style={{ transform: [{ translateY: y }] }}>
      <Animated.View
        pointerEvents="none"
        style={[st.orbPing, { opacity: ringFade, transform: [{ scale: ringScale }] }]}
      />
      <Glass style={st.orb} radius={56} lit onPress={onPress}>
        <View style={st.orbInner}>
          <View style={st.orbRow}>
            <InstagramMark size={19} />
            <GoogleMark size={23} />
            <MetaMark size={21} />
          </View>
          <View style={st.orbRow}>
            <LinkedinMark size={19} />
            <XMark size={19} />
            <YoutubeMark size={19} />
            <TiktokMark size={18} />
          </View>
          <Text style={st.orbLabel}>{'Connected\nAccounts'}</Text>
        </View>
      </Glass>
    </Animated.View>
  );
}

function Chip({
  icon,
  label,
  delay,
  onPress,
}: {
  icon: React.ReactNode;
  label: string;
  delay: number;
  onPress: () => void;
}) {
  const enter = useEnter(delay, { y: 10 });
  return (
    <Animated.View style={enter}>
      <Glass style={st.chip} radius={R.pill} onPress={onPress}>
        <View style={st.chipInner}>
          {icon}
          <Text style={st.chipLabel}>{label}</Text>
        </View>
      </Glass>
    </Animated.View>
  );
}

export default function HomeScreen({
  onOpen,
  onGoal,
}: {
  onOpen: (title: string) => void;
  onGoal: (text: string) => void;
}) {
  const data = useDb();
  const [goalText, setGoalText] = useState('');
  const welcome = useEnter(60);
  const heading = useEnter(140);
  const orb = useEnter(480, { y: 0, scale: 0.78 });
  const goal = useEnter(620);

  return (
    // The goal box sits at the bottom of this screen: without this the
    // keyboard covers the very box being typed into (Android is edge-to-edge
    // on SDK 56, so app.json's "resize" does nothing).
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
    <ScrollView
      contentContainerStyle={st.scroll}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
    >
      <Tip
        id="home.explore"
        point="up-left"
        text="Tap Explore, top left — every team Vexa has is behind it, and Connected Accounts is the first thing to do."
      />

      <Animated.View style={welcome}>
        <Glass style={st.welcome} radius={R.lg} onPress={() => onOpen('Your business')}>
          <View style={st.welcomeInner}>
            <View style={st.welcomeIcon}>
              <SparkleIcon size={20} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={st.welcomeTitle}>Welcome back, {data.me.name || data.me.email.split('@')[0]}!</Text>
              <Text style={st.welcomeSub}>
                {data.me.business || data.me.email}
              </Text>
            </View>
            <ChevronRight size={20} />
          </View>
        </Glass>
      </Animated.View>

      <Animated.View style={heading}>
        <Text style={st.h1}>
          Tell me,<Text style={st.h1Dim}> what do you</Text>
        </Text>
        <Text style={st.h1Accent}>want?</Text>
      </Animated.View>

      <View style={st.stage}>
        <VexaStage />

        <Tile
          icon={<RobotIcon size={26} />}
          label={'Research\nTeam'}
          style={{ left: '1%', top: '2%' }}
          delay={240}
          drift={2600}
          onPress={() => onOpen('Research Team')}
        />
        <Tile
          icon={<DocPenIcon size={26} />}
          label={'Content\nTeam'}
          style={{ right: '1%', top: '2%' }}
          delay={300}
          drift={3100}
          onPress={() => onOpen('Content Team')}
        />
        <Tile
          icon={<MegaphoneIcon size={26} />}
          label={'Ads\nExpert'}
          style={{ left: 0, top: '33%' }}
          delay={360}
          drift={2850}
          onPress={() => onOpen('Ads Expert')}
        />
        <Tile
          icon={<ChartUpIcon size={26} />}
          label={'Sales\nTeam'}
          style={{ right: 0, top: '33%' }}
          delay={420}
          drift={3350}
          onPress={() => onOpen('Sales Team')}
        />

        <Animated.View style={[st.orbWrap, orb]}>
          <Orb onPress={() => onOpen('Connected Accounts')} />
        </Animated.View>

        <Tile
          icon={<UsersIcon size={26} />}
          label="Start Meeting with Vexa"
          style={{ right: '1%', top: '66%' }}
          delay={540}
          drift={2450}
          onPress={() => onOpen('Start Meeting with Vexa')}
        />
      </View>

      <Glass style={st.history} radius={R.md} onPress={() => onOpen('Ask Vexa')}>
        <View style={st.historyInner}>
          <ActivityIcon size={18} color={C.lime} />
          <Text style={st.historyText}>Everything you have asked her</Text>
          <ChevronRight size={17} color={C.lime} />
        </View>
      </Glass>
      <Tip
        id="home.goal"
        point="down"
        text="Write here! A sentence in your own words is enough — “write to 50 shops in Karachi” works."
      />
      <Animated.View style={goal}>
        <Glass style={st.goalCard} radius={R.xl} lit>
          <View style={st.goalInner}>
            <View style={{ flex: 1 }}>
              <View style={st.goalHead}>
                <SparkleIcon size={18} />
                <Text style={st.goalTitle}>Share your goal with VEXA</Text>
              </View>
              <TextInput
                style={st.goalInput}
                placeholder={'e.g. find me investors on Instagram and email them,\nor write to 50 shops in Karachi...'}
                placeholderTextColor={C.textFaint}
                multiline
                value={goalText}
                onChangeText={setGoalText}
              />
            </View>
            <Pressable
              testID="goal-send"
              onPress={() => onGoal(goalText)}
              style={({ pressed }) => [st.sendBtn, pressed && { opacity: 0.85 }]}
            >
              <SendIcon size={24} />
            </Pressable>
          </View>
        </Glass>
      </Animated.View>

      <View style={st.chipRow}>
        <Chip icon={<SparkleIcon size={15} />} label="Go Viral with Vexa" delay={680} onPress={() => onOpen('Go Viral with Vexa')} />
        <Chip
          icon={<UsersIcon size={15} />}
          label="Plan outreach"
          delay={700}
          onPress={() => setGoalText('Draft an investor outreach plan and an introductory email for my business.')}
        />
        <Chip
          icon={<SendIcon size={15} />}
          label="Write to customers"
          delay={760}
          onPress={() => setGoalText('Draft a WhatsApp message for my customers in Lahore about the winter drop.')}
        />
        <Chip
          icon={<BarsIcon size={15} />}
          label="Grow my audience"
          delay={820}
          onPress={() => setGoalText('Grow my audience on Instagram and TikTok.')}
        />
        <Chip
          icon={<BoltIcon size={15} />}
          label="Run my ads"
          delay={880}
          onPress={() => setGoalText('Help me plan a Facebook and Instagram campaign in Lahore for the winter drop.')}
        />
      </View>
    </ScrollView>
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  scroll: { paddingHorizontal: 16, paddingBottom: 18 },

  welcome: { marginTop: 4 },
  welcomeInner: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, paddingHorizontal: 14 },
  welcomeIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(120,255,140,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  welcomeTitle: { color: C.text, fontSize: 14.5, fontWeight: '700' },
  welcomeSub: { color: C.textDim, fontSize: 12.5, marginTop: 2 },

  h1: { color: C.text, fontSize: 27, fontWeight: '800', textAlign: 'center', marginTop: 22 },
  h1Dim: { color: '#A9B5AE', fontWeight: '600' },
  h1Accent: { color: C.lime, fontSize: 34, fontWeight: '900', textAlign: 'center', marginTop: 2 },

  stage: { height: 380, marginTop: 4 },
  tileWrap: { position: 'absolute', width: 96, height: 88 },
  tile: { width: 96, height: 88 },
  tileInner: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
  iconDisc: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(195,255,55,0.10)',
  },
  iconHalo: {
    position: 'absolute',
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(195,255,55,0.3)',
  },
  tileLabel: { color: C.text, fontSize: 12, fontWeight: '700', textAlign: 'center', lineHeight: 15 },

  orbWrap: { position: 'absolute', left: '2%', top: '62%', width: 112, height: 112 },
  orb: { width: 112, height: 112 },
  orbPing: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 1.4,
    borderColor: C.lime,
  },
  orbInner: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3 },
  orbRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  orbLabel: { color: C.text, fontSize: 10.5, fontWeight: '600', textAlign: 'center', lineHeight: 13, marginTop: 2 },

  history: { marginTop: 14 },
  historyInner: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, paddingHorizontal: 14 },
  historyText: { color: C.text, flex: 1, fontSize: 13, fontWeight: '700' },

  goalCard: { marginTop: 10 },
  goalInner: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
  goalHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  goalTitle: { color: C.text, fontSize: 15, fontWeight: '700' },
  goalInput: { color: C.text, fontSize: 12.5, lineHeight: 18, marginTop: 8, padding: 0, minHeight: 38 },
  sendBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: C.lime,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 6,
    borderColor: 'rgba(195,255,55,0.18)',
  },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 14, justifyContent: 'center' },
  chip: {},
  chipInner: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 9 },
  chipLabel: { color: C.text, fontSize: 11, fontWeight: '600' },
});
