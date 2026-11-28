/**
 * What a paid card does, against the emulators: one `studioPayments` document,
 * approved by the gateway rather than a person, and the plan parked on whoever
 * paid. Then the cases that must change nothing — Stripe's own retry of the
 * same event, a session nobody paid, and a session carrying no plan of ours.
 *
 * The session below is not invented: it is the real object Stripe returned for
 * a sandbox payment made with 4242 4242 4242 4242 against this very code
 * (2026-11-11), trimmed to the fields `recordCardPayment` reads.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The receipt reader and the mailbox live outside the emulators; a card payment
// has no receipt to read, but importing the module must not reach for them.
vi.mock('../mailer', () => ({ sendStudioMail: async () => undefined }));
vi.mock('../paymentCheck', () => ({ checkStudioPayment: async () => undefined }));

import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { recordCardIntent, recordCardPayment, studioTrialStart, studioTrialVerify } from '../cardPay';

const UID = 'card-buyer';
const SESSION_ID = 'cs_test_a0WZnuJBgiAkzqZ6btmgVEAnDrdvCINTpCYZaZqOfkB1iUGeTcSWZTsvEW';

const paidSession = (over: Record<string, unknown> = {}) => ({
  id: SESSION_ID,
  payment_status: 'paid',
  status: 'complete',
  amount_total: 3200,
  currency: 'usd',
  payment_intent: 'pi_3UacloK57y7yv4e81fKAwgtE',
  customer_details: { email: 'test-buyer@example.com' },
  // `wid` empty is the sign-up path: paid before any workspace exists.
  metadata: { uid: UID, wid: '', plan: 'all', billing: 'month', amountUsd: '32' },
  ...over,
});

describe('a card payment Stripe has proved', () => {
  beforeEach(async () => {
    await clearFirestore();
  });

  it('writes the payment approved and parks the plan on the person', async () => {
    expect(await recordCardPayment(paidSession())).toBe('approved');

    const pay = (await db().doc(`studioPayments/${SESSION_ID}`).get()).data();
    expect(pay).toMatchObject({
      uid: UID,
      wid: null,
      plan: 'all',
      billing: 'month',
      amountUsd: 32,
      method: 'card',
      status: 'approved',
      decidedBy: 'stripe',
      // No receipt and no transaction ID to claim: the gateway is the proof.
      screenshotPath: null,
      txnKey: null,
      txnId: 'pi_3UacloK57y7yv4e81fKAwgtE',
      email: 'test-buyer@example.com',
    });
    expect((await db().doc(`studioUsers/${UID}`).get()).get('prepaid')).toMatchObject({
      plan: 'all',
      billing: 'month',
      paymentId: SESSION_ID,
    });
  });

  it('is harmless when Stripe delivers the same event again', async () => {
    expect(await recordCardPayment(paidSession())).toBe('approved');
    const first = (await db().doc(`studioPayments/${SESSION_ID}`).get()).get('decidedAtMs');

    // Same session id, so the retry lands on the same document and decides nothing twice.
    expect(await recordCardPayment(paidSession())).toBe('already');
    expect((await db().doc(`studioPayments/${SESSION_ID}`).get()).get('decidedAtMs')).toBe(first);
    const snap = await db().collection('studioPayments').get();
    expect(snap.size).toBe(1);
  });

  it('buys a year when that is what was paid for', async () => {
    await recordCardPayment(paidSession({ amount_total: 37250, metadata: { uid: UID, wid: '', plan: 'all', billing: 'year', amountUsd: '372.48' } }));
    expect((await db().doc(`studioPayments/${SESSION_ID}`).get()).data()).toMatchObject({ billing: 'year', amountUsd: 372.5 });
    expect((await db().doc(`studioUsers/${UID}`).get()).get('prepaid')).toMatchObject({ billing: 'year' });
  });

  it('a dollar buys the day, parked on the person as a trial', async () => {
    // Also real: a sandbox payment of US$1.00 against the trial checkout, same day.
    expect(
      await recordCardPayment(
        paidSession({
          id: 'cs_test_a0HeNkmnCQnUkgYJW96VvqGWJ6FfQYsmZetDSzqMeQt4U1U1J3sOh3FMv6',
          amount_total: 100,
          payment_intent: 'pi_3UafUFK57y7yv4e80k5fL8dn',
          metadata: { uid: UID, wid: '', plan: 'all', billing: 'month', amountUsd: '1', kind: 'trial' },
        }),
      ),
    ).toBe('approved');

    const pay = (await db().doc('studioPayments/cs_test_a0HeNkmnCQnUkgYJW96VvqGWJ6FfQYsmZetDSzqMeQt4U1U1J3sOh3FMv6').get()).data();
    expect(pay).toMatchObject({ kind: 'trial', plan: 'all', amountUsd: 1, method: 'card', status: 'approved', decidedBy: 'stripe' });
    // `startTerms` reads this and gives 24 hours instead of a month.
    expect((await db().doc(`studioUsers/${UID}`).get()).get('prepaid')).toMatchObject({ plan: 'all', trial: true });
  });

  it('writes nothing for a session nobody paid', async () => {
    expect(await recordCardPayment(paidSession({ payment_status: 'unpaid', status: 'open' }))).toBe('ignored');
    expect((await db().collection('studioPayments').get()).empty).toBe(true);
  });

  it('writes nothing when the metadata is not ours', async () => {
    expect(await recordCardPayment(paidSession({ metadata: { uid: UID, wid: '', plan: 'not-a-plan', billing: 'month' } }))).toBe('ignored');
    expect(await recordCardPayment(paidSession({ metadata: { wid: '', plan: 'all', billing: 'month' } }))).toBe('ignored');
    expect((await db().collection('studioPayments').get()).empty).toBe(true);
  });

  it('shouts rather than shrugs when the session cannot be read', async () => {
    // A path of our own choosing, never one from the gateway.
    await expect(recordCardPayment(paidSession({ id: 'cs_test_../../admin' }))).rejects.toThrow(/unreadable/);
    // What an endpoint on Stripe's "thin" payload would deliver: no session, only ids.
    await expect(recordCardPayment({ ...paidSession(), id: undefined })).rejects.toThrow(/unreadable/);
    expect((await db().collection('studioPayments').get()).empty).toBe(true);
  });
});

/** The app's rail: a PaymentIntent the phone confirmed itself. */
const INTENT_ID = 'pi_3UacloK57y7yv4e81fKAwgtE';

const paidIntent = (over: Record<string, unknown> = {}) => ({
  id: INTENT_ID,
  status: 'succeeded',
  amount_received: 2600,
  receipt_email: 'app-buyer@example.com',
  metadata: { uid: UID, wid: '', plan: 'content', billing: 'month', amountUsd: '26', via: 'app' },
  ...over,
});

describe('a card paid inside the app', () => {
  beforeEach(async () => {
    await clearFirestore();
  });

  it('records the intent and parks the plan, same as a session would', async () => {
    expect(await recordCardIntent(paidIntent())).toBe('approved');

    const pay = (await db().doc(`studioPayments/${INTENT_ID}`).get()).data();
    expect(pay).toMatchObject({
      uid: UID,
      wid: null,
      plan: 'content',
      amountUsd: 26,
      method: 'card',
      status: 'approved',
      decidedBy: 'stripe',
      // What the owner searches Stripe for, and the id the row is keyed by.
      txnId: INTENT_ID,
      email: 'app-buyer@example.com',
    });
    expect((await db().doc(`studioUsers/${UID}`).get()).get('prepaid')).toMatchObject({ plan: 'content', paymentId: INTENT_ID });
  });

  it('ignores the intent Checkout makes for itself, so one month is never sold twice', async () => {
    // A completed session raises checkout.session.completed AND
    // payment_intent.succeeded. The session is what credits the web rail; its
    // intent carries no `via` of ours and must change nothing.
    expect(await recordCardPayment(paidSession())).toBe('approved');
    expect(await recordCardIntent({ ...paidIntent(), metadata: { uid: UID, wid: '', plan: 'all', billing: 'month', amountUsd: '32' } })).toBe(
      'ignored',
    );
    expect((await db().collection('studioPayments').get()).size).toBe(1);
    expect((await db().doc(`studioUsers/${UID}`).get()).get('prepaid')).toMatchObject({ paymentId: SESSION_ID });
  });

  it('is harmless when Stripe delivers the same intent again', async () => {
    expect(await recordCardIntent(paidIntent())).toBe('approved');
    expect(await recordCardIntent(paidIntent())).toBe('already');
    expect((await db().collection('studioPayments').get()).size).toBe(1);
  });

  it('writes nothing for an intent that did not go through', async () => {
    expect(await recordCardIntent(paidIntent({ status: 'requires_payment_method' }))).toBe('ignored');
    expect(await recordCardIntent(paidIntent({ status: 'requires_action' }))).toBe('ignored');
    expect((await db().collection('studioPayments').get()).empty).toBe(true);
  });

  it('shouts rather than shrugs when the intent cannot be read', async () => {
    await expect(recordCardIntent(paidIntent({ id: 'pi_test_../../admin' }))).rejects.toThrow(/unreadable/);
    await expect(recordCardIntent(paidIntent({ id: undefined }))).rejects.toThrow(/unreadable/);
    expect((await db().collection('studioPayments').get()).empty).toBe(true);
  });

  it('never credits the free day’s card check, whatever became of the hold', async () => {
    // Only `studioTrialStart` may turn a card check into a trial. If one were
    // ever captured, this event must still buy nothing.
    expect(await recordCardIntent(paidIntent({ metadata: { uid: UID, kind: 'verify', via: 'app' } }))).toBe('ignored');
    expect((await db().collection('studioPayments').get()).empty).toBe(true);
  });
});

/**
 * The free day: a real card, checked and let go, and no money anywhere. Stripe
 * is answered by hand here — what matters is what this backend does with its
 * answers, and that one account can only ever have one free day.
 */
describe('the free day', () => {
  const HELD = 'pi_3VerifyHoldK57y7yv4e81fKA';
  let cancelled: string[];

  beforeEach(async () => {
    await clearFirestore();
    cancelled = [];
    process.env.STRIPE_SECRET_KEY = 'sk_test_forthetest';
    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_forthetest';
  });

  // `clearFirestore` talks to the emulator with fetch too, so a stub left
  // standing would quietly stop the database being cleared between tests.
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /**
   * A callable's refusal reaches a caller as its code. Thrown inside a
   * transaction it arrives serialised (`status`), thrown outside it as the
   * HttpsError itself (`canonicalName`), so both are read.
   */
  const refused = async (work: Promise<unknown>): Promise<string> => {
    try {
      await work;
      return 'no refusal';
    } catch (e) {
      const err = e as { canonicalName?: string; status?: string; message?: string };
      return `${err.canonicalName ?? err.status ?? 'unknown'} ${err.message ?? ''}`.trim();
    }
  };

  /** Stripe, as far as these calls can tell. */
  const stripeIs = (intent: Record<string, unknown>) =>
    vi.stubGlobal('fetch', async (url: string, init?: { method?: string }) => {
      const path = String(url).replace('https://api.stripe.com/v1/', '');
      if (path.endsWith('/cancel')) {
        cancelled.push(path.split('/')[1]);
        return { ok: true, json: async () => ({ ...intent, status: 'canceled' }) } as unknown as Response;
      }
      if (!init?.method) return { ok: true, json: async () => intent } as unknown as Response;
      return { ok: true, json: async () => ({ id: HELD, client_secret: `${HELD}_secret_x`, status: 'requires_payment_method' }) } as unknown as Response;
    });

  const held = (over: Record<string, unknown> = {}) => ({
    id: HELD,
    status: 'requires_capture',
    amount: 50,
    metadata: { uid: UID, kind: 'verify', via: 'app' },
    ...over,
  });

  const asCustomer = (uid = UID) => ({ data: { paymentIntentId: HELD }, auth: { uid, token: { email: 'free@example.com' } } });

  /** Called as a method: `.run` pulled off the function loses what it needs. */
  const start = (req: unknown) => (studioTrialStart as unknown as { run: (r: unknown) => Promise<unknown> }).run(req);
  const verify = (req: unknown) => (studioTrialVerify as unknown as { run: (r: unknown) => Promise<unknown> }).run(req);

  it('gives the hold back, starts 24 hours, and charges nothing', async () => {
    stripeIs(held());
    expect(await start(asCustomer())).toMatchObject({ hours: 24 });

    // The money was never ours to keep.
    expect(cancelled).toEqual([HELD]);

    const pay = (await db().doc(`studioPayments/${HELD}`).get()).data();
    expect(pay).toMatchObject({ uid: UID, amountUsd: 0, kind: 'trial', method: 'card', status: 'approved', decidedBy: 'stripe' });

    const user = (await db().doc(`studioUsers/${UID}`).get()).data();
    expect(user?.prepaid).toMatchObject({ trial: true, plan: 'all' });
    expect(typeof user?.trialUsedAtMs).toBe('number');
  });

  it('is one free day per account, ever', async () => {
    stripeIs(held());
    await start(asCustomer());
    expect(await refused(start(asCustomer()))).toMatch(/FAILED_PRECONDITION|already had your free day/i);
    expect((await db().collection('studioPayments').get()).size).toBe(1);
    // Still the first day's record, not a second one.
    expect((await db().doc(`studioPayments/${HELD}`).get()).get('note')).toMatch(/nothing charged/i);
  });

  it('refuses a card check that is not the caller’s', async () => {
    stripeIs(held());
    expect(await refused(start(asCustomer('someone-else')))).toMatch(/not yours/i);
    expect((await db().collection('studioPayments').get()).empty).toBe(true);
  });

  it('refuses a card that never went through', async () => {
    stripeIs(held({ status: 'requires_payment_method' }));
    expect(await refused(start(asCustomer()))).toMatch(/not accepted/i);
    // Nothing was held, so nothing was released either.
    expect(cancelled).toEqual([]);
    expect((await db().collection('studioPayments').get()).empty).toBe(true);
    expect((await db().doc(`studioUsers/${UID}`).get()).exists).toBe(false);
  });

  it('will not hand out a second free day to someone who already has a plan', async () => {
    stripeIs(held());
    await db()
      .doc(`studioUsers/${UID}`)
      .set({ prepaid: { plan: 'all', billing: 'month', paymentId: 'cs_earlier', atMs: Date.now() } });
    expect(await refused(verify({ data: {}, auth: { uid: UID, token: {} } }))).toMatch(/already paid/i);
  });
});
