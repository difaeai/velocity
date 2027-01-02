/**
 * The buying screen: the store's own payment sheet, opened from inside the app.
 *
 * Apple and Google both require their billing for a plan used in the app, so
 * there is no card to type here — the phone already holds the customer's
 * payment method, and tapping through opens the sheet it knows. No page is
 * left and no browser is opened.
 *
 * What makes it real is the other end: `studioIapConfirm` takes the store's
 * receipt, verifies it with Apple's root certificate or Google's own API, and
 * turns the plan on (`src/iap.ts`). This app saying a purchase worked buys
 * nothing, so the sheet closes only once the backend has granted it and the
 * workspace has been read again.
 *
 * The first day is a purchase like the others once a store lists
 * `TRIAL_PRODUCT`. Until then it is free, asks for nothing at all, and is given
 * on the account. Either way it is once, ever, and the website's dollar counts.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { call, refresh as newToken, signIn, signUp, tokenStale, type Account } from '../api';
import { buy, canBuyInApp, storeName, storePrices, syncOwned } from '../iap';
import { beforePaying, hydrate, refresh } from '../money';
import { useWork } from '../net';
import { TRIAL_PRODUCT, VIRAL_PRODUCT, creditsProductId, pkr, productIdFor, usd, type Billing, type PlanId } from '../plans';
import { useDb } from '../store';
import { C } from '../theme';
import { CardIcon, PersonIcon, ShieldIcon } from './Icons';
import { Btn, Field, Sheet, Tag } from './kit';

const says = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** What this payment is for. One of the three things the server sells. */
export type Buying =
  | { kind: 'plan'; plan: PlanId; billing: Billing }
  | { kind: 'viral' }
  /** The first day, free. */
  | { kind: 'trial' }
  /** The first day, at the store's price. */
  | { kind: 'day' }
  | { kind: 'credits'; days: number };

/** The store product that sells it. The free day is nobody's product. */
export const skuFor = (buying: Buying): string | null =>
  buying.kind === 'viral' ? VIRAL_PRODUCT : buying.kind === 'day' ? TRIAL_PRODUCT : buying.kind === 'plan' ? productIdFor(buying.plan, buying.billing) : buying.kind === 'credits' ? creditsProductId(buying.days) : null;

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
  /** What the screen quoted, in dollars. The store's own figure is shown when it answers. */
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
  const [fault, setFault] = useState('');
  const [note, setNote] = useState('');
  const [listed, setListed] = useState('');

  const payer = data.account;
  const trial = buying.kind === 'trial';
  const sku = skuFor(buying);
  const inApp = canBuyInApp();

  // What the store will actually charge, in the customer's own currency. Ours
  // is a fallback for a phone that cannot reach the store.
  useEffect(() => {
    if (!open || !sku) return;
    setListed('');
    let gone = false;
    storePrices([sku]).then((found) => {
      if (!gone) setListed(found[sku] ?? '');
    });
    return () => {
      gone = true;
    };
  }, [open, sku]);

  const clear = () => {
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
    setNote(`We sent a 6-digit code to ${a.email}. Type it in and your plan is next.`);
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
   * The purchase is granted. A first one is parked on the person until a
   * workspace is opened on it — until then there is nothing for a Facebook Page
   * to connect to and nothing for the desk to write into — so the app opens one
   * and takes a new token, since `ws` is a claim.
   */
  const opened = async (a: Account) => {
    if (buying.kind === 'viral') { await refresh(); return; }
    if (!a.wid) {
      // The payment it opens on is the one that was just made. This must not be
      // swallowed: without a workspace every screen tells the customer to start
      // a first day they have already started. The one refusal that happened in
      // practice, an unverified address, `beforePaying` has met by now.
      await call('studioCreateWorkspace', {}, a);
      await hydrate(await newToken(a));
      return;
    }
    await refresh();
  };

  const done = () => {
    clear();
    onClose();
    onPaid();
  };

  const through = async (a: Account) => {
    await opened(a);
    done();
  };

  const submit = () =>
    work.run(async () => {
      setFault('');
      setNote('');
      if (!payer) return setFault('Sign in first.');

      let paid = false;
      try {
        let a = await fresh(payer);
        // Campaign credits need no workspace, so there is nothing to ask about them.
        if (buying.kind !== 'viral') {
          const may = await beforePaying(buying.kind);
          a = data.account ?? a;
          if (may === 'verify') return await sendCode(a);
          if (may === 'open') return done();
          if (may !== 'go') return setFault(may.stop);
        }

        if (trial) {
          // Nothing is charged and nothing is held: the day is given on the
          // account, and the server is what refuses a second one. A day already
          // spent still has to open the workspace — an earlier attempt that took
          // the day and then failed to open one is exactly the state this has to
          // get the customer out of, and the button they are told to press is
          // this one.
          await call('studioAppTrial', {}, a).catch((e) => {
            if (!/already had your free day/i.test(says(e, ''))) throw e;
          });
          return await through(a);
        }
        if (!sku) return setFault('There is nothing to buy here.');

        const bought = await buy(sku, a);
        if (!bought.ok) {
          // An empty reason is the customer closing the store's own sheet.
          return bought.reason ? setFault(bought.reason) : undefined;
        }
        paid = true;
        await through(a);
      } catch (e) {
        // Only opening the workspace is left by then, and `beforePaying` does that first when they press again.
        setFault(
          paid
            ? 'Your payment went through, but Vexa did not open just now. Press again in a minute. You will not be charged twice.'
            : says(e, 'That did not go through. Nothing was charged just now.'),
        );
      }
    });

  /** Bought on another phone, or charged by the store while the app was away. */
  const restore = () =>
    work.run(async () => {
      setFault('');
      if (!payer) return setFault('Sign in first.');
      const a = await fresh(payer);
      await syncOwned(a);
      await refresh();
      if (buying.kind === 'viral') { onPaid(); return; }
      setNote(data.me.access === 'none' ? `${storeName()} has no purchase of ours on this account.` : 'Found it — your plan is on.');
    });

  const price = listed || `${usd(amount)} · PKR ${pkr(amount).toLocaleString('en-US')}`;

  return (
    <Sheet open={open} onClose={close} title={trial ? 'Start your free day' : what}>
      <View style={st.head}>
        <CardIcon size={20} />
        <View style={{ flex: 1 }}>
          <Text style={st.what}>{what}</Text>
          <Text style={st.sub}>{trial ? 'Nothing to pay, and no card asked for' : price}</Text>
        </View>
        {trial ? <Tag text="Free" tone="green" /> : listed ? <Tag text="Store price" tone="lime" /> : null}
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
              {trial ? 'Free day for' : 'Buying as'} {payer.email}
            </Text>
          </View>

          <Text style={st.why}>
            {trial
              ? 'One day of the whole team, on the house. No card, no payment method, nothing to cancel — when the day ends, Vexa simply stops until you choose a plan.'
              : buying.kind === 'viral' ? 'One consumable purchase adds $50 in campaign credits. Submit a public reel to spend them.'
              : buying.kind === 'day' ? `24 hours of the whole team, from the moment ${storeName()} confirms the payment. Nothing renews by itself: when the day ends, Vexa simply stops until you choose a plan.`
              : `${storeName()} takes the payment with the method already on your phone, and it is where you cancel or change it later. Your plan turns on here the moment the store confirms it.`}
          </Text>

          {fault ? <Text style={st.fault}>{fault}</Text> : null}
          {note ? <Text style={st.note}>{note}</Text> : null}
          {work.slow ? <Text style={st.slow}>Still going — the store can be slow to answer.</Text> : null}
          {!trial && !inApp ? (
            <Text style={st.slow}>
              This copy of Vexa was not installed from a store, so it cannot take a payment. Use the app from the App
              Store or Google Play, or pay on the web.
            </Text>
          ) : null}

          <Btn
            label={
              work.busy
                ? trial
                  ? 'Starting your day…'
                  : 'Waiting for the store…'
                : trial
                  ? 'Start my free day'
                  : `Continue with ${storeName()}`
            }
            busy={work.busy}
            onPress={submit}
            full
          />

          {!trial ? (
            <Btn label="I already bought this — restore it" kind="ghost" small onPress={restore} full style={{ marginTop: 8 }} />
          ) : null}

          <View style={st.safe}>
            <ShieldIcon size={15} />
            <Text style={st.safeText}>
              {trial
                ? 'Nothing is charged today and no payment method is taken. You can stop any time by doing nothing.'
                : `Your payment stays with ${storeName()}. Vexa never sees your card and keeps nothing of it.`}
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

  fault: { color: '#FF7A7A', fontSize: 12.5, fontWeight: '700', marginBottom: 8, lineHeight: 17 },
  note: { color: C.textDim, fontSize: 12, fontWeight: '700', marginBottom: 8, lineHeight: 17 },
  slow: { color: '#FFC24B', fontSize: 11.5, fontWeight: '700', marginBottom: 8, lineHeight: 16 },

  safe: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 12 },
  safeText: { color: C.textFaint, fontSize: 10.5, flex: 1, lineHeight: 15 },
});
