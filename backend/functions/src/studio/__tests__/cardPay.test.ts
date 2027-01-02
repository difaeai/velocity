/**
 * What a paid card does, against the emulators: one `studioPayments` document,
 * approved by the gateway rather than a person, and the plan parked on whoever
 * paid. Then the cases that must change nothing — Stripe's own retry of the
 * same event, a session nobody paid, and a session carrying no plan of ours.
 *
 * The session below is not invented: it is the real object Stripe returned for
 * a sandbox payment made with 4242 4242 4242 4242 against this very code
 * (2026-11-11), trimmed to the fields `recordCardPayment` reads.
 *
 * This is the web's rail. What the app does now goes through the stores, and is
 * tested in `iap.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The receipt reader and the mailbox live outside the emulators; a card payment
// has no receipt to read, but importing the module must not reach for them.
vi.mock('../mailer', () => ({ sendStudioMail: async () => undefined }));
vi.mock('../paymentCheck', () => ({ checkStudioPayment: async () => undefined }));

import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { recordCardPayment, studioCardCheckout } from '../cardPay';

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
    // `startTerms` reads this and gives 24 paid hours instead of a month.
    expect((await db().doc(`studioUsers/${UID}`).get()).get('prepaid')).toMatchObject({ plan: 'all', trial: true });
  });

  it('sells credits on top of a plan, a dollar each, and adds what was paid for', async () => {
    const forms: Record<string, string>[] = [];
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_played');
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      forms.push(Object.fromEntries(new URLSearchParams(init.body)));
      return { ok: true, json: async () => ({ url: 'https://checkout.stripe.com/c/pay/cs_test_x' }) };
    });
    const buy = (data: object, token: object) =>
      (studioCardCheckout as unknown as { run: (r: unknown) => Promise<{ url: string }> }).run({ data, auth: { uid: UID, token } });
    try {
      // Credits are nothing without a plan to put them on, and there are only three packs.
      await expect(buy({ plan: 'all', credits: 10 }, { email_verified: true })).rejects.toMatchObject({ code: 'failed-precondition' });
      await db().doc('workspaces/shop').set({ ownerUid: UID, plan: 'all', creditDays: 1, trialEndsAtMs: 0, paidUntilMs: 0 });
      await expect(buy({ plan: 'all', credits: 7 }, { ws: 'shop' })).rejects.toMatchObject({ code: 'invalid-argument' });
      expect(forms).toEqual([]);

      expect(await buy({ plan: 'all', where: 'billing', credits: 10 }, { ws: 'shop' })).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_x' });
      expect(forms[0]).toMatchObject({ 'line_items[0][price_data][unit_amount]': '1000', 'line_items[0][price_data][product_data][name]': 'Vexa — 10 credits' });
      const metadata = Object.fromEntries(Object.entries(forms[0]).flatMap(([k, v]) => (k.startsWith('metadata[') ? [[k.slice(9, -1), v]] : [])));
      expect(await recordCardPayment(paidSession({ amount_total: 1000, metadata }))).toBe('approved');
      expect(await recordCardPayment(paidSession({ amount_total: 1000, metadata }))).toBe('already');
      expect((await db().doc('workspaces/shop').get()).data()).toMatchObject({ creditDays: 11, plan: 'all', paidUntilMs: 0 });
      expect((await db().collection('workspaces/shop/creditLog').get()).docs.map((d) => d.data())).toMatchObject([{ days: 10, usd: 10, why: 'bought' }]);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('comes back from Stripe with the same thing picked', async () => {
    const forms: Record<string, string>[] = [];
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_played');
    vi.stubEnv('VELOCITY_WEB_ORIGIN', 'https://velocityrides.app');
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      forms.push(Object.fromEntries(new URLSearchParams(init.body)));
      return { ok: true, json: async () => ({ url: 'https://checkout.stripe.com/c/pay/cs_test_x' }) };
    });
    const back = async (data: object, token: object) => {
      await (studioCardCheckout as unknown as { run: (r: unknown) => Promise<unknown> }).run({ data, auth: { uid: UID, token } });
      const { success_url, cancel_url } = forms.at(-1)!;
      return [success_url, cancel_url].map((url) => url.replace('https://velocityrides.app', ''));
    };
    try {
      const fresh = { email_verified: true };
      expect(await back({ plan: 'content', trial: true }, fresh)).toEqual([
        '/studio/start?paid=card&plan=content&day=1',
        '/studio/start?paid=cancelled&plan=content&day=1',
      ]);
      expect((await back({ plan: 'research', billing: 'year' }, fresh))[1]).toBe('/studio/start?paid=cancelled&plan=research&billing=year');
      expect((await back({ plan: 'all' }, fresh))[1]).toBe('/studio/start?paid=cancelled&plan=all');
      // The console's billing page has its own choice on the screen.
      expect(await back({ plan: 'all', where: 'billing' }, { ws: 'shop' })).toEqual([
        '/dashboard/social/billing?paid=card',
        '/dashboard/social/billing?paid=cancelled',
      ]);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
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
