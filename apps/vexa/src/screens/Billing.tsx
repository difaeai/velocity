import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Glass from '../components/Glass';
import { CardIcon, CheckCircleIcon, CopyIcon, CrownIcon, DownloadIcon, ShieldIcon } from '../components/Icons';
import PayCard from '../components/PayCard';
import {
  Btn,
  Empty,
  Field,
  IconBtn,
  Lede,
  LoadingBar,
  Page,
  SectionTitle,
  Segment,
  Sheet,
  SkeletonList,
  SlowNote,
  Stagger,
  Tag,
  useToast,
} from '../components/kit';
import { useAction, useLoad } from '../net';
import { BANK, commit, pkr, PLANS, planPrice, record, startPayment, useDb } from '../store';
import { C, R } from '../theme';

const date = (at: number) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export default function Billing({ onOpen }: { onOpen?: (title: string) => void }) {
  const data = useDb();
  const load = useLoad(900);
  const told = useAction();
  const [toast, say] = useToast();

  const [how, setHow] = useState<'card' | 'bank'>('card');
  const [pay, setPay] = useState(false);
  const [bank, setBank] = useState(false);
  const [ref, setRef] = useState('');
  const [err, setErr] = useState('');
  const [details, setDetails] = useState(false);
  const [biz, setBiz] = useState(data.me.business);
  const [city, setCity] = useState(data.me.city);

  const price = planPrice(data.me.plan, data.me.yearly);
  const period = data.me.yearly ? 'one year' : '30 days';
  const what = `Vexa ${data.me.plan} — ${period}`;

  const tellUs = () => {
    if (ref.trim().length < 6) return setErr('Put the transaction id from your transfer here.');
    told.run(1500, () => {
      startPayment({ what, amount: price.charged, method: 'bank', buys: null, ref: ref.trim() });
      record({ agent: 'Vexa', text: `You sent PKR ${pkr(price.charged).toLocaleString('en-US')} by transfer for ${what}.` });
      setBank(false);
      setRef('');
      setErr('');
      say('Sent — someone checks it within a day');
    });
  };

  return (
    <>
      <LoadingBar active={load.loading} />
      <Page bottom={30}>
        <Lede text="Your plan, how you pay for it, and every payment Vexa has taken." />

        <SlowNote visible={load.slow} />

        <Stagger>
          <Glass style={{ alignSelf: 'stretch' }} radius={R.xl} lit>
            <View style={st.plan}>
              <View style={st.planHead}>
                <CrownIcon size={22} />
                <View style={{ flex: 1 }}>
                  <Text style={st.planName}>
                    {data.me.access === 'none' ? 'No plan running' : data.me.access === 'trial' ? 'Free day' : `Vexa ${data.me.plan}`}
                  </Text>
                  <Text style={st.planSub}>
                    {data.me.access === 'none'
                      ? 'Nothing is being billed'
                      : data.me.access === 'trial'
                        ? 'The whole team · nothing charged'
                        : `$${price.month} a month · ${data.me.yearly ? 'billed yearly' : 'billed monthly'}`}
                  </Text>
                </View>
                <Tag
                  text={
                    data.me.access === 'none' ? 'None' : data.me.access === 'trial' ? 'Free day' : data.me.renewing ? 'Active' : 'Ending'
                  }
                  tone={data.me.access === 'none' ? 'dim' : data.me.access === 'trial' ? 'lime' : data.me.renewing ? 'green' : 'warn'}
                />
              </View>
              <Text style={st.planNote}>
                {data.me.access === 'none'
                  ? 'Your last plan ended ' + date(data.me.renews) + '. Pay below and Vexa starts again at once.'
                  : data.me.access === 'trial'
                    ? `Your free day ends ${date(data.me.renews)}. Nothing is charged when it does — choose a plan to carry on.`
                    : data.me.renewing
                      ? `Renews ${date(data.me.renews)}. Cancel any time; it runs to the end of what you have paid for.`
                      : `Ends ${date(data.me.renews)} and will not renew. Pay again any time to keep her working.`}
              </Text>
              <Btn
                label={data.me.access === 'paid' ? 'Change plan' : 'See the plans'}
                kind="ghost"
                small
                onPress={() => onOpen?.('Vexa Pro')}
                full
              />
            </View>
          </Glass>
        </Stagger>

        <SectionTitle text="HOW YOU PAY" />
        <Segment
          items={[
            { key: 'card', label: 'Card' },
            { key: 'bank', label: 'Bank transfer' },
          ]}
          value={how}
          onChange={setHow}
        />

        {how === 'card' ? (
          <Stagger style={{ marginTop: 12 }}>
            <Glass style={{ alignSelf: 'stretch' }} radius={R.lg} lit>
              <View style={st.pay}>
                <View style={st.payHead}>
                  <CardIcon size={20} />
                  <Text style={st.payTitle}>
                    Pay ${price.charged} by card{data.me.yearly ? ' for the year' : ''}
                  </Text>
                </View>
                <Text style={st.payLine}>
                  Visa, Mastercard or Amex from any country, typed here and taken at once. {what}. Your plan is on the
                  moment the bank says yes.
                </Text>
                <Btn label={`Pay $${price.charged} by card`} onPress={() => setPay(true)} full />
                <Text style={st.payNote}>In Pakistan the card is charged PKR {pkr(price.charged).toLocaleString('en-US')}.</Text>
              </View>
            </Glass>
          </Stagger>
        ) : (
          <Stagger style={{ marginTop: 12 }}>
            <Glass style={{ alignSelf: 'stretch' }} radius={R.lg}>
              <View style={st.bank}>
                <Text style={st.bankLede}>
                  Send PKR {pkr(price.charged).toLocaleString('en-US')} to this account, then tell Vexa. A human checks it
                  inside a day.
                </Text>
                {BANK.map(([k, v]) => (
                  <View key={k} style={st.bankRow}>
                    <Text style={st.bankKey}>{k}</Text>
                    <Text style={st.bankVal}>{v}</Text>
                  </View>
                ))}
                <View style={st.bankBtns}>
                  <Btn label="Copy details" kind="ghost" icon={<CopyIcon size={15} />} small onPress={() => say('Copied')} style={{ flex: 1 }} />
                  <Btn label="I have paid" small onPress={() => setBank(true)} style={{ flex: 1 }} />
                </View>
                <Text style={st.bankNote}>Bank transfer only — no easypaisa or JazzCash. Amounts in PKR inside Pakistan.</Text>
              </View>
            </Glass>
          </Stagger>
        )}

        <SectionTitle text="PAYMENTS" right={<Tag text={`${data.payments.length}`} tone="lime" />} />
        {load.loading ? (
          <SkeletonList rows={3} />
        ) : data.payments.length === 0 ? (
          <Empty icon={<CardIcon size={24} />} title="Nothing paid yet" line="Your first payment shows up here with its receipt." />
        ) : (
          data.payments.map((p, i) => (
            <Stagger key={p.id} index={i} style={{ marginBottom: 9 }}>
              <Glass style={{ alignSelf: 'stretch' }} radius={R.md} lit={p.status === 'pending'}>
                <View style={st.pmt}>
                  <View style={{ flex: 1 }}>
                    <Text style={st.pmtWhat}>{p.what}</Text>
                    <Text style={st.pmtSub}>
                      {date(p.at)} · {p.card ?? 'Bank transfer'}
                      {p.ref ? ` · ${p.ref}` : ''}
                    </Text>
                    {p.note ? <Text style={st.pmtNote}>{p.note}</Text> : null}
                  </View>
                  <Text style={st.pmtAmount}>${p.amount}</Text>
                  {p.status === 'approved' ? (
                    <>
                      <CheckCircleIcon size={18} />
                      {/* A free day's card check has no receipt: no money changed hands. */}
                      {p.receipt ? (
                        <IconBtn size={32} onPress={() => say(`${p.receipt} downloaded`)}>
                          <DownloadIcon size={15} />
                        </IconBtn>
                      ) : null}
                    </>
                  ) : (
                    <Tag text={p.status === 'refused' ? 'Refused' : 'Being checked'} tone={p.status === 'refused' ? 'bad' : 'warn'} />
                  )}
                </View>
              </Glass>
            </Stagger>
          ))
        )}

        <SectionTitle text="BILLING DETAILS" />
        <Stagger>
          <Glass style={{ alignSelf: 'stretch' }} radius={R.lg} onPress={() => setDetails(true)}>
            <View style={st.detail}>
              <View style={{ flex: 1 }}>
                <Text style={st.detailName}>{data.me.business}</Text>
                <Text style={st.detailSub}>
                  {data.me.city}, Pakistan · {data.me.email}
                </Text>
              </View>
              <Tag text="Edit" tone="lime" />
            </View>
          </Glass>
        </Stagger>

        <Stagger>
          <Glass style={{ alignSelf: 'stretch', marginTop: 12 }} radius={R.md}>
            <View style={st.safe}>
              <ShieldIcon size={19} />
              <Text style={st.safeText}>
                Your card number goes straight to the payment provider. Vexa keeps the brand and the last four digits,
                never the number.
              </Text>
            </View>
          </Glass>
        </Stagger>
      </Page>

      <PayCard
        open={pay}
        what={what}
        plan={PLANS.find((p) => p.key === data.me.plan)?.id ?? null}
        amount={price.charged}
        buys={{ plan: data.me.plan, yearly: data.me.yearly, days: price.days }}
        onClose={() => setPay(false)}
        onPaid={() => {
          record({
            agent: 'Vexa',
            text: `You paid $${price.charged} for ${what}.`,
            notice: {
              title: 'Payment taken',
              line: `Vexa ${data.me.plan} is paid to ${date(data.me.renews)}.`,
              where: 'Billing',
            },
          });
          say('Paid — your plan is on');
        }}
      />

      {/* the transfer, told */}
      <Sheet open={bank} onClose={() => setBank(false)} title="Tell us about the transfer">
        <Field label="AMOUNT" value={pkr(price.charged).toLocaleString('en-US')} onChangeText={() => {}} prefix="PKR" locked />
        <Field
          label="REFERENCE / TRANSACTION ID"
          value={ref}
          onChangeText={(v) => {
            setRef(v);
            setErr('');
          }}
          placeholder="e.g. 884512309"
        />
        {err ? <Text style={st.err}>{err}</Text> : null}
        {told.slow ? <Text style={st.slow}>Slow connection — still sending.</Text> : null}
        <Btn label={told.busy ? 'Sending…' : 'Send for checking'} busy={told.busy} onPress={tellUs} full />
      </Sheet>

      {/* update billing details */}
      <Sheet open={details} onClose={() => setDetails(false)} title="Billing details">
        <Field label="BUSINESS NAME" value={biz} onChangeText={setBiz} />
        <Field label="CITY" value={city} onChangeText={setCity} />
        <Btn
          label="Save details"
          onPress={() => {
            data.me.business = biz.trim() || data.me.business;
            data.me.city = city.trim() || data.me.city;
            commit();
            setDetails(false);
            say('Details saved');
          }}
          full
        />
      </Sheet>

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
  payNote: { color: C.textFaint, fontSize: 11, lineHeight: 16 },

  bank: { padding: 15, gap: 9 },
  bankLede: { color: C.textDim, fontSize: 12, lineHeight: 17 },
  bankRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  bankKey: { color: C.textFaint, fontSize: 11.5, fontWeight: '700' },
  bankVal: { color: C.text, fontSize: 12.5, fontWeight: '700', flex: 1, textAlign: 'right' },
  bankBtns: { flexDirection: 'row', gap: 9, marginTop: 6 },
  bankNote: { color: C.textFaint, fontSize: 11, lineHeight: 16 },

  pmt: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 13, paddingVertical: 12 },
  pmtWhat: { color: C.text, fontSize: 13.5, fontWeight: '800' },
  pmtSub: { color: C.textDim, fontSize: 11, marginTop: 2 },
  pmtNote: { color: '#FF7A7A', fontSize: 11, marginTop: 3, lineHeight: 15.5 },
  pmtAmount: { color: C.text, fontSize: 14, fontWeight: '900' },

  detail: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  detailName: { color: C.text, fontSize: 14, fontWeight: '800' },
  detailSub: { color: C.textDim, fontSize: 11.5, marginTop: 3 },

  safe: { flexDirection: 'row', alignItems: 'center', gap: 11, padding: 13 },
  safeText: { color: C.textDim, fontSize: 11.5, flex: 1, lineHeight: 16 },

  err: { color: '#FF7A7A', fontSize: 12.5, fontWeight: '700', marginBottom: 8 },
  slow: { color: '#FFC24B', fontSize: 11.5, fontWeight: '700', marginBottom: 8 },
});
