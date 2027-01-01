/**
 * The accounts Vexa works on, and the only screen that has to be used first.
 *
 * It reads `vexaListSocialProfiles` and calls the same `adminManageSocialProfile`
 * the console calls, so switching or disconnecting here is switching or
 * disconnecting everywhere. Connecting itself happens in a browser: TikTok,
 * Google and Meta each insist the customer sees their own permission screen,
 * and `web.ts` is what opens it.
 *
 * The previous version of this screen was a column of bare buttons and
 * sentences, which is a poor first impression for the first thing a customer is
 * told to do. It now reads as one card per platform — its own mark, whether it
 * is on, and the one action that platform is waiting for.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, StyleSheet, Text, View } from 'react-native';

import { call } from '../api';
import Glass from '../components/Glass';
import { CheckCircleIcon, PlugIcon, RefreshIcon } from '../components/Icons';
import Tip from '../components/Tip';
import { Btn, Empty, ErrorNote, Lede, Page, PlatformMark, SectionTitle, SkeletonList, Tag } from '../components/kit';
import { useKept } from '../kept';
import { useDb, type Platform as Known, PLATFORMS as KNOWN } from '../store';
import { C, R } from '../theme';
import { connectInVexa } from '../web';

type Platform = { platform: string; label: string; active: { name: string; status: string } | null; saved: { key: string; name: string }[] };
type Accounts = { multiple: boolean; platforms: Platform[] };

/**
 * The card each platform's sign-in lives on. Instagram, Facebook and Threads
 * share the first card on that page, so they need no hash to be in view.
 */
const CARD: Record<string, string> = { tiktok: '#tiktok', youtube: '#youtube', linkedin: '#linkedin', x: '#x', 'x-ads': '#x-ads', pinterest: '#pinterest' };

/** What a platform insists on before Vexa can post publicly for you. */
const BEFORE: Record<string, string> = {
  tiktok: 'Your TikTok account must not be private. TikTok only offers "Everyone" to a public account — on a private one every post Vexa makes can go no wider than your followers. Turn Private account off in the TikTok app, under Settings and privacy, then Privacy, before you connect.',
};

/** What each platform is for, in the words of somebody deciding whether to bother. */
const WORTH: Record<string, string> = {
  instagram: 'Posts, reels and the replies under them.',
  facebook: 'Your Page, and the ads that run beside Instagram.',
  youtube: 'Shorts and full videos, uploaded for you.',
  tiktok: 'Reels, posted to the account itself.',
  threads: 'Short posts, alongside Instagram.',
  x: 'Posts, and replies to the people who answer.',
  linkedin: 'Posts to your own profile or your company page.',
  pinterest: 'Pins to your boards.',
  'x-ads': 'Campaigns on X, read and managed from the ads desk.',
};

/**
 * This app carries the marks for the platforms it grew up with. A newer one
 * gets a lettered disc rather than somebody else's logo — a wrong mark is worse
 * than a plain one.
 */
function Mark({ platform, label }: { platform: string; label: string }) {
  if ((KNOWN as string[]).includes(platform)) return <PlatformMark k={platform as Known} size={22} />;
  return (
    <View style={st.letter}>
      <Text style={st.letterText}>{label.slice(0, 1).toUpperCase()}</Text>
    </View>
  );
}

const WORKING = (p: Platform) => p.active?.status === 'connected';

export default function ConnectedAccounts() {
  const { account, me } = useDb();
  const [data, setData] = useKept<Accounts | null>('accounts.read', null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!account) return;
    try {
      setData(await call<Accounts>('vexaListSocialProfiles', {}, account));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read connected accounts.');
    }
  }, [account, setData]);

  useEffect(() => {
    void load();
    // Connecting finishes in the browser, so the answer arrives with the app.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void load();
    });
    return () => sub.remove();
  }, [load]);

  /** The sheet closes itself once the account lands, so read the list straight after. */
  async function connect(platform: string | null) {
    setBusy(true);
    try {
      await connectInVexa(platform, CARD[platform ?? ''] ?? '');
      await load();
    } finally {
      setBusy(false);
    }
  }

  function change(platform: string, key: string, name: string, action: 'activate' | 'remove') {
    Alert.alert(
      action === 'activate' ? 'Switch active account?' : 'Disconnect account?',
      action === 'activate' ? `Upcoming ${platform} work will use ${name}.` : `Remove Vexa’s stored connection for ${name}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          onPress: async () => {
            if (!account) return;
            setBusy(true);
            try {
              await call('adminManageSocialProfile', { action, platform, key }, account);
              await load();
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Could not change the account.');
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  }

  const rows = data?.platforms ?? [];
  const on = rows.filter(WORKING);
  const canXAds = me.houseAdmin || me.plan === 'all' || me.plan === 'ads';

  return (
    <Page>
      <Tip
        id="accounts.connect"
        point="down"
        text="Tap me! Pick a platform below and its own sign-in opens in your browser. One is enough to start."
      />

      <Lede
        text={
          data?.multiple
            ? 'Connect another profile to make it active. Switch back to any saved profile here.'
            : 'Vexa works on the accounts you connect and on nothing else. Each sign-in opens in your browser, because TikTok, Google and Meta all insist you see their own permission screen.'
        }
      />

      {/* What the screen is actually for, answered before the list: how many
          of these are working right now. */}
      {data ? (
        <Glass style={st.summary} radius={R.lg} lit={on.length > 0}>
          <View style={st.summaryInner}>
            <View style={st.summaryIcon}>
              {on.length ? <CheckCircleIcon size={22} /> : <PlugIcon size={22} />}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={st.summaryTitle}>
                {on.length
                  ? `${on.length} of ${rows.length} accounts connected`
                  : 'No account connected yet'}
              </Text>
              <Text style={st.summaryLine}>
                {on.length
                  ? on.map((p) => p.label).join(' · ')
                  : 'Until one is, every team in Vexa has somewhere to write to and nowhere to post.'}
              </Text>
            </View>
          </View>
        </Glass>
      ) : null}

      <Btn
        label={data?.multiple ? 'Connect or manage accounts' : 'Manage connections'}
        icon={<PlugIcon size={17} color="#0A1206" />}
        disabled={busy}
        onPress={() => void connect(null)}
        full
      />
      {canXAds ? <Btn kind="ghost" label="Connect X Ads" disabled={busy} onPress={() => void connect('x-ads')} full /> : null}

      {error ? <ErrorNote onRetry={() => void load()} line={error} /> : null}
      {!data && !error ? <SkeletonList rows={4} /> : null}

      {data && rows.length === 0 ? (
        <Empty
          icon={<PlugIcon size={28} />}
          title="No platforms offered"
          line="Vexa could not list the platforms it connects. Pull it again, and tell us if it stays empty."
          cta="Try again"
          onCta={() => void load()}
        />
      ) : null}

      {data && rows.length ? <SectionTitle text="PLATFORMS" right={<Tag text={`${on.length}/${rows.length}`} tone={on.length ? 'green' : 'dim'} />} /> : null}

      {rows.map((p) => {
        const live = WORKING(p);
        return (
          <Glass key={p.platform} style={st.card} radius={R.lg} lit={live}>
            <View style={st.cardInner}>
              <View style={st.head}>
                <View style={st.mark}>
                  <Mark platform={p.platform} label={p.label} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={st.name}>{p.label}</Text>
                  <Text style={[st.state, live && { color: C.green }]} numberOfLines={1}>
                    {p.active ? `${p.active.name} · ${p.active.status}` : (WORTH[p.platform] ?? 'Not connected')}
                  </Text>
                </View>
                {p.active ? (
                  <Tag text={p.active.status === 'connected' ? 'on' : p.active.status} tone={live ? 'green' : 'warn'} />
                ) : (
                  <Tag text="off" />
                )}
              </View>

              {!p.active && BEFORE[p.platform] ? <Text style={st.before}>{BEFORE[p.platform]}</Text> : null}

              {!p.active ? (
                <Btn small disabled={busy} label={`Connect ${p.label}`} onPress={() => void connect(p.platform)} />
              ) : null}

              {data?.multiple && p.saved.length ? (
                <View style={st.saved}>
                  <Text style={st.savedHead}>SAVED PROFILES</Text>
                  {p.saved.map((s) => (
                    <View key={s.key} style={st.savedRow}>
                      <Text style={st.savedName} numberOfLines={1}>
                        {s.name}
                      </Text>
                      <Btn small kind="ghost" disabled={busy} label="Use" onPress={() => change(p.platform, s.key, s.name, 'activate')} />
                      <Btn small kind="danger" disabled={busy} label="Remove" onPress={() => change(p.platform, s.key, s.name, 'remove')} />
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          </Glass>
        );
      })}

      {data ? (
        <Btn kind="ghost" icon={<RefreshIcon size={16} />} label="Refresh" disabled={busy} onPress={() => void load()} full />
      ) : null}
    </Page>
  );
}

const st = StyleSheet.create({
  summary: { alignSelf: 'stretch', marginBottom: 12 },
  summaryInner: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  summaryIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(195,255,55,0.12)',
  },
  summaryTitle: { color: C.text, fontSize: 14.5, fontWeight: '800' },
  summaryLine: { color: C.textDim, fontSize: 12, lineHeight: 17, marginTop: 3 },

  card: { alignSelf: 'stretch', marginTop: 10 },
  cardInner: { padding: 13, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  mark: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  name: { color: C.text, fontSize: 14.5, fontWeight: '800' },
  state: { color: C.textDim, fontSize: 11.5, lineHeight: 16, marginTop: 2 },

  letter: { alignItems: 'center', justifyContent: 'center' },
  letterText: { color: C.lime, fontSize: 17, fontWeight: '900' },

  before: { color: '#FFC24B', fontSize: 11.5, lineHeight: 17 },

  saved: { gap: 8, borderTopWidth: 1, borderTopColor: C.borderSoft, paddingTop: 10 },
  savedHead: { color: C.textFaint, fontSize: 10, fontWeight: '800', letterSpacing: 1.2 },
  savedRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  savedName: { color: C.text, fontSize: 12.5, flex: 1 },
});
