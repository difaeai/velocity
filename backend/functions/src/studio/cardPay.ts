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
import { PLANS, PLAN_IDS, TRIAL_USD, priceUsd, type Billing, type PlanId } from './plans';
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
    })
    .safeParse(req.data ?? {});
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Choose a plan.');
  const { plan, billing, trial } = parsed.data;
  if (trial && wid) throw new HttpsError('failed-precondition', 'The one-day trial is only for a new workspace.');

  const raised = trial ? false : await customerPriceRaised(ctx.uid, Date.now());
  const usd = trial ? TRIAL_USD : priceUsd(plan, billing, raised);
  const email = typeof ctx.token.email === 'string' ? ctx.token.email : '';

  const intent = await stripe(
    'payment_intents',
    {
      amount: String(Math.round(usd * 100)),
      currency: 'usd',
      // Cards only, and nothing that would send the customer out of the app.
      'automatic_payment_methods[enabled]': 'true',
      'automatic_payment_methods[allow_redirects]': 'never',
      description: trial ? `${PLANS[plan].name} — one day` : `${PLANS[plan].name} — ${billing === 'year' ? 'one year' : '30 days'}`,
      ...(email ? { receipt_email: email } : {}),
      'metadata[uid]': ctx.uid,
      'metadata[wid]': wid ?? '',
      'metadata[plan]': plan,
      'metadata[billing]': trial ? 'month' : billing,
      'metadata[amountUsd]': String(usd),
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

/** The paid-for session, as much of it as we use. */
interface Session {
  id?: unknown;
  payment_status?: unknown;
  amount_total?: unknown;
  payment_intent?: unknown;
  customer_email?: unknown;
  customer_details?: { email?: unknown };
  metadata?: { uid?: unknown; wid?: unknown; plan?: unknown; billing?: unknown; amountUsd?: unknown; kind?: unknown; via?: unknown };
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
