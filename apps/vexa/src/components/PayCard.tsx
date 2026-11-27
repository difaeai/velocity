/**
 * The payment screen: a card typed in the app and charged there and then.
 *
 * Nobody is sent to a web page. What happens on Submit, for a plan, is real:
 * `studioCardPay` prices it on the server and hands back a PaymentIntent, the
 * card goes from this phone straight to Stripe (`src/stripe.ts`), and what the
 * gateway says decides whether the plan goes on. Velocity's own backend never
 * sees the number, and neither does this app past the moment it is sent.
 *
 * The card is checked here first — the checksum, the expiry, the CVC — so an
 * obvious typo is answered at once instead of by the bank.
 */
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError, call, signIn, tokenStale } from '../api';
import { useWork } from '../net';
import { approvePayment, cardBrand, cardFault, chargeCard, pkr, refusePayment, signedIn, startPayment, useDb, type Payment, type PlanId } from '../store';
import { payWithCard } from '../stripe';
import { C } from '../theme';
import { CardIcon, PersonIcon, ShieldIcon } from './Icons';
import { Btn, Field, Sheet, Tag } from './kit';

/** The number in fours as it is typed; Amex is 4-6-5 on the card itself. */
function group(digits: string): string {
  if (cardBrand(digits) === 'Amex') return digits.replace(/^(\d{4})(\d{0,6})(\d{0,5}).*$/, (_, a, b, c) => [a, b, c].filter(Boolean).join(' '));
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

export default function PayCard({
  open,
  what,
  amount,
  plan,
  buys,
  onClose,
  onPaid,
}: {
  open: boolean;
  /** What is being bought, as the row and the receipt read it. */
  what: string;
  /** In dollars, as the screen quoted it. The server's own figure wins once it answers. */
  amount: number;
  /** The server's id for the plan being bought, or null for anything it does not sell yet. */
  plan: PlanId | null;
  /** The plan this buys locally, or null for credits. */
  buys: Payment['buys'];
  onClose: () => void;
  /** The money is in: switch on what was paid for. */
  onPaid: (pay: Payment) => void;
}) {
  const data = useDb();
  const work = useWork();
  const [email, setEmail] = useState(data.me.email);
  const [password, setPassword] = useState('');
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  const [exp, setExp] = useState('');
  const [cvc, setCvc] = useState('');
  const [fault, setFault] = useState('');

  const digits = number.replace(/\D/g, '');
  const brand = cardBrand(digits);
  const amex = brand === 'Amex';
  /** A plan is charged for real, so it needs the account the charge belongs to. */
  const payer = data.account && !tokenStale(data.account) ? data.account : null;
  const needsAccount = plan !== null && !payer;

  const clear = () => {
    setNumber('');
    setName('');
    setExp('');
    setCvc('');
    setPassword('');
    setFault('');
  };

  const close = () => {
    clear();
    onClose();
  };

  const enter = () =>
    work.run(async () => {
      setFault('');
      try {
        signedIn(await signIn(email, password));
        setPassword('');
      } catch (e) {
        setFault(e instanceof ApiError ? e.message : 'Signing in did not work. Try again.');
      }
    });

  const submit = () =>
    work.run(async () => {
      const card = { number, name, exp, cvc };
      const wrong = cardFault(card);
      if (wrong) return setFault(wrong);
      setFault('');

      // Credits are not on the server yet, so they keep the pretend answer.
      if (!plan) {
        const answer = chargeCard(card);
        const pay = startPayment({ what, amount, method: 'card', buys, ref: answer.ref, card: answer.card });
        if (!answer.ok) {
          refusePayment(pay.id, answer.reason ?? 'The payment did not go through.');
          return setFault(answer.reason ?? 'The payment did not go through.');
        }
        approvePayment(pay.id);
        clear();
        onClose();
        return onPaid(pay);
      }
      // A plan is never answered locally: if the hour ran out while this sheet
      // was open, sign in again rather than pretending the money arrived.
      if (!payer) {
        signedIn(null);
        return setFault('Your sign-in timed out. Sign in again to pay.');
      }

      try {
        // The price is the server's, never this screen's: it holds the customer's
        // own price clock, and a client that names its own price is a free plan.
        const quote = await call<{ clientSecret: string; publishableKey: string; amountUsd: number }>(
          'studioCardPay',
          { plan, billing: buys?.yearly ? 'year' : 'month' },
          payer,
        );
        const pay = startPayment({
          what,
          amount: quote.amountUsd,
          method: 'card',
          buys,
          card: `${brand} •••• ${digits.slice(-4)}`,
        });
        const paid = await payWithCard(quote.clientSecret, quote.publishableKey, card);
        if (!paid.ok) {
          refusePayment(pay.id, paid.reason);
          return setFault(paid.reason);
        }
        pay.ref = paid.ref;
        approvePayment(pay.id);
        clear();
        onClose();
        onPaid(pay);
      } catch (e) {
        // An hour-old token is the one failure worth fixing for them.
        if (e instanceof ApiError && /unauthenticated/i.test(e.message)) signedIn(null);
        setFault(e instanceof Error ? e.message : 'The payment did not go through.');
      }
    });

  return (
    <Sheet open={open} onClose={close} title={`Pay $${amount}`}>
      <View style={st.head}>
        <CardIcon size={20} />
        <View style={{ flex: 1 }}>
          <Text style={st.what}>{what}</Text>
          <Text style={st.sub}>
            ${amount} · PKR {pkr(amount).toLocaleString('en-US')}
          </Text>
        </View>
        {digits.length >= 2 && brand !== 'Card' ? <Tag text={brand} tone="lime" /> : null}
      </View>

      {needsAccount ? (
        <>
          <Text style={st.why}>The payment goes on your Velocity account. Sign in with the email and password you use on the web.</Text>
          <Field label="EMAIL" value={email} onChangeText={setEmail} keyboard="email-address" placeholder="you@yourbusiness.com" />
          <Field label="PASSWORD" value={password} onChangeText={setPassword} placeholder="••••••••" secure />
          {fault ? <Text style={st.fault}>{fault}</Text> : null}
          {work.slow ? <Text style={st.slow}>Slow connection — still signing in.</Text> : null}
          <Btn label={work.busy ? 'Signing in…' : 'Sign in to pay'} busy={work.busy} onPress={enter} full />
        </>
      ) : (
        <>
          {payer ? (
            <View style={st.who}>
              <PersonIcon size={14} />
              <Text style={st.whoText}>Paying as {payer.email}</Text>
            </View>
          ) : null}

          <Field
            label="CARD NUMBER"
            value={group(digits)}
            onChangeText={(v) => {
              setNumber(v.replace(/\D/g, '').slice(0, amex ? 15 : 19));
              setFault('');
            }}
            keyboard="number-pad"
            placeholder="4242 4242 4242 4242"
          />
          <Field
            label="NAME ON CARD"
            value={name}
            onChangeText={(v) => {
              setName(v);
              setFault('');
            }}
            placeholder="Hassan Zahir"
          />
          <View style={st.twoUp}>
            <Field
              label="EXPIRY"
              value={exp}
              onChangeText={(v) => {
                const d = v.replace(/\D/g, '').slice(0, 4);
                setExp(d.length > 2 ? `${d.slice(0, 2)} / ${d.slice(2)}` : d);
                setFault('');
              }}
              keyboard="number-pad"
              placeholder="09 / 29"
              style={{ flex: 1 }}
            />
            <Field
              label="CVC"
              value={cvc}
              onChangeText={(v) => {
                setCvc(v.replace(/\D/g, '').slice(0, amex ? 4 : 3));
                setFault('');
              }}
              keyboard="number-pad"
              placeholder={amex ? '1234' : '123'}
              style={{ flex: 1 }}
            />
          </View>

          {fault ? <Text style={st.fault}>{fault}</Text> : null}
          {work.slow ? <Text style={st.slow}>The bank is slow to answer — still taking the payment.</Text> : null}

          <Btn label={work.busy ? 'Taking the payment…' : `Pay $${amount}`} busy={work.busy} onPress={submit} full />

          <View style={st.safe}>
            <ShieldIcon size={15} />
            <Text style={st.safeText}>
              The number goes from this phone straight to the payment provider. Vexa keeps the brand and the last four
              digits, nothing else.
            </Text>
          </View>
        </>
      )}
    </Sheet>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 11, marginBottom: 14 },
  what: { color: C.text, fontSize: 14, fontWeight: '800' },
  sub: { color: C.textDim, fontSize: 11.5, marginTop: 2 },

  why: { color: C.textDim, fontSize: 12, lineHeight: 17.5, marginBottom: 14 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 12 },
  whoText: { color: C.textFaint, fontSize: 11 },

  twoUp: { flexDirection: 'row', gap: 10 },
  fault: { color: '#FF7A7A', fontSize: 12.5, fontWeight: '700', marginBottom: 8, lineHeight: 17 },
  slow: { color: '#FFC24B', fontSize: 11.5, fontWeight: '700', marginBottom: 8 },

  safe: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 12 },
  safeText: { color: C.textFaint, fontSize: 10.5, flex: 1, lineHeight: 15 },
});
