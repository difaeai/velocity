/**
 * What a purchase made in the Vexa app does, against the emulators.
 *
 * Every product is a one-time purchase, because nothing in Studio renews by
 * itself: a month, a year, or a pack of credit days, bought again when it runs
 * out.
 *
 * Two halves. Apple's receipt is a signed token, so the test signs its own with
 * a chain of its own and proves the thing that matters: a chain that verifies
 * perfectly is still refused unless it ends at Apple's root. Google's answer
 * comes over HTTP, so Google is stubbed and what is tested is what we do with
 * each answer it can give — paid, pending, lapsed, and the one case that must
 * never be blamed on the customer, Play refusing us.
 *
 * Then the grant itself: one row per store transaction, the same row on a
 * replay, and somebody else's purchase never moved onto this account.
 */
import { createPrivateKey, createSign } from 'node:crypto';

import { GoogleAuth } from 'google-auth-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The receipt reader and the mailbox live outside the emulators; a store
// purchase has neither, but importing the module must not reach for them.
vi.mock('../mailer', () => ({ sendStudioMail: async () => undefined }));
vi.mock('../paymentCheck', () => ({ checkStudioPayment: async () => undefined }));

import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { APP_ID, IAP_PRODUCT_IDS, TRIAL_PRODUCT, appleTransaction, creditsProductId, productIdFor, sold, studioAppTrial, studioIapConfirm } from '../iap';
import { TEST_LEAF_KEY_PEM, TEST_ROOT_PEM, TEST_X5C } from './appleChain.fixture';

const UID = 'app-buyer';
const PLAY_TOKEN = 'kjhgfdsapoiuytrewqlkjhgfdsamnbvcxz.AO-J1Oy_notarealtoken_0123456789';

const part = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');

/** A StoreKit transaction, signed the way Apple signs one. */
function receipt(payload: Record<string, unknown> = {}, x5c: string[] = TEST_X5C): string {
  const head = part({ alg: 'ES256', x5c });
  const body = part({
    bundleId: APP_ID,
    transactionId: '2000000812345678',
    originalTransactionId: '2000000812345678',
    productId: 'vexa.all.month',
    type: 'Auto-Renewable Subscription',
    environment: 'Sandbox',
    quantity: 1,
    purchaseDate: Date.now(),
    expiresDate: Date.now() + 30 * 86_400_000,
    ...payload,
  });
  const sig = createSign('sha256')
    .update(`${head}.${body}`)
    .sign({ key: createPrivateKey(TEST_LEAF_KEY_PEM), dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${sig.toString('base64url')}`;
}

const refused = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return 'no refusal';
  } catch (e) {
    const err = e as { canonicalName?: string; status?: string; message?: string };
    return `${err.canonicalName ?? err.status ?? 'unknown'} ${err.message ?? ''}`.trim();
  }
};

describe('what a store product sells', () => {
  it('reads the plan and the cycle off the id', () => {
    expect(sold('vexa.all.month')).toEqual({ kind: 'plan', plan: 'all', billing: 'month' });
    expect(sold('vexa.research.year')).toEqual({ kind: 'plan', plan: 'research', billing: 'year' });
    expect(sold('vexa.credits.10')).toEqual({ kind: 'credits', credits: 10 });
    expect(sold('vexa.trial.day')).toEqual({ kind: 'trial' });
  });

  it('sells nothing it does not recognise', () => {
    // A pack size we do not sell, a plan we retired, and a cycle that does not exist.
    expect(sold('vexa.credits.7')).toBeNull();
    expect(sold('vexa.sales.month')).toBeNull();
    expect(sold('vexa.all.week')).toBeNull();
    expect(sold('vexa.all')).toBeNull();
    expect(sold('')).toBeNull();
  });

  it('is eleven products, each one named once', () => {
    expect(IAP_PRODUCT_IDS).toHaveLength(11);
    expect(new Set(IAP_PRODUCT_IDS).size).toBe(11);
    expect(IAP_PRODUCT_IDS).toContain(productIdFor('content', 'year'));
    expect(IAP_PRODUCT_IDS.every((id) => sold(id) !== null)).toBe(true);
  });

  it('names the packs and the plans apart', () => {
    expect(creditsProductId(5)).toBe('vexa.credits.5');
    expect(productIdFor('all', 'month')).toBe('vexa.all.month');
  });
});

describe("an Apple receipt", () => {
  it('reads the purchase out of a receipt its own root signed', () => {
    const txn = appleTransaction(receipt(), TEST_ROOT_PEM);
    expect(txn).toMatchObject({
      transactionId: '2000000812345678',
      productId: 'vexa.all.month',
      revoked: false,
      sandbox: true,
      quantity: 1,
    });
    expect(txn.expiresMs).toBeGreaterThan(Date.now());
  });

  it('refuses that same receipt against Apple’s root — the chain is what is trusted', async () => {
    // Exactly the forgery that matters: every signature in it checks out.
    expect(await refused(Promise.resolve().then(() => appleTransaction(receipt())))).toMatch(/not signed by Apple/i);
  });

  it('refuses a receipt whose payload was edited after signing', async () => {
    const [head, , sig] = receipt().split('.');
    const swapped = `${head}.${part({ bundleId: APP_ID, transactionId: '1', productId: 'vexa.all.year' })}.${sig}`;
    expect(await refused(Promise.resolve().then(() => appleTransaction(swapped, TEST_ROOT_PEM)))).toMatch(/altered/i);
  });

  it('refuses another app’s receipt', async () => {
    const other = receipt({ bundleId: 'com.someoneelse.app' });
    expect(await refused(Promise.resolve().then(() => appleTransaction(other, TEST_ROOT_PEM)))).toMatch(/another app/i);
  });

  it('refuses a receipt with no chain to check, and rubbish that is not a receipt', async () => {
    expect(await refused(Promise.resolve().then(() => appleTransaction(receipt({}, [TEST_X5C[0]]), TEST_ROOT_PEM)))).toMatch(/certificate chain/i);
    expect(await refused(Promise.resolve().then(() => appleTransaction('not.a.receipt', TEST_ROOT_PEM)))).toMatch(/unknown|invalid/i);
  });

  it('sees a refund and a subscription that has run out', () => {
    expect(appleTransaction(receipt({ revocationDate: Date.now() - 1000 }), TEST_ROOT_PEM).revoked).toBe(true);
    expect(appleTransaction(receipt({ expiresDate: Date.now() - 1000 }), TEST_ROOT_PEM).expiresMs).toBeLessThan(Date.now());
    // A consumable has no expiry at all, which must not read as "run out".
    expect(appleTransaction(receipt({ expiresDate: undefined, type: 'Consumable' }), TEST_ROOT_PEM).expiresMs).toBeNull();
  });
});

describe('a purchase made in the app', () => {
  beforeEach(async () => {
    await clearFirestore();
    vi.spyOn(GoogleAuth.prototype, 'getAccessToken').mockResolvedValue('ya29.test-token');
  });

  // `clearFirestore` talks to the emulator with fetch too, so a stub left
  // standing would quietly stop the database being cleared between tests.
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Google Play, as far as these calls can tell. */
  const playSays = (body: Record<string, unknown>, status = 200) =>
    vi.stubGlobal('fetch', async (url: string) => {
      expect(String(url)).toContain(`/applications/${APP_ID}/purchases/`);
      return { ok: status < 400, status, json: async () => body } as unknown as Response;
    });

  /** Play's answer for a one-time purchase: 0 bought, 1 cancelled, 2 pending. */
  const bought = (over: Record<string, unknown> = {}) => ({
    purchaseState: 0,
    orderId: 'GPA.3377-1234-5678-90123',
    purchaseTimeMillis: String(Date.now()),
    quantity: 1,
    ...over,
  });

  /** Called as a method: `.run` pulled off the function loses what it needs. */
  const confirm = (req: unknown) => (studioIapConfirm as unknown as { run: (r: unknown) => Promise<unknown> }).run(req);

  const asBuyer = (over: Record<string, unknown> = {}, uid = UID) => ({
    data: { store: 'google', purchaseToken: PLAY_TOKEN, productId: 'vexa.all.month', ...over },
    auth: { uid, token: { email: 'buyer@example.com' } },
  });

  it('writes the payment approved and parks the plan on whoever bought it', async () => {
    playSays(bought());
    expect(await confirm(asBuyer())).toEqual({ status: 'entitled', alreadyGranted: false });

    const pay = (await db().doc('studioPayments/iap_play_GPA.3377-1234-5678-90123').get()).data();
    expect(pay).toMatchObject({
      uid: UID,
      wid: null,
      plan: 'all',
      billing: 'month',
      amountUsd: 32,
      method: 'play-store',
      productId: 'vexa.all.month',
      sandbox: false,
      status: 'approved',
      decidedBy: 'play-store',
      email: 'buyer@example.com',
    });
    expect((await db().doc(`studioUsers/${UID}`).get()).get('prepaid')).toMatchObject({ plan: 'all', billing: 'month' });
  });

  it('puts the month on the workspace when there already is one', async () => {
    const wid = 'ws-of-the-buyer';
    await db().doc(`workspaces/${wid}`).set({ plan: 'research', trialEndsAtMs: 0, paidUntilMs: 0, accessUntilMs: 0, creditDays: 0, ownerUid: UID });
    // `workspaceId` is what sign-up writes. Seeding `wid` here instead is what
    // hid a renewal going nowhere: the test wrote the field the code read.
    await db().doc(`studioUsers/${UID}`).set({ workspaceId: wid });
    playSays(bought());

    expect(await confirm(asBuyer())).toEqual({ status: 'entitled', alreadyGranted: false });
    const ws = (await db().doc(`workspaces/${wid}`).get()).data() ?? {};
    expect(ws.plan).toBe('all');
    expect(ws.paidUntilMs).toBeGreaterThan(Date.now() + 29 * 86_400_000);
  });

  it('finds the workspace by its owner when the row names none', async () => {
    // A row written before sign-up recorded the workspace at all: the renewal
    // must still reach it, not park as `prepaid` where nothing can spend it.
    const wid = 'ws-named-nowhere';
    await db().doc(`workspaces/${wid}`).set({ plan: 'research', trialEndsAtMs: 0, paidUntilMs: 0, accessUntilMs: 0, creditDays: 0, ownerUid: UID });
    await db().doc(`studioUsers/${UID}`).set({ email: 'someone@example.com' });
    playSays(bought());

    expect(await confirm(asBuyer())).toEqual({ status: 'entitled', alreadyGranted: false });
    expect((await db().doc(`workspaces/${wid}`).get()).get('plan')).toBe('all');
    expect((await db().doc(`studioUsers/${UID}`).get()).get('prepaid')).toBeUndefined();
  });

  it('is harmless when the store delivers the same receipt again', async () => {
    playSays(bought());
    await confirm(asBuyer());
    const first = (await db().doc('studioPayments/iap_play_GPA.3377-1234-5678-90123').get()).get('decidedAtMs');

    expect(await confirm(asBuyer())).toEqual({ status: 'entitled', alreadyGranted: true });
    expect((await db().doc('studioPayments/iap_play_GPA.3377-1234-5678-90123').get()).get('decidedAtMs')).toBe(first);
    expect((await db().collection('studioPayments').get()).size).toBe(1);
  });

  it('never moves somebody else’s purchase onto this account', async () => {
    playSays(bought());
    await confirm(asBuyer());

    expect(await confirm(asBuyer({}, 'a-different-person'))).toEqual({ status: 'ownership_conflict', alreadyGranted: true });
    expect((await db().doc('studioUsers/a-different-person').get()).exists).toBe(false);
  });

  it('waits for a purchase the store has not taken the money for', async () => {
    playSays(bought({ purchaseState: 2 }));
    expect(await confirm(asBuyer())).toEqual({ status: 'store_pending' });
    expect((await db().collection('studioPayments').get()).size).toBe(0);
  });

  it('gives nothing for a purchase that was cancelled', async () => {
    playSays(bought({ purchaseState: 1 }));
    expect(await confirm(asBuyer())).toMatchObject({ status: 'invalid' });
    expect((await db().collection('studioPayments').get()).size).toBe(0);
  });

  it('blames us, not the customer, when Play will not answer', async () => {
    playSays({ error: { message: 'The current user has insufficient permissions' } }, 403);
    expect(await refused(confirm(asBuyer()))).toMatch(/FAILED_PRECONDITION|cannot reach Google Play/i);
    expect((await db().collection('studioPayments').get()).size).toBe(0);
  });

  it('refuses a purchase Google has never heard of', async () => {
    playSays({ error: { message: 'Invalid Value' } }, 404);
    expect(await refused(confirm(asBuyer()))).toMatch(/INVALID_ARGUMENT|does not know/i);
  });

  it('credits each viral receipt once and keeps sandbox funds separate', async () => {
    playSays(bought({ quantity: 2, purchaseType: 0 }));
    const req = asBuyer({ productId: 'vexa.viral.50' });
    await confirm(req);
    await confirm(req);
    const wallet = await db().doc(`studioUsers/${UID}`).get();
    expect(wallet.get('viralTestCredits')).toBe(100);
    expect(wallet.get('viralCredits')).toBeUndefined();
    expect(await confirm(asBuyer({ productId:'vexa.viral.50' }, 'another-account'))).toMatchObject({ status:'ownership_conflict' });
  });

  it('adds the credit days a pack holds, however many packs were bought', async () => {
    const wid = 'ws-with-credits';
    await db().doc(`workspaces/${wid}`).set({ plan: 'all', trialEndsAtMs: 0, paidUntilMs: Date.now() + 86_400_000, accessUntilMs: 0, creditDays: 2, ownerUid: UID });
    await db().doc(`studioUsers/${UID}`).set({ workspaceId: wid });
    playSays(bought({ orderId: 'GPA.0000-1111-2222-33333', quantity: 3, purchaseType: 0 }));

    expect(await confirm(asBuyer({ productId: creditsProductId(5) }))).toEqual({ status: 'entitled', alreadyGranted: false });
    // Three packs of five, on top of the two days already there.
    expect((await db().doc(`workspaces/${wid}`).get()).get('creditDays')).toBe(17);
    const pay = (await db().doc('studioPayments/iap_play_GPA.0000-1111-2222-33333').get()).data();
    expect(pay).toMatchObject({ kind: 'credits', credits: 15, amountUsd: 15, sandbox: true });
  });

  /** What waits on the person until a workspace is opened on it. */
  const waiting = async (uid = UID) => (await db().doc(`studioUsers/${uid}`).get()).get('prepaid');
  /** Paid on the website by card or transfer, and the page closed before it opened the workspace. */
  const paidOnTheWeb = (prepaid: Record<string, unknown>) =>
    db().doc(`studioUsers/${UID}`).set({ prepaid: { billing: 'month', paymentId: 'web-1', atMs: 1, ...prepaid } });

  it('sells the first day: twenty-four hours of the whole team, once for one receipt', async () => {
    playSays(bought());
    expect(await confirm(asBuyer({ productId: TRIAL_PRODUCT }))).toEqual({ status: 'entitled', alreadyGranted: false });
    expect(await confirm(asBuyer({ productId: TRIAL_PRODUCT }))).toEqual({ status: 'entitled', alreadyGranted: true });

    const pays = await db().collection('studioPayments').get();
    expect(pays.size).toBe(1);
    expect(pays.docs[0].data()).toMatchObject({ kind: 'trial', plan: 'all', amountUsd: 1, method: 'play-store', status: 'approved', wid: null });
    expect(await waiting()).toMatchObject({ plan: 'all', trial: true });
    expect((await waiting()).credits).toBeUndefined();
  });

  it('makes the day a credit for somebody whose workspace is open already, so it is never money for nothing', async () => {
    await db().doc('workspaces/ws-open').set({ plan: 'content', trialEndsAtMs: 5, paidUntilMs: 0, accessUntilMs: 5, ownerUid: UID });
    await db().doc(`studioUsers/${UID}`).set({ workspaceId: 'ws-open' });
    playSays(bought());
    await confirm(asBuyer({ productId: TRIAL_PRODUCT }));
    expect((await db().doc('workspaces/ws-open').get()).data()).toMatchObject({ plan: 'content', trialEndsAtMs: 5, creditDays: 1 });
  });

  it('adds the app’s day to the website’s dollar, and wipes out neither', async () => {
    await paidOnTheWeb({ plan: 'content', trial: true });
    playSays(bought());
    await confirm(asBuyer({ productId: TRIAL_PRODUCT }));
    expect(await waiting()).toMatchObject({ trial: true, credits: 1 });
  });

  it('never turns a month paid on the website into the app’s day', async () => {
    await paidOnTheWeb({ plan: 'research' });
    playSays(bought());
    await confirm(asBuyer({ productId: TRIAL_PRODUCT }));
    expect(await waiting()).toEqual({ plan: 'research', billing: 'month', paymentId: 'web-1', atMs: 1, credits: 1 });
  });

  it('never turns a month bought in the app into the website’s day', async () => {
    await paidOnTheWeb({ plan: 'content', trial: true });
    playSays(bought());
    await confirm(asBuyer());
    const now = await waiting();
    expect(now).toMatchObject({ plan: 'all', billing: 'month', credits: 1 });
    expect(now.trial).toBeUndefined();
  });

  it('gives what five credits cost, not a month, to somebody without a workspace', async () => {
    playSays(bought());
    await confirm(asBuyer({ productId: creditsProductId(5) }));
    expect(await waiting()).toMatchObject({ trial: true, credits: 4 });
  });

  it('refuses a product we do not sell, whatever the store answers', async () => {
    playSays(bought());
    expect(await confirm(asBuyer({ productId: 'vexa.sales.month' }))).toMatchObject({ status: 'invalid' });
    expect((await db().collection('studioPayments').get()).size).toBe(0);
  });

  it('wants a signed-in customer and a purchase that could be real', async () => {
    expect(await refused(confirm({ data: { store: 'google', purchaseToken: PLAY_TOKEN, productId: 'vexa.all.month' } }))).toMatch(/UNAUTHENTICATED|signed in/i);
    expect(await refused(confirm({ ...asBuyer({ purchaseToken: 'short' }) }))).toMatch(/INVALID_ARGUMENT|Which purchase/i);
    expect(await refused(confirm({ ...asBuyer({ store: 'nintendo' }) }))).toMatch(/INVALID_ARGUMENT|Which purchase/i);
  });
});

describe('the free day in the app', () => {
  beforeEach(async () => {
    await clearFirestore();
  });

  const trial = (uid = UID) => (studioAppTrial as unknown as { run: (r: unknown) => Promise<unknown> }).run({ data: {}, auth: { uid, token: { email: 'free@example.com' } } });

  it('gives twenty-four hours, charges nothing, and asks for no card', async () => {
    expect(await trial()).toMatchObject({ ok: true, hours: 24 });
    const pay = (await db().doc(`studioPayments/trial_${UID}`).get()).data();
    expect(pay).toMatchObject({ kind: 'trial', amountUsd: 0, plan: 'all', method: 'app', status: 'approved' });
    expect((await db().doc(`studioUsers/${UID}`).get()).get('prepaid')).toMatchObject({ trial: true });
  });

  it('is one per account, ever', async () => {
    await trial();
    // A workspace was opened on it, so it waits no longer.
    await db().doc(`studioUsers/${UID}`).set({ trialUsedAtMs: 1 });
    expect(await refused(trial())).toMatch(/FAILED_PRECONDITION|already had your free day/i);
    expect((await db().collection('studioPayments').get()).size).toBe(1);
  });

  it('lets somebody through who has already paid, or took the day and never got in, and gives nothing twice', async () => {
    // The app opens the workspace next, and it starts on what waits. A refusal here left them outside with it.
    const prepaid = { plan: 'content', billing: 'month', paymentId: 'x', atMs: 1 };
    await db().doc(`studioUsers/${UID}`).set({ prepaid, trialUsedAtMs: 1 });
    expect(await trial()).toMatchObject({ ok: true });
    expect((await db().doc(`studioUsers/${UID}`).get()).data()).toEqual({ prepaid, trialUsedAtMs: 1 });
    expect((await db().collection('studioPayments').get()).empty).toBe(true);
  });

  it('is not offered to a workspace that is already running', async () => {
    // Seeded the way sign-up writes it, not the admin comp path's `wid`.
    await db().doc(`studioUsers/${UID}`).set({ workspaceId: 'ws-already-running' });
    expect(await refused(trial())).toMatch(/FAILED_PRECONDITION|already running/i);
  });
});
