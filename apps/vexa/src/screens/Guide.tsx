/**
 * How to use Vexa, in the order it actually has to be done.
 *
 * The pointers scattered through the app ("Tap me!", "Write here!") teach one
 * control at a time and then go away. This is the other half: the whole shape
 * of the thing on one screen, for somebody who has just signed in and does not
 * yet know that nothing works until an account is connected.
 *
 * Every step opens the screen it is about, so reading it and doing it are the
 * same gesture. Nothing here is invented copy about features — each line names a
 * screen that exists and says what that screen is for.
 */
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import Glass from '../components/Glass';
import {
  BulbIcon,
  CalendarIcon,
  CapIcon,
  ChartUpIcon,
  ChevronRight,
  CoinIcon,
  DocIcon,
  MegaphoneIcon,
  PersonIcon,
  PlugIcon,
  SendIcon,
  SparkleIcon,
} from '../components/Icons';
import { Btn, Lede, Page, SectionTitle, Tag } from '../components/kit';
import { useDb } from '../store';
import { TIP_IDS, tourReset, tourSeen } from '../tour';
import { C, R } from '../theme';

type Step = {
  icon: React.ReactNode;
  title: string;
  line: string;
  /** The screen this step is about, as `routes.tsx` names it. */
  go: string;
  /** Shown on the step that cannot be skipped. */
  must?: boolean;
};

const STEPS: Step[] = [
  {
    icon: <PlugIcon size={21} />,
    title: 'Connect your accounts',
    line: 'Instagram, Facebook, TikTok, YouTube, LinkedIn, X. Vexa works on the accounts you connect and on nothing else, so this is first. The sign-in opens in your browser because each platform insists you see its own permission screen.',
    go: 'Connected Accounts',
    must: true,
  },
  {
    icon: <PersonIcon size={21} />,
    title: 'Tell her about your business',
    line: 'What you sell, who buys it, which city. Everything she writes is written from this, so a minute here saves correcting ten posts later.',
    go: 'Your business',
  },
  {
    icon: <SendIcon size={21} />,
    title: 'Ask for what you want, in your own words',
    line: 'The box on the home screen takes a sentence, not a form: \u201Cwrite to 50 shops in Karachi\u201D, \u201Cgrow my audience on TikTok\u201D. Long jobs are better in a meeting — Start Meeting with Vexa keeps the thread.',
    go: 'Ask Vexa',
  },
  {
    icon: <DocIcon size={21} />,
    title: 'Read it before it goes out',
    line: 'Everything she writes waits in the Content Team for you. Approve it, ask for a change in a sentence, or post it right now. Nothing is published that you have not read.',
    go: 'Content Team',
  },
  {
    icon: <CalendarIcon size={21} />,
    title: 'See the month, and post when you want',
    line: 'The Content Scheduler shows the next four weeks and what is booked on each day. Its other half, Post now, is everything that can still go out: pick the networks and send it this minute.',
    go: 'Content Scheduler',
  },
  {
    icon: <MegaphoneIcon size={21} />,
    title: 'Watch the ads, and find the ones you are missing',
    line: 'Ads Expert shows what is running, what the week cost, and pauses a campaign. Campaign ideas, at the top of that screen, reads your own campaign and says the ten ads it is not running.',
    go: 'Ads Expert',
  },
  {
    icon: <ChartUpIcon size={21} />,
    title: 'Approve every email before it sends',
    line: 'The Sales Team finds people, drafts the email and stops. You read the draft and send it, or change it first. It never sends on its own.',
    go: 'Sales Team',
  },
  {
    icon: <CapIcon size={21} />,
    title: 'Teach her your way of saying things',
    line: 'Make me Learn is where you put the rules: what to say, what never to say, and what this month is for. Every later piece of work reads them.',
    go: 'Make me Learn',
  },
  {
    icon: <CoinIcon size={21} />,
    title: 'See what it costs as it happens',
    line: 'Usage & Billing shows the credits each piece of work spent and what is left, with every payment you have made.',
    go: 'Usage & Billing',
  },
];

export default function Guide({ onOpen }: { onOpen: (title: string) => void }) {
  const { me } = useDb();
  const [reset, setReset] = useState(false);
  const read = tourSeen(TIP_IDS);

  return (
    <Page>
      <Lede
        text={`${STEPS.length} things, in the order they have to happen. Each one opens the screen it is about — read a line, tap it, and you are already doing it.`}
      />

      <Glass style={st.hero} radius={R.lg} lit>
        <View style={st.heroInner}>
          <View style={st.heroIcon}>
            <SparkleIcon size={22} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={st.heroTitle}>
              {me.name ? `${me.name}, this is the whole app` : 'This is the whole app'}
            </Text>
            <Text style={st.heroLine}>
              You tell Vexa what you want. Her teams do the work and bring it back to you. Nothing goes out to a
              customer, a platform or an ad account until you have said yes.
            </Text>
          </View>
        </View>
      </Glass>

      <SectionTitle text="STEP BY STEP" right={<Tag text={`${STEPS.length}`} tone="lime" />} />

      {STEPS.map((s, i) => (
        <Glass key={s.title} style={st.step} radius={R.lg} onPress={() => onOpen(s.go)}>
          <View style={st.stepInner}>
            <View style={st.stepIcon}>
              {s.icon}
              <View style={st.stepN}>
                <Text style={st.stepNText}>{i + 1}</Text>
              </View>
            </View>
            <View style={{ flex: 1 }}>
              <View style={st.stepHead}>
                <Text style={st.stepTitle}>{s.title}</Text>
                {s.must ? <Tag text="Do this first" tone="lime" /> : null}
              </View>
              <Text style={st.stepLine}>{s.line}</Text>
              <View style={st.stepGo}>
                <Text style={st.stepGoText}>Open {s.go}</Text>
                <ChevronRight size={15} color={C.lime} />
              </View>
            </View>
          </View>
        </Glass>
      ))}

      <SectionTitle text="THE POINTERS" />
      <Lede
        text={
          read === 0
            ? 'The little lime notes around the app each explain one button, then go away for good once you tap them.'
            : `You have read ${read} of the ${TIP_IDS.length} pointers around the app. Bring them all back if you want the walk-through again.`
        }
      />
      <Btn
        kind="ghost"
        icon={<BulbIcon size={17} />}
        label={reset ? 'The pointers are back — open any screen' : 'Show me around again'}
        disabled={reset}
        onPress={() => {
          tourReset();
          setReset(true);
        }}
        full
      />
    </Page>
  );
}

const st = StyleSheet.create({
  hero: { alignSelf: 'stretch', marginBottom: 6 },
  heroInner: { flexDirection: 'row', gap: 12, padding: 15 },
  heroIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(195,255,55,0.12)',
  },
  heroTitle: { color: C.text, fontSize: 15.5, fontWeight: '800' },
  heroLine: { color: C.textDim, fontSize: 12.5, lineHeight: 18, marginTop: 5 },

  step: { alignSelf: 'stretch', marginBottom: 10 },
  stepInner: { flexDirection: 'row', gap: 13, padding: 14 },
  stepIcon: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(195,255,55,0.09)',
  },
  stepN: {
    position: 'absolute',
    right: -5,
    top: -5,
    width: 19,
    height: 19,
    borderRadius: 10,
    backgroundColor: C.lime,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNText: { color: '#0A1206', fontSize: 10.5, fontWeight: '900' },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  stepTitle: { color: C.text, fontSize: 14.5, fontWeight: '800' },
  stepLine: { color: C.textDim, fontSize: 12, lineHeight: 17.5, marginTop: 5 },
  stepGo: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 9 },
  stepGoText: { color: C.lime, fontSize: 12, fontWeight: '800' },
});
