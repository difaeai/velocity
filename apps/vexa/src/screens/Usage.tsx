/**
 * Usage: what can still be asked for in the five hours that run now, how much of
 * this month's work has been used, and the credits bought on top of it.
 *
 * All figures are the server's. `studioUsage` returns the five hours, this month
 * and the share of the plan's allowance it has spent; the workspace itself
 * carries the credits left. The app used to show a credit meter of its own invention — 3,500 a
 * month, spent per post — which nothing could have charged for or counted.
 *
 * Credits are real and buyable here: a dollar each, bought through the
 * store the same way a plan is, and the backend adds them to the workspace once
 * the store's receipt has been verified.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { call } from '../api';
import Glass from '../components/Glass';
import { ActivityIcon, CoinIcon } from '../components/Icons';
import PayCard from '../components/PayCard';
import { storeName } from '../iap';
import {
  Btn,
  Empty,
  Lede,
  LoadingBar,
  Meter,
  Page,
  Ring,
  SectionTitle,
  Sheet,
  SkeletonList,
  SlowNote,
  Stagger,
  Stat,
  Tag,
  useToast,
} from '../components/kit';
import { refresh } from '../money';
import { useWork } from '../net';
import { CREDIT_DAY_USD, CREDIT_PACKS, PLANS, pkr, usd } from '../plans';
import { useKept } from '../kept';
import { useDb } from '../store';
import { C, R } from '../theme';

interface Usage {
  month: string;
  usedPct: number;
  creditDaysThisMonth: number;
  /** Null when no five hours run. */
  session?: { usedPct: number; endsAtMs: number } | null;
}

export default function UsageScreen({ onOpen }: { onOpen?: (title: string) => void }) {
  const data = useDb();
  const work = useWork();
  const [toast, say] = useToast();
  const [usage, setUsage] = useKept<Usage | null>('usage.read', null);
  const [top, setTop] = useState(false);
  const [buy, setBuy] = useState<number | null>(null);

  const read = async () => {
    const a = data.account;
    if (!a) return;
    await refresh();
    setUsage(await call<Usage>('studioUsage', {}, a).catch(() => null));
  };

  useEffect(() => {
    void work.run(read);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.account?.uid]);

  const ws = data.workspace;
  const days = ws?.creditDays ?? 0;
  const pct = Math.min(1, Math.max(0, (usage?.usedPct ?? 0) / 100));
  const hours = usage?.session;

  return (
    <>
      <LoadingBar active={work.busy} />
      <Page bottom={30}>
        <Lede text="What you can still ask her now, how much of this month is used, and your credits. A credit is a dollar: it carries her on when your five hours are used up, or keeps the whole team working for a day when the month has run out." />

        <SlowNote visible={work.slow} />

        {!ws ? (
          <Empty
            icon={<ActivityIcon size={24} />}
            title="Nothing to count yet"
            line="Your workspace starts with your first day or your first plan."
            cta="See the plans"
            onCta={() => onOpen?.('Subscription')}
          />
        ) : work.busy && !usage ? (
          <SkeletonList rows={2} />
        ) : !usage ? (
          <Empty icon={<ActivityIcon size={24} />} title="Usage is unavailable" line="Try again to read this month’s balance." cta="Retry" onCta={() => void work.run(read)} />
        ) : (
          <>
            <Stagger>
              <Glass style={{ alignSelf: 'stretch' }} radius={R.xl} lit>
                <View style={st.hero}>
                  <Ring pct={pct} size={104} label={`${Math.round(pct * 100)}%`} sub="used" />
                  <View style={{ flex: 1, gap: 7 }}>
                    <Text style={st.heroTitle}>{usage?.month ?? 'This month'}</Text>
                    <Text style={st.heroSub}>
                      {data.me.plan ? PLANS[data.me.plan].short : 'No plan'} · {days} credit{days === 1 ? '' : 's'} left
                    </Text>
                    <Meter pct={pct} />
                    <Text style={st.heroNote}>
                      {pct >= 1
                        ? 'This month’s work is used up — a credit a day keeps her going.'
                        : 'The share of this month’s work Vexa has used.'}
                    </Text>
                  </View>
                </View>
              </Glass>
            </Stagger>

            <Stagger>
              <Glass style={{ alignSelf: 'stretch', marginTop: 12 }} radius={R.lg}>
                <View style={{ gap: 8, padding: 15 }}>
                  <Text style={st.lowTitle}>Your five hours: {hours?.usedPct ?? 0}% used</Text>
                  <Meter pct={(hours?.usedPct ?? 0) / 100} />
                  <Text style={st.lowLine}>
                    {hours
                      ? `Fresh at ${new Date(hours.endsAtMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`
                      : 'They start with the next thing you ask.'}{' '}
                    Your daily posts and replies are not part of it.
                  </Text>
                </View>
              </Glass>
            </Stagger>

            <View style={st.statRow}>
              <Stat label="Credits left" value={days} index={0} />
              <Stat label="Used this month" value={usage?.creditDaysThisMonth ?? 0} index={1} />
              <Stat label="A credit costs" value={CREDIT_DAY_USD} prefix="$" index={2} />
            </View>

            {pct >= 1 && days === 0 ? (
              <Stagger>
                <Glass style={{ alignSelf: 'stretch', marginTop: 12 }} radius={R.lg} lit>
                  <View style={st.low}>
                    <CoinIcon size={20} />
                    <View style={{ flex: 1 }}>
                      <Text style={st.lowTitle}>This month is used up</Text>
                      <Text style={st.lowLine}>Buy a few credits and Vexa carries on at once.</Text>
                    </View>
                  </View>
                </Glass>
              </Stagger>
            ) : null}

            <Btn
              label="Buy credits"
              icon={<CoinIcon size={17} color="#0A1206" />}
              onPress={() => setTop(true)}
              full
              style={{ marginTop: 14 }}
            />
          </>
        )}
      </Page>

      <Sheet open={top} onClose={() => setTop(false)} title="Buy credits">
        <View style={{ gap: 10 }}>
          {CREDIT_PACKS.map((n, i) => (
            <Stagger key={n} index={i}>
              <Glass style={{ alignSelf: 'stretch' }} radius={R.lg} lit={n === 10} onPress={() => setBuy(n)}>
                <View style={st.pack}>
                  <CoinIcon size={22} />
                  <View style={{ flex: 1 }}>
                    <Text style={st.packTitle}>{n} credits</Text>
                    <Text style={st.packSub}>Used only when you need more</Text>
                  </View>
                  <Text style={st.packPrice}>{usd(n * CREDIT_DAY_USD)}</Text>
                </View>
              </Glass>
            </Stagger>
          ))}
          <Text style={st.packNote}>
            A dollar each — about PKR {pkr(CREDIT_DAY_USD).toLocaleString('en-US')}, charged by {storeName()}. They are on
            your workspace the moment the store confirms it.
          </Text>
        </View>
      </Sheet>

      {buy ? (
        <PayCard
          open={!!buy}
          buying={{ kind: 'credits', days: buy }}
          what={`${buy} credits`}
          amount={buy * CREDIT_DAY_USD}
          onClose={() => setBuy(null)}
          onPaid={() => {
            void work.run(read);
            say('Credits added');
            setBuy(null);
            setTop(false);
          }}
        />
      ) : null}

      {toast}
    </>
  );
}

const st = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 16 },
  heroTitle: { color: C.text, fontSize: 19, fontWeight: '900' },
  heroSub: { color: C.textDim, fontSize: 11.5 },
  heroNote: { color: C.green, fontSize: 11, fontWeight: '700', lineHeight: 16 },

  statRow: { flexDirection: 'row', gap: 9, marginTop: 12 },

  low: { flexDirection: 'row', alignItems: 'center', gap: 11, padding: 15 },
  lowTitle: { color: C.text, fontSize: 14, fontWeight: '900' },
  lowLine: { color: C.textDim, fontSize: 11.5, marginTop: 3, lineHeight: 16.5 },

  pack: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  packTitle: { color: C.text, fontSize: 14.5, fontWeight: '900' },
  packSub: { color: C.textDim, fontSize: 11.5, marginTop: 2 },
  packPrice: { color: C.lime, fontSize: 16, fontWeight: '900' },
  packNote: { color: C.textFaint, fontSize: 11, lineHeight: 16, marginTop: 4 },
});
