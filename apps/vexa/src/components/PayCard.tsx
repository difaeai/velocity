/**
 * The payment screen: a card typed in the app, charged there and then.
 *
 * All of it is real. `studioCardPay` prices what is being bought on the server
 * and makes a PaymentIntent; the card goes from this phone straight to Stripe
 * (`src/stripe.ts`); and what the gateway says decides the screen. The plan
 * itself is turned on by Stripe's webhook, not by this app, so a charge that
 * goes through ends with the workspace being read again.
 *
 * The free day is the same card put in front of its issuer for fifty cents and
 * released — proof it is real, will pay, and has something on it, with nothing
 * charged.
 *
 * Velocity's own backend never sees the number, and nor does this app past the
 * moment it is sent. The card is checked here first — checksum, expiry, CVC —
 * so an obvious typo is answered in the field rather than by the bank.
 */
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError, call, refresh as newToken, signIn, signUp, tokenStale, type Account } from '../api';
import { cardBrand, cardFault, hydrate, refresh } from '../money';
import { useWork } from '../net';
import { pkr, usd, type Billing, type PlanId } from '../plans';
import { useDb } from '../store';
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

/** What this payment is for. One of the three things the server sells. */
export type Buying =
  | { kind: 'plan'; plan: PlanId; billing: Billing }
  | { kind: 'trial' }
  | { kind: 'credits'; days: number };

export default function PayCard({
  open,
  buying,
  what,
  amount,
  onClose,
  onPaid,
}: {
  open: boolean;
  buying: Buying;
  /** What is being bought, in the words the sheet shows. */
  what: string;
  /** What the screen quoted, in dollars. The server's own figure is what is charged. */
  amount: number;
  onClose: () => void;
  /** Through: the workspace has been read again by then. */
  onPaid: () => void;
}) {
  const data = useDb();
  const work = useWork();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [joining, setJoining] = useState(false);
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
  const payer = data.account;
  const trial = buying.kind === 'trial';
  /** Stripe's floor for a USD authorisation: the smallest it will put in front of a bank. */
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

  /** A token lasts an hour; this keeps one rather than asking again. */
  const fresh = async (a: Account): Promise<Account> => {
    if (!tokenStale(a)) return a;
    const next = await newToken(a);
    await hydrate(next);
    return next;
  };

  const enter = () =>
    work.run(async () => {
      setFault('');
      try {
        const a = joining ? await signUp(email, password) : await signIn(email, password);
        await hydrate(a);
        setPassword('');
      } catch (e) {
        setFault(says(e, 'That did not work. Try again.'));
      }
    });

  /** The backend will not park a plan on an unproved address, so prove it here. */
  const sendCode = async (a: Account) => {
    await call('studioSendEmailCode', {}, a);
    setCodeSent(true);
    setFault('');
    setNote(`We sent a 6-digit code to ${a.email}. Type it in and your card is next.`);
  };

  const confirmCode = () =>
    work.run(async () => {
      const a = data.account;
      if (!a) return;
      try {
        await call('studioVerifyEmailCode', { code: code.trim() }, await fresh(a));
        // The gate reads the token, and the claim it has just set is not in the
        // one we are holding — so take a new one before carrying on.
        await hydrate(await newToken(a));
        setCodeSent(false);
        setCode('');
        setNote('');
        setFault('');
      } catch (e) {
        setFault(says(e, 'That code did not work.'));
      }
    });

  /**
   * The money is in. A first payment is parked on the person until a workspace
   * is opened on it — until then there is nothing for a Facebook Page to
   * connect to and nothing for the desk to write into — so the app opens one
   * and takes a new token, since `ws` is a claim.
   */
  const opened = async (a: Account) => {
    if (!a.wid) {
      // The payment it opens on is the one that was just taken; a second call
      // with a workspace already open is refused by the server, not by us.
      await call('studioCreateWorkspace', {}, a).catch(() => undefined);
      await hydrate(await newToken(a));
      return;
    }
    await refresh();
  };

  const submit = () =>
    work.run(async () => {
      const card = { number, name, exp, cvc };
      const wrong = cardFault(card);
      if (wrong) return setFault(wrong);
      setFault('');
      setNote('');
      if (!payer) return setFault('Sign in first.');

      try {
        const a = await fresh(payer);

        if (trial) {
          const check = await call<{ clientSecret: string; publishableKey: string; holdUsd: number }>('studioTrialVerify', {}, a);
          const held = await payWithCard(check.clientSecret, check.publishableKey, card);
          if (!held.ok) return setFault(held.reason);
          // The server reads the hold back from Stripe, releases it and starts
          // the day; this app saying the card passed buys nothing.
          await call('studioTrialStart', { paymentIntentId: held.ref }, a);
          await opened(a);
          clear();
          onClose();
          return onPaid();
        }

        // The price is the server's, never this screen's: it holds the
        // customer's own price clock, and a client that names its own price is
        // a free plan.
        const asked =
          buying.kind === 'credits' ? { plan: 'all', credits: buying.days } : { plan: buying.plan, billing: buying.billing };
        const quote = await call<{ clientSecret: string; publishableKey: string; amountUsd: number }>('studioCardPay', asked, a);
        const paid = await payWithCard(quote.clientSecret, quote.publishableKey, card);
        if (!paid.ok) return setFault(paid.reason);

        // Stripe's webhook is what turns it on, a second or two behind the
        // charge, so the app reads the workspace again rather than assuming.
        await opened(a);
        clear();
        onClose();
        onPaid();
      } catch (e) {
        const said = says(e, 'That did not go through.');
        if (e instanceof ApiError && /verify your email/i.test(said)) {
          try {
            return await sendCode(payer);
          } catch (sending) {
            return setFault(says(sending, said));
          }
        }
        setFault(said);
      }
    });

  return (
    <Sheet open={open} onClose={close} title={trial ? 'Start your free day' : `Pay ${usd(amount)}`}>
      <View style={st.head}>
        <CardIcon size={20} />
        <View style={{ flex: 1 }}>
          <Text style={st.what}>{what}</Text>
          <Text style={st.sub}>
            {trial ? 'Nothing to pay — your card is only checked' : `${usd(amount)} · PKR ${pkr(amount).toLocaleString('en-US')}`}
          </Text>
        </View>
        {trial ? <Tag text="Free" tone="green" /> : digits.length >= 2 && brand !== 'Card' ? <Tag text={brand} tone="lime" /> : null}
      </View>

      {!payer ? (
        <>
          <Text style={st.why}>
            {joining
              ? 'A Vexa account, so your plan and your work have somewhere to live. The same account works on the web.'
              : 'This goes on your Vexa account. The same email and password you use on the web.'}
          </Text>
          <Field label="EMAIL" value={email} onChangeText={setEmail} keyboard="email-address" placeholder="you@yourbusiness.com" />
          <Field label="PASSWORD" value={password} onChangeText={setPassword} placeholder="••••••••" secure />
          {fault ? <Text style={st.fault}>{fault}</Text> : null}
          {work.slow ? <Text style={st.slow}>Slow connection — still going.</Text> : null}
          <Btn label={work.busy ? 'One moment…' : joining ? 'Create my account' : 'Sign in'} busy={work.busy} onPress={enter} full />
          <Btn
            label={joining ? 'I already have an account' : 'I am new — create an account'}
            kind="ghost"
            small
            onPress={() => {
              setJoining(!joining);
              setFault('');
            }}
            full
            style={{ marginTop: 8 }}
          />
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
          <View style={st.who}>
            <PersonIcon size={14} />
            <Text style={st.whoText}>
              {trial ? 'Free day for' : 'Paying as'} {payer.email}
            </Text>
          </View>

          {trial ? (
            <Text style={st.why}>
              A real card tells us you are a real business. We put {usd(hold)} in front of your bank for a second — PKR{' '}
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
            placeholder="As printed on the card"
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
            label={work.busy ? (trial ? 'Checking your card…' : 'Taking the payment…') : trial ? 'Check my card and start' : `Pay ${usd(amount)}`}
            busy={work.busy}
            onPress={submit}
            full
          />

          <View style={st.safe}>
            <ShieldIcon size={15} />
            <Text style={st.safeText}>
              The number goes from this phone straight to the payment provider. Vexa never sees it and keeps nothing of
              the card.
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
