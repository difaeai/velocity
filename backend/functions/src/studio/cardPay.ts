/**
 * Velocity Studio — paying a plan by debit or credit card.
 *
 * Stripe Checkout, hosted: we create a session server-side and send the
 * customer to Stripe's own page, so no card number ever touches our site and
 * there is no PCI surface in this repo. Stripe then POSTs the outcome to
 * `studioStripeWebhook`, which is public — so the signature on the request IS
 * the authentication, and it is checked before a single document changes.
 *
 * One-off charges, not subscriptions: each payment buys one month or one year,
 * exactly like the bank transfer it sits beside, so the price keeps coming from
 * our own price clock (`priceClock.ts`) rather than a fixed Stripe Price, and a
 * customer's card is never kept on file to be charged again on its own.
 *
 * The record is `studioPayments/{checkout session id}`, created when the money
 * arrives and never before: a session the customer abandons leaves nothing
 * behind, and Stripe's own retries of the same event land on the same document,
 * which is what makes a replay harmless.
 *
 * The Vexa app cannot leave for a web page, so it pays the other way round:
 * `studioCardPay` makes a PaymentIntent here — the amount is made on the
 * server, because a client that names its own price can be told to charge
 * nothing — and the app confirms that intent itself with the publishable key.
 * The card goes from the phone straight to Stripe and never through this
 * backend. Either rail ends at the same webhook, and the webhook, never the
 * phone's own word for it, is what turns a plan on.
 *
 * Credentials come from the STRIPE_ENV deploy secret (its own block — never
 * appended to the payments one):
 *   STRIPE_SECRET_KEY      sk_live_… or sk_test_…
 *   STRIPE_WEBHOOK_SECRET  whsec_… from the endpoint added in the dashboard
 *   STRIPE_PUBLISHABLE_KEY pk_live_… or pk_test_…, handed to the app so the
 *                          key it confirms with can never drift from the
 *                          secret key the intent was made with
 *
 * shortcut: plans only. A month of AI calling agents or a pack of credit days
 * is still paid by transfer; add them here the day a customer asks to card one.
 */
import { logger } from 'firebase-functions';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { z } from 'zod';

import { db } from '../lib/firebase';
import { requireAuth } from '../lib/guards';
import { decideStudioPayment } from './index';
import { CREDIT_DAY_USD, CREDIT_PACKS, PLANS, PLAN_IDS, TRIAL_USD, priceUsd, type Billing, type PlanId } from './plans';
import { customerPriceRaised } from './priceClock';
import { verifyStripeEvent } from './stripeSignature';

const env = (name: string): string => (process.env[name] ?? '').trim();

/** Where Stripe sends the customer back to. Never a URL from the client: that is an open redirect. */
const RETURNS = {
  start: '/studio/start?paid=card',
  billing: '/dashboard/social/billing?paid=card',
} as const;

const webOrigin = (): string => (process.env.VELOCITY_WEB_ORIGIN ?? 'https://velocityrides.app').replace(/\/+$/, '');

async function stripe(path: string, form: Record<string, string>, idempotencyKey?: string): Promise<Record<string, unknown>> {
  const key = env('STRIPE_SECRET_KEY');
  if (!key) throw new HttpsError('failed-precondition', 'Card payments are not open yet. Pay by bank transfer instead.');
  let res: Response;
  try {
    res = await fetch(`https://api.stripe.com/v1/${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: new URLSearchParams(form).toString(),
      // A gateway that has stopped answering should be an error on the screen, not a minute of spinner.
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    logger.error('stripe: unreachable', { path, error: e instanceof Error ? e.message : String(e) });
    throw new HttpsError('unavailable', 'The card gateway did not answer. Try again, or pay by bank transfer.');
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    // Stripe's own wording can name the account or the key, so it is logged and never returned.
    logger.error('stripe: request refused', { path, status: res.status, error: body.error });
    throw new HttpsError('internal', 'The card gateway refused that. Try bank transfer, or tell us and we will fix it.');
  }
  return body;
}

/**
 * Hand the customer a Stripe Checkout page for the plan they picked. Writes
 * nothing: what they are buying travels as the session's metadata, and the
 * price is worked out here so the client cannot name its own.
 */
export const studioCardCheckout = onCall(async (req) => {
  const ctx = requireAuth(req);
  const wid = typeof ctx.token.ws === 'string' ? ctx.token.ws : null;
  // The same gate the transfer has: before a workspace exists, the plan is parked on a proved address.
  if (!wid && ctx.token.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Verify your email first — type the code we sent you.');
  }
  const parsed = z
    .object({
      plan: z.enum(PLAN_IDS as [PlanId, ...PlanId[]]),
      billing: z.enum(['month', 'year']).optional().default('month'),
      where: z.enum(['start', 'billing']).optional().default('start'),
      /** One day of that plan for TRIAL_USD instead of a month of it. */
      trial: z.literal(true).optional(),
    })
    .safeParse(req.data ?? {});
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Choose a plan.');
  const { plan, billing, where, trial } = parsed.data;
  // The day is what a workspace starts on, so it can only be bought before there is one.
  if (trial && wid) throw new HttpsError('failed-precondition', 'The one-day trial is only for a new workspace.');

  // A trial is a dollar, always: the price clock is the plan's, and must not be started by it either.
  const raised = trial ? false : await customerPriceRaised(ctx.uid, Date.now());
  const usd = trial ? TRIAL_USD : priceUsd(plan, billing, raised);
  const email = typeof ctx.token.email === 'string' ? ctx.token.email : '';
  const base = webOrigin();

  const session = await stripe(
    'checkout/sessions',
    {
      mode: 'payment',
      success_url: `${base}${RETURNS[where]}`,
      cancel_url: `${base}${RETURNS[where].split('?')[0]}?paid=cancelled`,
      ...(email ? { customer_email: email } : {}),
      client_reference_id: ctx.uid,
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(Math.round(usd * 100)),
      'line_items[0][price_data][product_data][name]': trial
        ? `${PLANS[plan].name} — one day`
        : `${PLANS[plan].name} — ${billing === 'year' ? 'one year' : '30 days'}`,
      'metadata[uid]': ctx.uid,
      'metadata[wid]': wid ?? '',
      'metadata[plan]': plan,
      'metadata[billing]': trial ? 'month' : billing,
      'metadata[amountUsd]': String(usd),
      ...(trial ? { 'metadata[kind]': 'trial' } : {}),
    },
    // A double tap buys one session, not two. The amount is in the key because
    // Stripe refuses a key reused with different parameters: without it, someone
    // who tries the month and then the day inside the same minute is told the
    // gateway refused them, which is both wrong and unfixable from their side.
    `studio-${ctx.uid}-${plan}-${billing}-${trial ? 'day' : 'period'}-${Math.round(usd * 100)}-${Math.floor(Date.now() / 60_000)}`,
  );
  const url = typeof session.url === 'string' ? session.url : '';
  if (!url) throw new HttpsError('internal', 'The card gateway gave no payment page.');
  return { url };
});

/**
 * The same plan, paid from inside an app that must not leave for a web page.
 * Writes nothing: this hands back a PaymentIntent for the app to confirm with
 * the publishable key, and the webhook is still what records the money.
 */
export const studioCardPay = onCall(async (req) => {
  const ctx = requireAuth(req);
  const wid = typeof ctx.token.ws === 'string' ? ctx.token.ws : null;
  if (!wid && ctx.token.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Verify your email first — type the code we sent you.');
  }
  const parsed = z
    .object({
      plan: z.enum(PLAN_IDS as [PlanId, ...PlanId[]]),
      billing: z.enum(['month', 'year']).optional().default('month'),
      trial: z.literal(true).optional(),
      /** Days of the team's work on top of a plan, instead of a month of it. */
      credits: z
        .number()
        .int()
        .refine((n) => (CREDIT_PACKS as readonly number[]).includes(n), 'Not a pack we sell')
        .optional(),
    })
    .safeParse(req.data ?? {});
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Choose a plan.');
  const { plan, billing, trial, credits } = parsed.data;
  if (trial && wid) throw new HttpsError('failed-precondition', 'The one-day trial is only for a new workspace.');
  // Credit days are days of a workspace's work: there has to be one to add them to.
  if (credits && !wid) throw new HttpsError('failed-precondition', 'Credit days are for a workspace that is already running.');
  if (credits && trial) throw new HttpsError('invalid-argument', 'A trial day and credit days are not bought together.');

  const raised = trial || credits ? false : await customerPriceRaised(ctx.uid, Date.now());
  const usd = credits ? credits * CREDIT_DAY_USD : trial ? TRIAL_USD : priceUsd(plan, billing, raised);
  const email = typeof ctx.token.email === 'string' ? ctx.token.email : '';

  const intent = await stripe(
    'payment_intents',
    {
      amount: String(Math.round(usd * 100)),
      currency: 'usd',
      // Cards only, and nothing that would send the customer out of the app.
      'automatic_payment_methods[enabled]': 'true',
      'automatic_payment_methods[allow_redirects]': 'never',
      description: credits
        ? `${credits} credit days`
        : trial
          ? `${PLANS[plan].name} — one day`
          : `${PLANS[plan].name} — ${billing === 'year' ? 'one year' : '30 days'}`,
      ...(email ? { receipt_email: email } : {}),
      'metadata[uid]': ctx.uid,
      'metadata[wid]': wid ?? '',
      'metadata[plan]': plan,
      'metadata[billing]': trial ? 'month' : billing,
      'metadata[amountUsd]': String(usd),
      ...(credits ? { 'metadata[kind]': 'credits', 'metadata[credits]': String(credits) } : {}),
      // What tells this intent from the one Checkout makes for itself: a
      // completed session raises BOTH events, and crediting each would sell one
      // month twice. Only an intent marked here is ours to record.
      'metadata[via]': 'app',
      ...(trial ? { 'metadata[kind]': 'trial' } : {}),
    },
    // A double tap on Pay reuses one intent rather than making two charges.
    `app-${ctx.uid}-${plan}-${billing}-${trial ? 'day' : 'period'}-${Math.round(usd * 100)}-${Math.floor(Date.now() / 60_000)}`,
  );
  const clientSecret = typeof intent.client_secret === 'string' ? intent.client_secret : '';
  const publishableKey = env('STRIPE_PUBLISHABLE_KEY');
  // Without the publishable key the app has nothing to confirm with, and a
  // charge nobody can finish is worse than being told the till is shut.
  if (!clientSecret || !publishableKey) {
    logger.error('stripe: no client secret or publishable key for the app', { hasSecret: !!clientSecret, hasPk: !!publishableKey });
    throw new HttpsError('failed-precondition', 'Card payments are not open yet. Pay by bank transfer instead.');
  }
  return { clientSecret, publishableKey, amountUsd: usd };
});

/**
 * What the card is checked for before a free day is given. Stripe's floor for
 * a USD charge is 50 cents — a rupee, or a cent, is not a transaction it will
 * accept — so this is the smallest amount that can be put in front of an
 * issuer. It is an AUTHORISATION, never a charge: `capture_method: manual`
 * holds it, `studioTrialStart` cancels it a second later, and the customer's
 * statement never shows a payment. An uncancelled hold falls off by itself.
 */
const VERIFY_USD = 0.5;

/** Read one object back from Stripe. The app's word for what happened is never enough. */
async function stripeGet(path: string): Promise<Record<string, unknown>> {
  const key = env('STRIPE_SECRET_KEY');
  if (!key) throw new HttpsError('failed-precondition', 'Card payments are not open yet.');
  let res: Response;
  try {
    res = await fetch(`https://api.stripe.com/v1/${path}`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    logger.error('stripe: unreachable', { path, error: e instanceof Error ? e.message : String(e) });
    throw new HttpsError('unavailable', 'The card gateway did not answer. Try again.');
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    logger.error('stripe: read refused', { path, status: res.status, error: body.error });
    throw new HttpsError('internal', 'The card gateway refused that.');
  }
  return body;
}

/**
 * The free day: no money, but a real card.
 *
 * The owner's rule (2026-11-27) replaced the dollar the trial used to cost with
 * a card that is put in front of its issuer — which proves rather more than a
 * dollar did: that the number is real, that the bank will let it pay, and that
 * there is something on it. This hands back the intent to hold; nothing is
 * written until `studioTrialStart`, so a customer who shuts the app halfway
 * leaves no trial behind and no money anywhere.
 */
export const studioTrialVerify = onCall(async (req) => {
  const ctx = requireAuth(req);
  const wid = typeof ctx.token.ws === 'string' ? ctx.token.ws : null;
  // Same rule the paid trial has: the day is what a workspace starts on.
  if (wid) throw new HttpsError('failed-precondition', 'The free day is only for a new workspace.');

  const user = (await db.doc(`studioUsers/${ctx.uid}`).get()).data() ?? {};
  if (user.trialUsedAtMs) throw new HttpsError('failed-precondition', 'You have already had your free day.');
  if (user.prepaid) throw new HttpsError('failed-precondition', 'You have already paid for a plan — finish setting it up.');

  const intent = await stripe(
    'payment_intents',
    {
      amount: String(Math.round(VERIFY_USD * 100)),
      currency: 'usd',
      // Held, not taken: this is the whole point of the free day.
      capture_method: 'manual',
      'automatic_payment_methods[enabled]': 'true',
      'automatic_payment_methods[allow_redirects]': 'never',
      description: 'Vexa — card check for the free day (not a charge)',
      'metadata[uid]': ctx.uid,
      'metadata[kind]': 'verify',
      'metadata[via]': 'app',
    },
    `trial-${ctx.uid}-${Math.floor(Date.now() / 60_000)}`,
  );
  const clientSecret = typeof intent.client_secret === 'string' ? intent.client_secret : '';
  const publishableKey = env('STRIPE_PUBLISHABLE_KEY');
  if (!clientSecret || !publishableKey) {
    logger.error('stripe: no client secret or publishable key for the trial check');
    throw new HttpsError('failed-precondition', 'Card checks are not open yet. Pay by bank transfer instead.');
  }
  return { clientSecret, publishableKey, holdUsd: VERIFY_USD };
});

/**
 * The card passed: give the hold back and start the day.
 *
 * The intent is read from Stripe with our own key, so the proof is the
 * gateway's, not the phone's — an app saying "it worked" buys nothing. One free
 * day per account, ever, kept by `trialUsedAtMs` written in the same
 * transaction as the record of it.
 */
export const studioTrialStart = onCall(async (req) => {
  const ctx = requireAuth(req);
  const parsed = z.object({ paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9_]{8,200}$/) }).safeParse(req.data ?? {});
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Which card check?');
  const id = parsed.data.paymentIntentId;

  const intent = await stripeGet(`payment_intents/${id}`);
  const meta = (intent.metadata ?? {}) as Record<string, unknown>;
  if (meta.uid !== ctx.uid || meta.kind !== 'verify') {
    logger.warn('stripe: trial start for an intent that is not this customer’s card check', { id, uid: ctx.uid });
    throw new HttpsError('permission-denied', 'That card check is not yours.');
  }
  // A held authorisation is what a passing card leaves behind. Anything else —
  // never confirmed, already cancelled, or (never ours) captured — is not proof.
  if (intent.status !== 'requires_capture') {
    throw new HttpsError('failed-precondition', 'That card was not accepted. Try another one.');
  }

  // Give it back first: the customer must never be left holding our check.
  try {
    await stripe(`payment_intents/${id}/cancel`, {});
  } catch (e) {
    // The hold falls off by itself within a week, so the day is still theirs.
    logger.error('stripe: could not release the card check — it will expire on its own', {
      id,
      error: e instanceof Error ? e.message : String(e),
    });
  }

  const now = Date.now();
  await db.runTransaction(async (tx) => {
    const userRef = db.doc(`studioUsers/${ctx.uid}`);
    const user = (await tx.get(userRef)).data() ?? {};
    if (user.trialUsedAtMs) throw new HttpsError('failed-precondition', 'You have already had your free day.');
    if ((await tx.get(db.doc(`studioPayments/${id}`))).exists) return;
    tx.create(db.doc(`studioPayments/${id}`), {
      wid: null,
      uid: ctx.uid,
      business: null,
      email: typeof ctx.token.email === 'string' ? ctx.token.email : null,
      // The free day is the whole team: nothing is being sold, so there is
      // nothing to hold back, and it is the plan the day should sell.
      plan: 'all' as PlanId,
      billing: 'month' as Billing,
      amountUsd: 0,
      kind: 'trial',
      txnId: id,
      txnKey: null,
      screenshotPath: null,
      analysis: null,
      method: 'card',
      status: 'pending',
      createdAtMs: now,
      decidedAtMs: null,
      decidedBy: null,
      note: null,
    });
    tx.set(userRef, { trialUsedAtMs: now }, { merge: true });
  });

  await decideStudioPayment(id, true, 'stripe', `One day free — card checked for $${VERIFY_USD} and released, nothing charged`);
  return { ok: true, hours: 24 };
});

/** The paid-for session, as much of it as we use. */
interface Session {
  id?: unknown;
  payment_status?: unknown;
  amount_total?: unknown;
  payment_intent?: unknown;
  customer_email?: unknown;
  customer_details?: { email?: unknown };
  metadata?: {
    uid?: unknown;
    wid?: unknown;
    plan?: unknown;
    billing?: unknown;
    amountUsd?: unknown;
    kind?: unknown;
    credits?: unknown;
    via?: unknown;
  };
}

/**
 * What a completed session does: one `studioPayments` document, already proved,
 * approved down the same path an admin's approval takes. Pure of HTTP so it is
 * callable from a test.
 */
export async function recordCardPayment(session: Session): Promise<'approved' | 'ignored' | 'already'> {
  const id = typeof session.id === 'string' ? session.id : '';
  // A checkout session (`cs_`) or, from the app, the intent it paid (`pi_`).
  if (!/^(cs|pi)_[A-Za-z0-9_]{8,200}$/.test(id)) {
    // A completed checkout we cannot read at all — most likely the endpoint was
    // created with Stripe's "thin" payload, which sends ids instead of the
    // session. Thrown rather than shrugged off: a 500 makes Stripe retry and
    // turns the endpoint red in the dashboard, where a silent 200 would leave a
    // charged card with no plan and nothing to see.
    logger.error('stripe: completed session carries no id we can use — is the endpoint on the Snapshot payload?', { id });
    throw new Error('stripe: unreadable checkout session');
  }
  if (session.payment_status !== 'paid') return 'ignored';
  const meta = session.metadata ?? {};
  const uid = typeof meta.uid === 'string' ? meta.uid : '';
  const plan = typeof meta.plan === 'string' && (PLAN_IDS as readonly string[]).includes(meta.plan) ? (meta.plan as PlanId) : null;
  if (!uid || !plan) {
    // Our own metadata is missing: the money is in Stripe and nobody can be credited from here.
    logger.error('stripe: paid session carries no plan of ours', { id, uid, plan: meta.plan });
    return 'ignored';
  }
  // A day of that plan rather than a month of it; `decideStudioPayment` reads this and parks a trial.
  const trial = meta.kind === 'trial';
  // Days of work on top of a plan: the same path adds them to the workspace.
  const days = meta.kind === 'credits' ? Number(meta.credits) || 0 : 0;
  const billing: Billing = !trial && meta.billing === 'year' ? 'year' : 'month';
  const wid = typeof meta.wid === 'string' && meta.wid ? meta.wid : null;
  const cents = typeof session.amount_total === 'number' ? session.amount_total : 0;
  const amountUsd = cents > 0 ? cents / 100 : Number(meta.amountUsd) || priceUsd(plan, billing);
  const quoted = Number(meta.amountUsd);
  if (quoted && Math.abs(quoted - amountUsd) > 0.01) {
    // Never a reason to refuse money that arrived — but somebody should see it.
    logger.warn('stripe: paid a different amount than quoted', { id, quoted, amountUsd });
  }

  const payRef = db.doc(`studioPayments/${id}`);
  await db.runTransaction(async (tx) => {
    if ((await tx.get(payRef)).exists) return;
    tx.create(payRef, {
      wid,
      uid,
      business: null,
      // Whatever address Stripe took the payment under, so the row can be answered.
      email:
        (typeof session.customer_details?.email === 'string' ? session.customer_details.email : null) ??
        (typeof session.customer_email === 'string' ? session.customer_email : null),
      plan,
      billing,
      amountUsd,
      ...(trial ? { kind: 'trial' } : {}),
      ...(days ? { kind: 'credits', credits: days } : {}),
      // What the owner searches for in Stripe; there is no receipt to read, so none is kept.
      txnId: typeof session.payment_intent === 'string' ? session.payment_intent : id,
      txnKey: null,
      screenshotPath: null,
      analysis: null,
      method: 'card',
      status: 'pending',
      createdAtMs: Date.now(),
      decidedAtMs: null,
      decidedBy: null,
      note: null,
    });
  });

  try {
    await decideStudioPayment(id, true, 'stripe', 'Paid by card');
    return 'approved';
  } catch (e) {
    // Stripe retries the same event; an already-decided payment is done, not failed.
    if (e instanceof HttpsError && e.code === 'failed-precondition') return 'already';
    throw e;
  }
}

/** A PaymentIntent the app confirmed, as much of it as we use. */
interface Intent {
  id?: unknown;
  status?: unknown;
  amount_received?: unknown;
  receipt_email?: unknown;
  metadata?: Session['metadata'];
}

/**
 * The app's rail, which arrives as an intent rather than a session. The money
 * it records is the amount Stripe took, and the plan is the one this backend
 * put in the intent's metadata — never anything the phone said afterwards.
 */
export async function recordCardIntent(intent: Intent): Promise<'approved' | 'ignored' | 'already'> {
  const id = typeof intent.id === 'string' ? intent.id : '';
  if (!/^pi_[A-Za-z0-9_]{8,200}$/.test(id)) {
    logger.error('stripe: succeeded intent carries no id we can use — is the endpoint on the Snapshot payload?', { id });
    throw new Error('stripe: unreadable payment intent');
  }
  if (intent.status !== 'succeeded') return 'ignored';
  // Checkout's own intent is recorded from its session, not from here; this
  // event arrives for that one too, and both would buy the same month.
  if (intent.metadata?.via !== 'app') return 'ignored';
  // The free day's card check is not a purchase, whatever became of the hold:
  // `studioTrialStart` is the only thing that may turn one into a trial.
  if (intent.metadata?.kind === 'verify') return 'ignored';
  return recordCardPayment({
    id,
    payment_status: 'paid',
    amount_total: intent.amount_received,
    payment_intent: id,
    customer_email: intent.receipt_email,
    metadata: intent.metadata,
  });
}

/**
 * Stripe's outcome. Unauthenticated by design — the signature is what is
 * trusted — so nothing here reads the body before `verifyStripeEvent` has
 * passed, and a bad signature gets a 400 and no clue why.
 */
export const studioStripeWebhook = onRequest({ cors: false, invoker: 'public' }, async (req, res) => {
  const event = verifyStripeEvent(req.rawBody, req.header('stripe-signature'), env('STRIPE_WEBHOOK_SECRET'));
  if (!event) {
    logger.warn('stripe: webhook signature refused');
    res.status(400).send('bad signature');
    return;
  }
  if (event.type !== 'checkout.session.completed' && event.type !== 'payment_intent.succeeded') {
    // Everything else is for the dashboard, not for us; a 200 stops Stripe retrying it.
    res.status(200).send('ignored');
    return;
  }
  try {
    const object = (event.data as { object?: Session & Intent } | undefined)?.object ?? {};
    const outcome =
      event.type === 'payment_intent.succeeded' ? await recordCardIntent(object as Intent) : await recordCardPayment(object as Session);
    logger.info('stripe: card payment', { outcome, event: event.type, object: object.id });
    res.status(200).send(outcome);
  } catch (e) {
    // A 500 is what makes Stripe try again, which is what we want for a transient failure.
    logger.error('stripe: could not record a paid session', { error: e instanceof Error ? e.message : String(e) });
    res.status(500).send('retry');
  }
});
