import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Glass from '../components/Glass';
import { CheckIcon, CrownIcon, SparkleIcon, StarIcon } from '../components/Icons';
import {
  Btn,
  Confirm,
  Lede,
  Page,
  SectionTitle,
  Segment,
  Sheet,
  Stagger,
  Tag,
  useToast,
} from '../components/kit';
import PayCard from '../components/PayCard';
import { cancelPlan, PLANS, planPrice, record, useDb, type Plan } from '../store';
import { C, R } from '../theme';

const FAQ = [
  ['Can I stop whenever I like?', 'Yes. It runs to the end of the month you have paid for, then stops.'],
  ['What happens to my posts if I stop?', 'Anything already scheduled still goes out. Nothing new is written.'],
  ['Do you bill in rupees?', 'In Pakistan, yes — the card is charged in PKR, at 280 to the dollar.'],
];

const ends = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export default function ProPlans() {
  const data = useDb();
  const [toast, say] = useToast();

  const [yearly, setYearly] = useState(data.me.yearly);
  const [pick, setPick] = useState<Plan | null>(null);
  /** The plan the card screen is open for: a plan is paid for before it starts. */
  const [paying, setPaying] = useState<Plan | null>(null);
  /** The free day, which charges nothing but checks the card. */
  const [freeDay, setFreeDay] = useState(false);
  const [cancel, setCancel] = useState(false);
  const [why, setWhy] = useState<string[] | null>(null);

  const rate = (p: (typeof PLANS)[number]) => planPrice(p.key, yearly).month;
  const price = planPrice(paying ?? data.me.plan, yearly);

  return (
    <>
      <Page bottom={30}>
        <Lede text="One price, everything included, no per-post charges. Change or stop it from this screen whenever you like." />

        {data.me.trialUsed || data.me.access !== 'none' ? null : (
          <Stagger>
            <Glass style={{ alignSelf: 'stretch', marginBottom: 12 }} radius={R.xl} lit>
              <View style={st.free}>
                <View style={st.freeHead}>
                  <SparkleIcon size={20} color={C.lime} />
                  <Text style={st.freeTitle}>Your first day is free</Text>
                  <Tag text="No charge" tone="green" />
                </View>
                <Text style={st.freeLine}>
                  The whole team for 24 hours. Put in a real card so we know you are a real business — we hold half a
                  dollar in front of your bank for a second and give it straight back. Nothing is charged, and nothing
                  is charged when the day ends either.
                </Text>
                <Btn label="Start my free day" onPress={() => setFreeDay(true)} full />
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
                      : `You are on Vexa ${data.me.plan}`}
                </Text>
                <Text style={st.nowSub}>
                  {data.me.access === 'none'
                    ? 'Pick one below, or start with the free day.'
                    : data.me.access === 'trial'
                      ? `The whole team until ${ends(data.me.renews)} · nothing charged`
                      : `$${planPrice(data.me.plan, data.me.yearly).month} a month · ${
                          data.me.renewing ? 'renews' : 'ends'
                        } ${ends(data.me.renews)}`}
                </Text>
              </View>
              <Tag
                text={
                  data.me.access === 'none' ? 'None' : data.me.access === 'trial' ? 'Free day' : data.me.renewing ? 'Active' : 'Ending'
                }
                tone={data.me.access === 'none' ? 'dim' : data.me.access === 'trial' ? 'lime' : data.me.renewing ? 'green' : 'warn'}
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
            value={yearly ? 'year' : 'month'}
            onChange={(k) => setYearly(k === 'year')}
          />
        </View>

        <SectionTitle text="PLANS" />

        {PLANS.map((p, i) => {
          const mine = p.key === data.me.plan && data.me.access !== 'none';
          return (
            <Stagger key={p.key} index={i} style={{ marginBottom: 11 }}>
              <Glass style={{ alignSelf: 'stretch' }} radius={R.xl} lit={p.key === 'Pro'}>
                <View style={st.plan}>
                  <View style={st.planHead}>
                    <View style={{ flex: 1 }}>
                      <View style={st.nameRow}>
                        <Text style={st.planName}>Vexa {p.key}</Text>
                        {p.key === 'Pro' ? <Tag text="Most taken" tone="lime" /> : null}
                        {mine ? <Tag text="Your plan" tone="green" /> : null}
                      </View>
                      <Text style={st.planLine}>{p.line}</Text>
                    </View>
                  </View>

                  <View style={st.priceRow}>
                    <Text style={st.price}>${rate(p)}</Text>
                    <Text style={st.per}>/ month</Text>
                    {yearly ? <Tag text={`billed $${rate(p) * 12} a year`} /> : null}
                  </View>

                  <View style={{ gap: 7 }}>
                    {p.has.map((h) => (
                      <View key={h} style={st.hasRow}>
                        <CheckIcon size={15} />
                        <Text style={st.hasText}>{h}</Text>
                      </View>
                    ))}
                  </View>

                  {mine ? (
                    <Btn label="This is your plan" kind="ghost" onPress={() => setWhy(p.has)} full style={{ marginTop: 4 }} />
                  ) : (
                    <Btn
                      label={PLANS.findIndex((x) => x.key === p.key) > PLANS.findIndex((x) => x.key === data.me.plan) ? `Move up to ${p.key}` : `Move down to ${p.key}`}
                      icon={<SparkleIcon size={16} color="#0A1206" />}
                      onPress={() => setPick(p.key)}
                      full
                      style={{ marginTop: 4 }}
                    />
                  )}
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

        {/* Nothing to cancel when nothing is running, or when it is already ending. */}
        {data.me.access === 'paid' && data.me.renewing ? (
          <Btn label="Cancel my plan" kind="danger" onPress={() => setCancel(true)} full style={{ marginTop: 14 }} />
        ) : null}
      </Page>

      <Confirm
        open={!!pick}
        title={`Move to Vexa ${pick ?? ''}?`}
        line={
          pick
            ? `$${planPrice(pick, yearly).charged} taken on Stripe’s own page, then Vexa ${pick} starts straight away and runs for ${
                yearly ? 'a year' : '30 days'
              }. Days you have already paid for carry over.`
            : ''
        }
        cta={pick ? `Continue to the card` : 'Continue'}
        onCancel={() => setPick(null)}
        onConfirm={() => {
          setPaying(pick);
          setPick(null);
        }}
      />

      <PayCard
        open={freeDay}
        what="One day free — the whole team"
        plan={null}
        trial
        amount={0}
        buys={{ plan: 'Business', yearly: false, days: 1 }}
        onClose={() => setFreeDay(false)}
        onPaid={() => {
          data.me.trialUsed = true;
          record({
            agent: 'Vexa',
            text: 'Your free day has started — the whole team, 24 hours, nothing charged.',
            notice: {
              title: 'Your free day is on',
              line: 'Vexa Business for 24 hours. Your card was checked, not charged.',
              where: 'Vexa Pro',
            },
          });
          say('Your free day has started');
          setFreeDay(false);
        }}
      />

      <PayCard
        open={!!paying}
        what={`Vexa ${paying ?? ''} — ${yearly ? 'one year' : '30 days'}`}
        plan={PLANS.find((p) => p.key === paying)?.id ?? null}
        amount={price.charged}
        buys={paying ? { plan: paying, yearly, days: price.days } : null}
        onClose={() => setPaying(null)}
        onPaid={() => {
          record({
            agent: 'Vexa',
            text: `You paid $${price.charged} and moved to Vexa ${paying}${yearly ? ', billed yearly' : ''}.`,
            notice: {
              title: 'Payment taken',
              line: `Vexa ${paying} is on, paid to ${ends(data.me.renews)}.`,
              where: 'Billing',
            },
          });
          say(`You are on Vexa ${paying}`);
          setPaying(null);
        }}
      />

      <Confirm
        open={cancel}
        title="Cancel your plan?"
        line={`Vexa finishes what is already scheduled, then stops writing, answering and running ads on ${new Date(data.me.renews).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}.`}
        cta="Cancel plan"
        danger
        onCancel={() => setCancel(false)}
        onConfirm={() => {
          cancelPlan();
          setCancel(false);
          record({
            agent: 'Vexa',
            text: 'You cancelled the plan — she works to the end of what you have paid for.',
            notice: {
              title: 'Your plan will not renew',
              line: `Vexa works until ${ends(data.me.renews)}, then stops. You can turn it back on any time.`,
              where: 'Billing',
            },
          });
          say(`Cancelled — she works until ${ends(data.me.renews)}`);
        }}
      />

      <Sheet open={!!why} onClose={() => setWhy(null)} title="What your plan includes">
        <View style={{ gap: 9 }}>
          {(why ?? []).map((h, i) => (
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
  planHead: { flexDirection: 'row', alignItems: 'flex-start' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  planName: { color: C.text, fontSize: 17, fontWeight: '900' },
  planLine: { color: C.textDim, fontSize: 12, marginTop: 5, lineHeight: 17 },

  priceRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 7 },
  price: { color: C.lime, fontSize: 30, fontWeight: '900' },
  per: { color: C.textDim, fontSize: 12.5, fontWeight: '700', marginBottom: 5 },

  hasRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  hasText: { color: C.text, fontSize: 12.5, flex: 1 },

  faq: { padding: 13, gap: 7 },
  faqHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  faqQ: { color: C.text, fontSize: 13, fontWeight: '800', flex: 1 },
  faqA: { color: C.textDim, fontSize: 12, lineHeight: 17.5 },

  whyRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 13, paddingVertical: 11 },
});
