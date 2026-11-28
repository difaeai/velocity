/**
 * Signing in, for real.
 *
 * The same account as the web console: Firebase email and password, through
 * Google's own endpoint (`src/api.ts`). What used to be here — a Google button
 * and a +92 code box that both simply continued — was the largest fake left in
 * the app: it let anyone in as a customer who did not exist.
 *
 * Google and phone sign-in come back when they are real: Google needs OAuth
 * client ids for this bundle id, and phone needs Play Integrity and an APNs
 * key, which is the same work the rides app did for its own sign-in.
 */
import React, { useState } from 'react';
import { Animated, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { signIn, signUp } from '../api';
import { useEnter } from '../anim';
import Avatar from '../components/Avatar';
import Backdrop from '../components/Backdrop';
import Glass from '../components/Glass';
import { Btn, Field } from '../components/kit';
import { hydrate } from '../money';
import { useWork } from '../net';
import { C, R } from '../theme';

const FIGURE = require('../../assets/vexa.png');

export default function AuthScreen({ onDone }: { onDone: () => void }) {
  const insets = useSafeAreaInsets();
  const work = useWork();

  const [joining, setJoining] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fault, setFault] = useState('');

  const head = useEnter(40, { y: 18 });
  const body = useEnter(160, { y: 18 });

  const ready = /\S+@\S+\.\S+/.test(email.trim()) && password.length >= 6;

  const go = () =>
    work.run(async () => {
      setFault('');
      try {
        await hydrate(joining ? await signUp(email, password) : await signIn(email, password));
        onDone();
      } catch (e) {
        setFault(e instanceof Error && e.message ? e.message : 'That did not work. Try again.');
      }
    });

  return (
    <View style={st.root}>
      <Backdrop />

      <Image source={FIGURE} style={st.figure} resizeMode="contain" />

      <Animated.View style={[st.head, head, { marginTop: insets.top + 40 }]}>
        <Avatar size={84} online={false} />
        <Text style={st.title}>
          Welcome to VE<Text style={{ color: C.lime }}>X</Text>A
        </Text>
        <Text style={st.sub}>{joining ? 'Make an account and your team starts tonight.' : 'Sign in and your team picks up where it left off.'}</Text>
      </Animated.View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        showsVerticalScrollIndicator={false}
      >
        <Animated.View style={[st.body, body]}>
          <Field
            label="EMAIL"
            value={email}
            onChangeText={(v) => {
              setEmail(v);
              setFault('');
            }}
            keyboard="email-address"
            placeholder="you@yourbusiness.com"
          />
          <Field
            label="PASSWORD"
            value={password}
            onChangeText={(v) => {
              setPassword(v);
              setFault('');
            }}
            placeholder={joining ? 'At least 6 characters' : '••••••••'}
            secure
          />

          {fault ? <Text style={st.err}>{fault}</Text> : null}
          {work.slow ? <Text style={st.slow}>Slow connection — still going.</Text> : null}

          <Btn
            label={work.busy ? 'One moment…' : joining ? 'Create my account' : 'Sign in'}
            busy={work.busy}
            disabled={!ready}
            onPress={go}
            full
          />

          <Pressable onPress={() => setJoining(!joining)} hitSlop={8} style={st.swap}>
            <Text style={st.swapText}>
              {joining ? 'I already have an account — ' : 'New to Vexa — '}
              <Text style={{ color: C.lime, fontWeight: '800' }}>{joining ? 'sign in' : 'create an account'}</Text>
            </Text>
          </Pressable>

          <Glass style={{ alignSelf: 'stretch', marginTop: 18 }} radius={R.md}>
            <Text style={st.note}>
              This is the same account as the Vexa web console. Your first day is free — you pick a plan after you are
              in.
            </Text>
          </Glass>

          <Text style={st.terms}>By continuing you agree to the Terms and the Privacy Policy.</Text>
        </Animated.View>
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  // Whole cut-out on screen, tucked into the bottom-right corner.
  figure: { position: 'absolute', right: 4, bottom: 0, width: 264, height: 264, opacity: 0.85 },

  head: { alignItems: 'center' },
  title: { color: C.text, fontSize: 26, fontWeight: '900', letterSpacing: 1, marginTop: 18 },
  sub: { color: C.textDim, fontSize: 13.5, marginTop: 8, textAlign: 'center', paddingHorizontal: 30 },

  body: { paddingHorizontal: 24, marginTop: 34 },

  swap: { alignSelf: 'center', marginTop: 16 },
  swapText: { color: C.textDim, fontSize: 12.5 },

  note: { color: C.textDim, fontSize: 11.5, lineHeight: 17, padding: 13 },

  terms: { color: C.textFaint, fontSize: 11.5, textAlign: 'center', marginTop: 18, lineHeight: 17 },
  err: { color: '#FF7A7A', fontSize: 12.5, fontWeight: '700', marginBottom: 8, lineHeight: 17 },
  slow: { color: '#FFC24B', fontSize: 11.5, fontWeight: '700', marginBottom: 8 },
});
