/**
 * The plans, as Vexa really sells them.
 *
 * Three plans, the server's own (`src/plans.ts` mirrors them): the Research
 * Assistant, Content, and the whole team. The words under each are hers, from
 * the pricing page. The stores sell each one at a fixed price, so the
 * website's price clock does not reach this screen. Where the store answers
 * with its own price, in the customer's own currency, that is shown too.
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
import { storeName, storePrices } from '../iap';
import { refresh } from '../money';
import { useWork } from '../net';
import { IAP_PRODUCT_IDS, PLANS, PLAN_IDS, TRIAL_PRODUCT, TRIAL_USD, pkr, planPrice, productIdFor, usd, type PlanId } from '../plans';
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
  const [buying, setBuying] = useState<Exclude<Buying, { kind: 'viral' }> | null>(null);
  const [why, setWhy] = useState<PlanId | null>(null);
  /** What the stores say these cost, by product id. Null until they answer, and empty where there is no store. */
  const [listed, setListed] = useState<Record<string, string> | null>(null);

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

  const live = data.me.access !== 'none';
  const bought = buying?.kind === 'plan' ? planPrice(buying.plan, buying.billing) : null;
  // The first day costs what the store says, and nothing where none sells it. Until the store answers the card names no
  // price, so that "free" never turns into a figure in front of them.
  // shortcut: pressed before the answer, or with no store in reach, the day is free. `studioAppTrial` can refuse it later.
  const dayPrice = listed?.[TRIAL_PRODUCT];
  const dayFree = listed !== null && !dayPrice;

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
                  <Text style={st.freeTitle}>{dayFree ? 'Your first day is free' : 'Your first day'}</Text>
                  {dayFree ? <Tag text="No charge" tone="green" /> : dayPrice ? <Tag text={dayPrice} tone="lime" /> : null}
                </View>
                <Text style={st.freeLine}>
                  The whole team for 24 hours. {dayFree ? 'No card, no payment method, nothing to cancel' : 'Nothing renews by itself'} —
                  when the day is over Vexa simply stops until you choose a plan. One first day per account.
                </Text>
                <Btn label="Start my first day" onPress={() => setBuying({ kind: dayPrice ? 'day' : 'trial' })} full />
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
                      ? 'Your first day is running'
                      : `You are on ${PLANS[data.me.plan!].short}`}
                </Text>
                <Text style={st.nowSub}>
                  {data.me.access === 'none'
                    ? data.me.trialUsed
                      ? 'Pick one below to start.'
                      : 'Pick one below, or start with your first day.'
                    : data.me.access === 'trial'
                      ? `The whole team until ${ends(data.me.renews)} · nothing renews by itself`
                      : `Paid to ${ends(data.me.renews)} · nothing renews by itself`}
                </Text>
              </View>
              <Tag
                text={data.me.access === 'none' ? 'None' : data.me.access === 'trial' ? 'First day' : 'Running'}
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

        <SectionTitle text="PLANS" />

        {PLAN_IDS.map((id, i) => {
          const p = PLANS[id];
          const price = planPrice(id, billing);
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
                    {listed?.[productIdFor(id, billing)]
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
              : buying.kind === 'day'
                ? 'One day — the whole team'
                : buying.kind === 'plan'
                  ? `${PLANS[buying.plan].short} — ${buying.billing === 'year' ? 'one year' : '30 days'}`
                  : `${buying.days} credits`
          }
          amount={buying.kind === 'day' ? TRIAL_USD : (bought?.charged ?? 0)}
          onClose={() => setBuying(null)}
          onPaid={() => {
            void work.run(refresh);
            say(data.me.access === 'trial' ? 'Your first day has started' : 'Paid — Vexa is on');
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
