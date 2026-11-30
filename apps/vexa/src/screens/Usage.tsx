/**
 * Usage: how much of this month's work has been used, and the days bought on
 * top of it.
 *
 * Both figures are the server's. `studioUsage` returns this month and the share
 * of the plan's allowance it has spent; the workspace itself carries the credit
 * days left. The app used to show a credit meter of its own invention — 3,500 a
 * month, spent per post — which nothing could have charged for or counted.
 *
 * Credit days are real and buyable here: a dollar a day, bought through the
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
  ToggleRow,
  useToast,
} from '../components/kit';
import { refresh } from '../money';
import { useWork } from '../net';
import { CREDIT_DAY_USD, CREDIT_PACKS, PLANS, pkr, usd } from '../plans';
import { commit, useDb } from '../store';
import { C, R } from '../theme';

export default function UsageScreen({ onOpen }: { onOpen?: (title: string) => void }) {
  const data = useDb();
  const work = useWork();
  const [toast, say] = useToast();
  const [usage, setUsage] = useState<{ month: string; usedPct: number; creditDaysThisMonth: number } | null>(null);
  const [top, setTop] = useState(false);
  const [buy, setBuy] = useState<number | null>(null);

  const read = async () => {
    const a = data.account;
    if (!a) return;
    await refresh();
    setUsage(await call<{ month: string; usedPct: number; creditDaysThisMonth: number }>('studioUsage', {}, a).catch(() => null));
  };

  useEffect(() => {
    void work.run(read);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.account?.uid]);

  const ws = data.workspace;
  const days = ws?.creditDays ?? 0;
  const pct = Math.min(1, Math.max(0, (usage?.usedPct ?? 0) / 100));

  return (
    <>
      <LoadingBar active={work.busy} />
      <Page bottom={30}>
        <Lede text="How much of this month Vexa has used, and the days you have bought on top. A day of credit is a day of the whole team's work, for a dollar." />

        <SlowNote visible={work.slow} />

        {!ws ? (
          <Empty
            icon={<ActivityIcon size={24} />}
            title="Nothing to count yet"
            line="Your workspace starts with your first plan or your free day."
            cta="See the plans"
            onCta={() => onOpen?.('Subscription')}
          />
        ) : work.busy && !usage ? (
          <SkeletonList rows={2} />
        ) : (
          <>
            <Stagger>
              <Glass style={{ alignSelf: 'stretch' }} radius={R.xl} lit>
                <View style={st.hero}>
                  <Ring pct={pct} size={104} label={`${Math.round(pct * 100)}%`} sub="used" />
                  <View style={{ flex: 1, gap: 7 }}>
                    <Text style={st.heroTitle}>{usage?.month ?? 'This month'}</Text>
                    <Text style={st.heroSub}>
                      {data.me.plan ? PLANS[data.me.plan].short : 'No plan'} · {days} credit {days === 1 ? 'day' : 'days'} left
                    </Text>
                    <Meter pct={pct} />
                    <Text style={st.heroNote}>
                      {pct >= 1
                        ? 'This month’s work is used up — a credit day keeps her going.'
                        : 'The share of this month’s work Vexa has used.'}
                    </Text>
                  </View>
                </View>
              </Glass>
            </Stagger>

            <View style={st.statRow}>
              <Stat label="Credit days left" value={days} index={0} />
              <Stat label="Used this month" value={usage?.creditDaysThisMonth ?? 0} index={1} />
              <Stat label="A day costs" value={CREDIT_DAY_USD} prefix="$" index={2} />
            </View>

            {pct >= 1 && days === 0 ? (
              <Stagger>
                <Glass style={{ alignSelf: 'stretch', marginTop: 12 }} radius={R.lg} lit>
                  <View style={st.low}>
                    <CoinIcon size={20} />
                    <View style={{ flex: 1 }}>
                      <Text style={st.lowTitle}>This month is used up</Text>
                      <Text style={st.lowLine}>Buy a few credit days and Vexa carries on at once.</Text>
                    </View>
                  </View>
                </Glass>
              </Stagger>
            ) : null}

            <SectionTitle text="SETTINGS" />
            <ToggleRow
              icon={<ActivityIcon size={19} color={C.green} />}
              label="Tell me when a month is nearly used"
              sub="A note on this phone when Vexa is close to the end of the month’s work"
              value={data.me.autoTopUp}
              onChange={(v) => {
                data.me.autoTopUp = v;
                commit();
                say(v ? 'You will be told' : 'You will not be told');
              }}
            />

            <Btn
              label="Buy credit days"
              icon={<CoinIcon size={17} color="#0A1206" />}
              onPress={() => setTop(true)}
              full
              style={{ marginTop: 14 }}
            />
          </>
        )}
      </Page>

      <Sheet open={top} onClose={() => setTop(false)} title="Buy credit days">
        <View style={{ gap: 10 }}>
          {CREDIT_PACKS.map((n, i) => (
            <Stagger key={n} index={i}>
              <Glass style={{ alignSelf: 'stretch' }} radius={R.lg} lit={n === 10} onPress={() => setBuy(n)}>
                <View style={st.pack}>
                  <CoinIcon size={22} />
                  <View style={{ flex: 1 }}>
                    <Text style={st.packTitle}>{n} days</Text>
                    <Text style={st.packSub}>{n} days of the whole team’s work</Text>
                  </View>
                  <Text style={st.packPrice}>{usd(n * CREDIT_DAY_USD)}</Text>
                </View>
              </Glass>
            </Stagger>
          ))}
          <Text style={st.packNote}>
            A dollar a day — about PKR {pkr(CREDIT_DAY_USD).toLocaleString('en-US')} each, charged by {storeName()}. The
            days are on your workspace the moment the store confirms it.
          </Text>
        </View>
      </Sheet>

      {buy ? (
        <PayCard
          open={!!buy}
          buying={{ kind: 'credits', days: buy }}
          what={`${buy} credit days`}
          amount={buy * CREDIT_DAY_USD}
          onClose={() => setBuy(null)}
          onPaid={() => {
            void work.run(read);
            say('Credit days added');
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
