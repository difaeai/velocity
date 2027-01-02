/**
 * Signing in, for real.
 *
 * The same account as the web console: Firebase email and password, through
 * Google's own endpoint (`src/api.ts`). What used to be here — a Google button
 * and a +92 code box that both simply continued — was the largest fake left in
 * the app: it let anyone in as a customer who did not exist.
 *
 * Google sign-in is back, and real — but it does not happen here. Vexa's web
 * front door is Google only since 2026-12-07, so a customer who signed up
 * there has no password for the form below at all. Rather than add OAuth
 * client ids for this bundle id to the Cloud project whose consent screen
 * Google has just verified — which their approval mail says needs a fresh
 * verification — the button opens the browser, the sign-in that is already
 * verified happens there, and the device comes back to `vexa://auth`.
 * `backend/functions/src/studio/appSignin.ts` has the rest of it.
 *
 * Phone sign-in comes back when it is real: it needs Play Integrity and an
 * APNs key, which is the same work the rides app did for its own sign-in.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Image, KeyboardAvoidingView, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { appSigninClaim, appSigninStart, appSigninUrl, signIn } from '../api';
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
  // One per button. They used to share a single `busy`, so pressing Sign in
  // put a spinner on Continue with Google as well.
  const google = useWork();
  const form = useWork();
  const busy = google.busy || form.busy;

  const [joining, setJoining] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fault, setFault] = useState('');

  const head = useEnter(40, { y: 18 });
  const body = useEnter(160, { y: 18 });

  const ready = /\S+@\S+\.\S+/.test(email.trim()) && password.length >= 6;

  /** The pair handed out before the browser opened; only `id` ever leaves the app. */
  const waiting = useRef<{ id: string; claimKey: string } | null>(null);

  /**
   * The browser sends the device back to `vexa://auth?s=<id>`. The id in the
   * link is only a check that this is our own trip coming home — what redeems
   * it is the claimKey, which never left this app.
   */
  useEffect(() => {
    const landed = (url: string | null) => {
      const pending = waiting.current;
      if (!url || !pending || !url.startsWith('vexa://auth')) return;
      if (!url.includes(encodeURIComponent(pending.id)) && !url.includes(pending.id)) return;
      waiting.current = null;
      // The trip home belongs to the Google button, so its spinner is the one
      // that keeps turning while the session is claimed.
      void google.run(async () => {
        setFault('');
        try {
          await hydrate(await appSigninClaim(pending.id, pending.claimKey));
          onDone();
        } catch (e) {
          setFault(e instanceof Error && e.message ? e.message : 'That sign-in did not finish. Try again.');
        }
      });
    };
    const sub = Linking.addEventListener('url', (e) => landed(e.url));
    // Cold start: the link may have opened the app, so it is already waiting.
    void Linking.getInitialURL().then(landed);
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const withGoogle = () =>
    google.run(async () => {
      setFault('');
      try {
        const pair = await appSigninStart();
        waiting.current = pair;
        await Linking.openURL(appSigninUrl(pair.id));
      } catch (e) {
        waiting.current = null;
        setFault(e instanceof Error && e.message ? e.message : 'Could not open the browser. Try again.');
      }
    });

  const go = () =>
    form.run(async () => {
      setFault('');
      try {
        // Only signing in: a new account cannot be made with an email here. See
        // the note on the sign-up branch below.
        await hydrate(await signIn(email, password));
        onDone();
      } catch (e) {
        setFault(e instanceof Error && e.message ? e.message : 'That did not work. Try again.');
      }
    });

  return (
    <View style={st.root}>
      <Backdrop />

      <Image source={FIGURE} style={st.figure} resizeMode="contain" />

      {/* Edge-to-edge Android ignores adjustResize, so the keyboard would sit
          straight over the password box. The avoider lifts the form instead,
          and the heading scrolls away with it rather than pinning it down. */}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        >
          <Animated.View style={[st.head, head, { marginTop: insets.top + 28 }]}>
            <Avatar size={84} online={false} />
            <Text style={st.title}>
              Welcome to VE<Text style={{ color: C.lime }}>X</Text>A
            </Text>
            <Text style={st.sub}>{joining ? 'Make an account and your team starts tonight.' : 'Sign in and your team picks up where it left off.'}</Text>
          </Animated.View>

          <Animated.View style={[st.body, body]}>
            <Btn label="Continue with Google" busy={google.busy} disabled={busy} onPress={withGoogle} full />
            <Text style={st.or}>
              {joining ? 'This is how a new account is made' : 'or with the email and password you already had'}
            </Text>

            {/**
             * A new account is Google only, because the server cannot finish an
             * email one: `studioSendEmailCode` refuses with "Email sign-up is not
             * open yet" whenever no sending mailbox is configured, and none is in
             * production — so the address can never be verified, and an
             * unverified address is refused a workspace. Offering the form here
             * took the customer's free day and left them with no way in. Signing
             * in with an email still works, and customers who made one while a
             * mailbox existed still use it, so only the sign-up form is gone.
             * Put it back when a mailbox is connected and a code really arrives.
             */}
            {joining ? null : (
              <>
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
              placeholder="••••••••"
              secure
            />
              </>
            )}

            {fault ? <Text style={st.err}>{fault}</Text> : null}
            {google.slow || form.slow ? <Text style={st.slow}>Slow connection — still going.</Text> : null}

            {joining ? null : (
              <Btn label={form.busy ? 'One moment…' : 'Sign in'} busy={form.busy} disabled={!ready || busy} onPress={go} full />
            )}

            <Pressable onPress={() => setJoining(!joining)} hitSlop={8} style={st.swap}>
              <Text style={st.swapText}>
                {joining ? 'I already have an account — ' : 'New to Vexa — '}
                <Text style={{ color: C.lime, fontWeight: '800' }}>{joining ? 'sign in' : 'create an account'}</Text>
              </Text>
            </Pressable>

            {/* Somebody who already has an account is not being sold a first day;
                they are being let back in. The box only belongs to signing up. */}
            {joining ? (
              <Glass style={{ alignSelf: 'stretch', marginTop: 18 }} radius={R.md}>
                <Text style={st.note}>
                  This is the same account as the Vexa web console. You start with one day of the whole team, and pick a
                  plan after you are in.
                </Text>
              </Glass>
            ) : null}

            <Text style={st.terms}>By continuing you agree to the Terms and the Privacy Policy.</Text>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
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
  or: { color: C.textFaint, fontSize: 11.5, textAlign: 'center', marginTop: 14, marginBottom: 4 },

  note: { color: C.textDim, fontSize: 11.5, lineHeight: 17, padding: 13 },

  terms: { color: C.textFaint, fontSize: 11.5, textAlign: 'center', marginTop: 18, lineHeight: 17 },
  err: { color: '#FF7A7A', fontSize: 12.5, fontWeight: '700', marginBottom: 8, lineHeight: 17 },
  slow: { color: '#FFC24B', fontSize: 11.5, fontWeight: '700', marginBottom: 8 },
});
