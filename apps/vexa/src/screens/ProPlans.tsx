/**
 * The plans, as Vexa really sells them.
 *
 * Three plans, the server's own (`src/plans.ts` mirrors them): the Research
 * Assistant, Content, and the whole team. The words under each are hers, from
 * the pricing page. The price is the server's too — `studioPriceClock` says
 * whether this customer's own three days at today's price are over, so the
 * figure on the screen is the figure the store is asked for. Where the store
 * answers with its own price — the one it will really charge, in the
 * customer's own currency — that is what is shown instead of ours.
 *
 * Nothing renews by itself: each payment buys one month or one year, which is
 * why there is no subscription here to cancel.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Glass from '../components/Glass';
import { CheckIcon, CrownIcon, SparkleIcon, StarIcon } from '../components/Icons';
import PayCard, { type Buying } from '../components/PayCard';
import { Btn, Lede, Page, SectionTitle, Segment, Sheet, Stagger, Tag, useToast } from '../components/kit';
import { call } from '../api';
import { storeName, storePrices } from '../iap';
import { refresh } from '../money';
import { useWork } from '../net';
import { IAP_PRODUCT_IDS, PLANS, PLAN_IDS, pkr, planPrice, productIdFor, usd, type PlanId } from '../plans';
import { useDb } from '../store';
import { C, R } from '../theme';

const FAQ: Array<[string, string]> = [
  ['Does it renew by itself?', 'No. Each payment buys one month, or one year. Nothing is charged again unless you pay again.'],
  ['What happens when it runs out?', 'Vexa stops working and nothing is deleted. Pay again and she picks up where she left off.'],
  ['Do you bill in rupees?', 'In Pakistan, yes — the store charges in rupees, at about 280 to the dollar.'],
  [
    'Who takes the payment?',
    'Apple or Google, with the payment method already on your phone. Your receipt comes from them, and nothing is ever charged again on its own.',
  ],
];

const ends = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export default function ProPlans() {
  const data = useDb();
  const work = useWork();
  const [toast, say] = useToast();

  const [yearly, setYearly] = useState(false);
  /** True once this customer's own three days at today's price are over. */
  const [raised, setRaised] = useState(false);
  const [buying, setBuying] = useState<Exclude<Buying, { kind: 'viral' }> | null>(null);
  const [why, setWhy] = useState<PlanId | null>(null);
  /** What the stores say these cost, by product id. Empty until they answer. */
  const [listed, setListed] = useState<Record<string, string>>({});

  const billing = yearly ? 'year' : 'month';

  // What the store will charge, which is the figure a customer must be shown.
  useEffect(() => {
    let gone = false;
    void storePrices(IAP_PRODUCT_IDS).then((found) => {
      if (!gone) setListed(found);
    });
    return () => {
      gone = true;
    };
  }, []);

  // The price clock is the customer's own, kept on the server.
  useEffect(() => {
    const a = data.account;
    if (!a) return;
    void call<{ raised: boolean }>('studioPriceClock', {}, a)
      .then((s) => setRaised(s.raised))
      .catch(() => setRaised(false));
  }, [data.account]);

  const live = data.me.access !== 'none';
  /** A store product carries one fixed price, so the clock can only raise
   *  the figures we show when the store has not quoted its own. */
  const clockApplies = raised && Object.keys(listed).length === 0;
  const bought = buying?.kind === 'plan' ? planPrice(buying.plan, buying.billing, clockApplies) : null;

  return (
    <>
      <Page bottom={30}>
        <Lede text="One price, everything included, no per-post charges. Each payment buys a month — nothing renews on its own." />

        {data.me.trialUsed || live ? null : (
          <Stagger>
            <Glass style={{ alignSelf: 'stretch', marginBottom: 12 }} radius={R.xl} lit>
              <View style={st.free}>
                <View style={st.freeHead}>
                  <SparkleIcon size={20} color={C.lime} />
                  <Text style={st.freeTitle}>Your first day is free</Text>
                  <Tag text="No charge" tone="green" />
                </View>
                <Text style={st.freeLine}>
                  The whole team for 24 hours. No card, no payment method, nothing to cancel — when the day is over
                  Vexa simply stops until you choose a plan. One free day per account.
                </Text>
                <Btn label="Start my free day" onPress={() => setBuying({ kind: 'trial' })} full />
              </View>
            </Glass>
          </Stagger>
        )}

        <Stagger>
          <Glass style={{ alignSelf: 'stretch' }} radius={R.xl} lit>
            <View style={st.now}>
              <CrownIcon size={24} />
              <View style={{ flex: 1 }}>
                <Text style={st.nowTitle}>
                  {data.me.access === 'none'
                    ? 'No plan running'
                    : data.me.access === 'trial'
                      ? 'Your free day is running'
                      : `You are on ${PLANS[data.me.plan!].short}`}
                </Text>
                <Text style={st.nowSub}>
                  {data.me.access === 'none'
                    ? 'Pick one below, or start with the free day.'
                    : data.me.access === 'trial'
                      ? `The whole team until ${ends(data.me.renews)} · nothing charged`
                      : `Paid to ${ends(data.me.renews)} · nothing renews by itself`}
                </Text>
              </View>
              <Tag
                text={data.me.access === 'none' ? 'None' : data.me.access === 'trial' ? 'Free day' : 'Running'}
                tone={data.me.access === 'none' ? 'dim' : data.me.access === 'trial' ? 'lime' : 'green'}
              />
            </View>
          </Glass>
        </Stagger>

        <View style={{ marginTop: 16 }}>
          <Segment
            items={[
              { key: 'month', label: 'Monthly' },
              { key: 'year', label: 'Yearly — $3/mo off' },
            ]}
            value={billing}
            onChange={(k) => setYearly(k === 'year')}
          />
        </View>

        {clockApplies ? <Text style={st.raised}>Your three days at the old price are over, so these are the new ones.</Text> : null}

        <SectionTitle text="PLANS" />

        {PLAN_IDS.map((id, i) => {
          const p = PLANS[id];
          const price = planPrice(id, billing, clockApplies);
          const mine = live && data.me.plan === id;
          return (
            <Stagger key={id} index={i} style={{ marginBottom: 11 }}>
              <Glass style={{ alignSelf: 'stretch' }} radius={R.xl} lit={id === 'all'}>
                <View style={st.plan}>
                  <View style={st.nameRow}>
                    <Text style={st.planName}>{id === 'all' ? 'The whole team subscription' : p.short}</Text>
                    {id === 'all' ? <Tag text="Most taken" tone="lime" /> : null}
                    {mine ? <Tag text="Your plan" tone="green" /> : null}
                  </View>
                  <Text style={st.planLine}>{p.tagline}</Text>

                  <View style={st.priceRow}>
                    <Text style={st.price}>{usd(price.month)}</Text>
                    <Text style={st.per}>/ month</Text>
                    {yearly ? <Tag text={`billed ${usd(price.charged)} a year`} /> : null}
                  </View>
                  <Text style={st.pkr}>
                    {listed[productIdFor(id, billing)]
                      ? `${listed[productIdFor(id, billing)]} charged by ${storeName()}`
                      : `PKR ${pkr(price.charged).toLocaleString('en-US')} in Pakistan`}
                  </Text>

                  <View style={{ gap: 7 }}>
                    {p.includes.slice(0, 4).map((h) => (
                      <View key={h} style={st.hasRow}>
                        <CheckIcon size={15} />
                        <Text style={st.hasText}>{h}</Text>
                      </View>
                    ))}
                  </View>
                  {p.includes.length > 4 ? (
                    <Btn label={`Everything ${p.short} does`} kind="ghost" small onPress={() => setWhy(id)} full />
                  ) : null}

                  <Btn
                    label={mine ? `Pay for another ${yearly ? 'year' : 'month'}` : `Take ${p.short} — ${usd(price.charged)}`}
                    icon={<SparkleIcon size={16} color="#0A1206" />}
                    onPress={() => setBuying({ kind: 'plan', plan: id, billing })}
                    full
                    style={{ marginTop: 4 }}
                  />
                </View>
              </Glass>
            </Stagger>
          );
        })}

        <SectionTitle text="WHAT PEOPLE ASK" />
        {FAQ.map(([q, a], i) => (
          <Stagger key={q} index={i} style={{ marginBottom: 9 }}>
            <Glass style={{ alignSelf: 'stretch' }} radius={R.md}>
              <View style={st.faq}>
                <View style={st.faqHead}>
                  <StarIcon size={15} />
                  <Text style={st.faqQ}>{q}</Text>
                </View>
                <Text style={st.faqA}>{a}</Text>
              </View>
            </Glass>
          </Stagger>
        ))}
      </Page>

      {buying ? (
        <PayCard
          open={!!buying}
          buying={buying}
          what={
            buying.kind === 'trial'
              ? 'One day free — the whole team'
              : buying.kind === 'plan'
                ? `${PLANS[buying.plan].short} — ${buying.billing === 'year' ? 'one year' : '30 days'}`
                : `${buying.days} credits`
          }
          amount={bought?.charged ?? 0}
          onClose={() => setBuying(null)}
          onPaid={() => {
            void work.run(refresh);
            say(buying.kind === 'trial' ? 'Your free day has started' : 'Paid — Vexa is on');
            setBuying(null);
          }}
        />
      ) : null}

      <Sheet open={!!why} onClose={() => setWhy(null)} title={why ? PLANS[why].name : ''}>
        <View style={{ gap: 9 }}>
          {(why ? PLANS[why].includes : []).map((h, i) => (
            <Stagger key={h} index={i}>
              <Glass style={{ alignSelf: 'stretch' }} radius={R.md}>
                <View style={st.whyRow}>
                  <CheckIcon size={16} />
                  <Text style={st.hasText}>{h}</Text>
                </View>
              </Glass>
            </Stagger>
          ))}
        </View>
      </Sheet>

      {toast}
    </>
  );
}

const st = StyleSheet.create({
  free: { padding: 16, gap: 11 },
  freeHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  freeTitle: { color: C.text, fontSize: 16, fontWeight: '900', flex: 1 },
  freeLine: { color: C.textDim, fontSize: 12, lineHeight: 17.5 },

  now: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
  nowTitle: { color: C.text, fontSize: 16, fontWeight: '900' },
  nowSub: { color: C.textDim, fontSize: 12, marginTop: 3 },

  raised: { color: '#FFC24B', fontSize: 11.5, fontWeight: '700', marginTop: 10, lineHeight: 16 },

  plan: { padding: 16, gap: 12 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  planName: { color: C.text, fontSize: 17, fontWeight: '900' },
  planLine: { color: C.textDim, fontSize: 12, marginTop: -4, lineHeight: 17 },

  priceRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 7 },
  price: { color: C.lime, fontSize: 30, fontWeight: '900' },
  per: { color: C.textDim, fontSize: 12.5, fontWeight: '700', marginBottom: 5 },
  pkr: { color: C.textFaint, fontSize: 11, marginTop: -8 },

  hasRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  hasText: { color: C.text, fontSize: 12.5, flex: 1 },

  faq: { padding: 13, gap: 7 },
  faqHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  faqQ: { color: C.text, fontSize: 13, fontWeight: '800', flex: 1 },
  faqA: { color: C.textDim, fontSize: 12, lineHeight: 17.5 },

  whyRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 13, paddingVertical: 11 },
});
