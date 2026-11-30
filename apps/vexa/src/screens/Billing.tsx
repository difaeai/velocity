/**
 * Billing: what is running, what it cost, and every payment the server has.
 *
 * Nothing on this screen is made up. The plan and its dates come from the
 * customer's own workspace, the history is `studioPayments` read back, and
 * buying opens the store's own payment sheet. A purchase the backend has not
 * confirmed yet shows as being checked, because that is what it is.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Glass from '../components/Glass';
import { CardIcon, CheckCircleIcon, ClockIcon, CrownIcon, ShieldIcon } from '../components/Icons';
import PayCard from '../components/PayCard';
import { Btn, Empty, Lede, LoadingBar, Page, SectionTitle, SkeletonList, SlowNote, Stagger, Tag, useToast } from '../components/kit';
import { refresh } from '../money';
import { useWork } from '../net';
import { storeName } from '../iap';
import { PLANS, PLAN_IDS, pkr, planPrice, usd, type PlanId } from '../plans';
import { useDb } from '../store';
import { C, R } from '../theme';

const date = (at: number) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const day = (at: number) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** Where a payment came from, in the words the customer would use. */
const how = (method: string): string =>
  method === 'app-store' ? 'App Store' : method === 'play-store' ? 'Google Play' : method === 'card' ? 'Card' : method === 'app' ? 'Free day' : 'Bank transfer';

export default function Billing({ onOpen }: { onOpen?: (title: string) => void }) {
  const data = useDb();
  const work = useWork();
  const [toast, say] = useToast();
  const [pay, setPay] = useState(false);

  // The screen is only ever as fresh as the last read, so it reads on arrival.
  useEffect(() => {
    void work.run(refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const plan = data.me.plan;
  // A plan no longer sold still runs, but what can be bought again is one of the three.
  const sellable = plan && PLAN_IDS.includes(plan as PlanId) ? (plan as PlanId) : null;
  const price = plan ? planPrice(plan, data.me.yearly ? 'year' : 'month') : null;
  const what = plan ? `${PLANS[plan].short} — ${data.me.yearly ? 'one year' : '30 days'}` : '';
  const waiting = data.payments.find((p) => p.status === 'pending' && p.method !== 'bank');

  return (
    <>
      <LoadingBar active={work.busy} />
      <Page bottom={30}>
        <Lede text="What is running, how you pay for it, and every payment Vexa has taken." />

        <SlowNote visible={work.slow} />

        <Stagger>
          <Glass style={{ alignSelf: 'stretch' }} radius={R.xl} lit>
            <View style={st.plan}>
              <View style={st.planHead}>
                <CrownIcon size={22} />
                <View style={{ flex: 1 }}>
                  <Text style={st.planName}>
                    {data.me.access === 'none' ? 'No plan running' : data.me.access === 'trial' ? 'Free day' : PLANS[plan!].short}
                  </Text>
                  <Text style={st.planSub}>
                    {data.me.access === 'none'
                      ? 'Nothing is being billed'
                      : data.me.access === 'trial'
                        ? 'The whole team · nothing charged'
                        : `${usd(PLANS[plan!].usd)} a month`}
                  </Text>
                </View>
                <Tag
                  text={data.me.access === 'none' ? 'None' : data.me.access === 'trial' ? 'Free day' : 'Running'}
                  tone={data.me.access === 'none' ? 'dim' : data.me.access === 'trial' ? 'lime' : 'green'}
                />
              </View>
              <Text style={st.planNote}>
                {data.me.access === 'none'
                  ? 'Choose a plan and Vexa starts the moment the store confirms it.'
                  : data.me.access === 'trial'
                    ? `Your free day ends ${date(data.me.renews)}. Nothing is charged when it does — pay for a month to carry on.`
                    : `Paid to ${date(data.me.renews)}. Nothing renews by itself: pay again whenever you want another month.`}
              </Text>
              <Btn
                label={data.me.access === 'paid' ? 'Change plan' : 'See the plans'}
                kind="ghost"
                small
                onPress={() => onOpen?.('Subscription')}
                full
              />
            </View>
          </Glass>
        </Stagger>

        <SectionTitle text="BUY A MONTH" />
        <Stagger>
          <Glass style={{ alignSelf: 'stretch' }} radius={R.lg} lit>
            {waiting ? (
              <View style={st.pay}>
                <View style={st.payHead}>
                  <ClockIcon size={20} />
                  <Text style={st.payTitle}>Confirming your payment</Text>
                </View>
                <Text style={st.payLine}>
                  It takes a few seconds. Your plan switches on by itself — there is nobody to wait for.
                </Text>
                <Btn label="Check again" kind="ghost" small busy={work.busy} onPress={() => void work.run(refresh)} full />
              </View>
            ) : sellable && price ? (
              <View style={st.pay}>
                <View style={st.payHead}>
                  <CardIcon size={20} />
                  <Text style={st.payTitle}>
                    {usd(price.charged)} for {data.me.yearly ? 'a year' : '30 days'}
                  </Text>
                </View>
                <Text style={st.payLine}>
                  {what}. {storeName()} takes the payment with the method already on your phone — about PKR{' '}
                  {pkr(price.charged).toLocaleString('en-US')} — and it is where you cancel or change it.
                </Text>
                <Btn label={`Continue with ${storeName()}`} onPress={() => setPay(true)} full />
              </View>
            ) : (
              <View style={st.pay}>
                <View style={st.payHead}>
                  <CardIcon size={20} />
                  <Text style={st.payTitle}>Choose a plan first</Text>
                </View>
                <Text style={st.payLine}>Pick what Vexa should do for you, and paying comes next.</Text>
                <Btn label="See the plans" onPress={() => onOpen?.('Subscription')} full />
              </View>
            )}
          </Glass>
        </Stagger>

        <SectionTitle text="PAYMENTS" right={data.payments.length ? <Tag text={`${data.payments.length}`} tone="lime" /> : undefined} />
        {work.busy && !data.payments.length ? (
          <SkeletonList rows={3} />
        ) : data.payments.length === 0 ? (
          <Empty icon={<CardIcon size={24} />} title="Nothing paid yet" line="Every payment you make shows up here." />
        ) : (
          data.payments.map((p, i) => (
            <Stagger key={p.id} index={i} style={{ marginBottom: 9 }}>
              <Glass style={{ alignSelf: 'stretch' }} radius={R.md} lit={p.status === 'pending'}>
                <View style={st.pmt}>
                  <View style={{ flex: 1 }}>
                    <Text style={st.pmtWhat}>{p.what}</Text>
                    <Text style={st.pmtSub}>
                      {day(p.at)} · {how(p.method)}
                      {p.ref ? ` · ${p.ref}` : ''}
                    </Text>
                    {p.note ? <Text style={p.status === 'refused' ? st.pmtBad : st.pmtNote}>{p.note}</Text> : null}
                  </View>
                  <Text style={st.pmtAmount}>{usd(p.amount)}</Text>
                  {p.status === 'approved' ? (
                    <CheckCircleIcon size={18} />
                  ) : (
                    <Tag text={p.status === 'refused' ? 'Not taken' : 'Being checked'} tone={p.status === 'refused' ? 'bad' : 'warn'} />
                  )}
                </View>
              </Glass>
            </Stagger>
          ))
        )}

        <SectionTitle text="THE ACCOUNT" />
        <Stagger>
          <Glass style={{ alignSelf: 'stretch' }} radius={R.lg}>
            <View style={st.detail}>
              <View style={{ flex: 1 }}>
                <Text style={st.detailName}>{data.me.business || 'Your business'}</Text>
                <Text style={st.detailSub}>{data.me.email}</Text>
              </View>
              <Tag text={data.account?.emailVerified ? 'Verified' : 'Unverified'} tone={data.account?.emailVerified ? 'green' : 'warn'} />
            </View>
          </Glass>
        </Stagger>

        <Stagger>
          <Glass style={{ alignSelf: 'stretch', marginTop: 12 }} radius={R.md}>
            <View style={st.safe}>
              <ShieldIcon size={19} />
              <Text style={st.safeText}>
                Payments made in the app stay with {storeName()}, where your subscriptions are managed. Vexa never sees
                your card and keeps nothing of it.
              </Text>
            </View>
          </Glass>
        </Stagger>
      </Page>

      {sellable && price ? (
        <PayCard
          open={pay}
          buying={{ kind: 'plan', plan: sellable, billing: data.me.yearly ? 'year' : 'month' }}
          what={what}
          amount={price.charged}
          onClose={() => setPay(false)}
          onPaid={() => say('Paid — your plan is on')}
        />
      ) : null}

      {toast}
    </>
  );
}

const st = StyleSheet.create({
  plan: { padding: 16, gap: 10 },
  planHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  planName: { color: C.text, fontSize: 17, fontWeight: '900' },
  planSub: { color: C.textDim, fontSize: 12, marginTop: 2 },
  planNote: { color: C.textDim, fontSize: 11.5, lineHeight: 17 },

  pay: { padding: 15, gap: 10 },
  payHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  payTitle: { color: C.text, fontSize: 14.5, fontWeight: '900', flex: 1 },
  payLine: { color: C.textDim, fontSize: 12, lineHeight: 17.5 },

  pmt: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 13, paddingVertical: 12 },
  pmtWhat: { color: C.text, fontSize: 13.5, fontWeight: '800' },
  pmtSub: { color: C.textDim, fontSize: 11, marginTop: 2 },
  pmtNote: { color: C.textDim, fontSize: 11, marginTop: 3, lineHeight: 15.5 },
  pmtBad: { color: '#FF7A7A', fontSize: 11, marginTop: 3, lineHeight: 15.5 },
  pmtAmount: { color: C.text, fontSize: 14, fontWeight: '900' },

  detail: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  detailName: { color: C.text, fontSize: 14, fontWeight: '800' },
  detailSub: { color: C.textDim, fontSize: 11.5, marginTop: 3 },

  safe: { flexDirection: 'row', alignItems: 'center', gap: 11, padding: 13 },
  safeText: { color: C.textDim, fontSize: 11.5, flex: 1, lineHeight: 16 },
});
