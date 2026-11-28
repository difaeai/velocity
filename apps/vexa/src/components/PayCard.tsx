/**
 * The payment screen: a card typed in the app, answered there and then.
 *
 * Nobody is sent to a web page. For a plan it is real money: `studioCardPay`
 * prices it on the server and makes a PaymentIntent, the card goes from this
 * phone straight to Stripe (`src/stripe.ts`), and the gateway's answer decides
 * the screen. For the **free day** the same card is put in front of its issuer
 * for fifty cents and the hold is given straight back — proof the card is real,
 * will pay, and has something on it, with nothing charged.
 *
 * Velocity's own backend never sees the number, and nor does this app past the
 * moment it is sent. The card is checked here first — checksum, expiry, CVC —
 * so an obvious typo is answered in the field rather than by the bank.
 */
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError, call, refresh, signIn, tokenStale, type Account } from '../api';
import { useWork } from '../net';
import {
  approvePayment,
  cardBrand,
  cardFault,
  chargeCard,
  pkr,
  refusePayment,
  signedIn,
  startPayment,
  useDb,
  type Payment,
  type PlanId,
} from '../store';
import { payWithCard } from '../stripe';
import { C } from '../theme';
import { CardIcon, PersonIcon, ShieldIcon } from './Icons';
import { Btn, Field, Sheet, Tag } from './kit';

/** The number in fours as it is typed; Amex is 4-6-5 on the card itself. */
function group(digits: string): string {
  if (cardBrand(digits) === 'Amex') return digits.replace(/^(\d{4})(\d{0,6})(\d{0,5}).*$/, (_, a, b, c) => [a, b, c].filter(Boolean).join(' '));
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

const says = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export default function PayCard({
  open,
  what,
  amount,
  plan,
  buys,
  trial,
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
  /** What this buys locally, or null for credits. */
  buys: Payment['buys'];
  /** The free day: the card is checked and released, never charged. */
  trial?: boolean;
  onClose: () => void;
  /** The money is in — or the card passed: switch on what was paid for. */
  onPaid: (pay: Payment) => void;
}) {
  const data = useDb();
  const work = useWork();
  const [email, setEmail] = useState(data.me.email);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  const [exp, setExp] = useState('');
  const [cvc, setCvc] = useState('');
  const [fault, setFault] = useState('');
  const [note, setNote] = useState('');

  const digits = number.replace(/\D/g, '');
  const brand = cardBrand(digits);
  const amex = brand === 'Amex';
  /** Anything that touches the server needs the account the card belongs to. */
  const server = plan !== null || trial === true;
  const payer = data.account;
  const needsAccount = server && !payer;
  const hold = 0.5;

  const clear = () => {
    setNumber('');
    setName('');
    setExp('');
    setCvc('');
    setPassword('');
    setCode('');
    setCodeSent(false);
    setFault('');
    setNote('');
  };

  const close = () => {
    clear();
    onClose();
  };

  /** A token is good for an hour; this keeps one rather than asking again. */
  const fresh = async (account: Account): Promise<Account> => {
    if (!tokenStale(account)) return account;
    const next = await refresh(account);
    signedIn(next);
    return next;
  };

  /** The backend will not park a plan on an unproved address, so prove it here. */
  const sendCode = async (account: Account) => {
    await call('studioSendEmailCode', {}, account);
    setCodeSent(true);
    setFault('');
    setNote(`We sent a 6-digit code to ${account.email}. Type it in and your card is next.`);
  };

  const enter = () =>
    work.run(async () => {
      setFault('');
      try {
        const account = await signIn(email, password);
        signedIn(account);
        // The app was showing a made-up address while charging a real account.
        data.me.email = account.email;
        setPassword('');
      } catch (e) {
        setFault(says(e, 'Signing in did not work. Try again.'));
      }
    });

  const confirmCode = () =>
    work.run(async () => {
      const account = data.account;
      if (!account) return;
      try {
        await call('studioVerifyEmailCode', { code: code.trim() }, await fresh(account));
        // The gate reads the token, and the claim it has just set is not in the
        // one we are holding — so take a new one before carrying on.
        signedIn(await refresh(account));
        setCodeSent(false);
        setCode('');
        setNote('');
        setFault('');
      } catch (e) {
        setFault(says(e, 'That code did not work.'));
      }
    });

  const submit = () =>
    work.run(async () => {
      const card = { number, name, exp, cvc };
      const wrong = cardFault(card);
      if (wrong) return setFault(wrong);
      setFault('');
      setNote('');

      // Credits are not sold on the server yet, so they keep the pretend answer.
      if (!server) {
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
      if (!payer) {
        signedIn(null);
        return setFault('Your sign-in timed out. Sign in again to carry on.');
      }

      const masked = `${brand} •••• ${digits.slice(-4)}`;
      try {
        const account = await fresh(payer);

        if (trial) {
          const check = await call<{ clientSecret: string; publishableKey: string; holdUsd: number }>('studioTrialVerify', {}, account);
          const pay = startPayment({ what, amount: 0, method: 'card', buys, card: masked });
          const held = await payWithCard(check.clientSecret, check.publishableKey, card);
          if (!held.ok) {
            refusePayment(pay.id, held.reason);
            return setFault(held.reason);
          }
          // The server reads the hold back from Stripe, releases it and starts
          // the day; this app saying the card passed buys nothing.
          await call('studioTrialStart', { paymentIntentId: held.ref }, account);
          pay.ref = held.ref;
          approvePayment(pay.id);
          clear();
          onClose();
          return onPaid(pay);
        }

        // The price is the server's, never this screen's: it holds the customer's
        // own price clock, and a client that names its own price is a free plan.
        const quote = await call<{ clientSecret: string; publishableKey: string; amountUsd: number }>(
          'studioCardPay',
          { plan, billing: buys?.yearly ? 'year' : 'month' },
          account,
        );
        const pay = startPayment({ what, amount: quote.amountUsd, method: 'card', buys, card: masked });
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
        const said = says(e, 'That did not go through.');
        if (e instanceof ApiError && /verify your email/i.test(said)) {
          try {
            return await sendCode(payer);
          } catch (sending) {
            return setFault(says(sending, said));
          }
        }
        if (e instanceof ApiError && /unauthenticated|sign in again/i.test(said)) signedIn(null);
        setFault(said);
      }
    });

  return (
    <Sheet open={open} onClose={close} title={trial ? 'Start your free day' : `Pay $${amount}`}>
      <View style={st.head}>
        <CardIcon size={20} />
        <View style={{ flex: 1 }}>
          <Text style={st.what}>{what}</Text>
          <Text style={st.sub}>
            {trial ? 'Nothing to pay — your card is only checked' : `$${amount} · PKR ${pkr(amount).toLocaleString('en-US')}`}
          </Text>
        </View>
        {trial ? <Tag text="Free" tone="green" /> : digits.length >= 2 && brand !== 'Card' ? <Tag text={brand} tone="lime" /> : null}
      </View>

      {needsAccount ? (
        <>
          <Text style={st.why}>This goes on your Velocity account. Sign in with the email and password you use on the web.</Text>
          <Field label="EMAIL" value={email} onChangeText={setEmail} keyboard="email-address" placeholder="you@yourbusiness.com" />
          <Field label="PASSWORD" value={password} onChangeText={setPassword} placeholder="••••••••" secure />
          {fault ? <Text style={st.fault}>{fault}</Text> : null}
          {work.slow ? <Text style={st.slow}>Slow connection — still signing in.</Text> : null}
          <Btn label={work.busy ? 'Signing in…' : 'Sign in'} busy={work.busy} onPress={enter} full />
        </>
      ) : codeSent ? (
        <>
          <Text style={st.why}>{note}</Text>
          <Field
            label="6-DIGIT CODE"
            value={code}
            onChangeText={(v) => {
              setCode(v.replace(/\D/g, '').slice(0, 6));
              setFault('');
            }}
            keyboard="number-pad"
            placeholder="123456"
          />
          {fault ? <Text style={st.fault}>{fault}</Text> : null}
          <Btn label={work.busy ? 'Checking…' : 'Confirm the code'} busy={work.busy} onPress={confirmCode} full />
        </>
      ) : (
        <>
          {payer ? (
            <View style={st.who}>
              <PersonIcon size={14} />
              <Text style={st.whoText}>
                {trial ? 'Free day for' : 'Paying as'} {payer.email}
              </Text>
            </View>
          ) : null}

          {trial ? (
            <Text style={st.why}>
              A real card tells us you are a real business. We put ${hold} in front of your bank for a second — PKR{' '}
              {pkr(hold).toLocaleString('en-US')} — and give it straight back. It is never taken, and nothing is charged
              when the day ends unless you choose a plan.
            </Text>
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
          {work.slow ? (
            <Text style={st.slow}>{trial ? 'The bank is slow to answer — still checking the card.' : 'The bank is slow to answer — still taking the payment.'}</Text>
          ) : null}

          <Btn
            label={work.busy ? (trial ? 'Checking your card…' : 'Taking the payment…') : trial ? 'Check my card and start' : `Pay $${amount}`}
            busy={work.busy}
            onPress={submit}
            full
          />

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
