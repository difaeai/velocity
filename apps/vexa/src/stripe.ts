/**
 * The card, from the phone straight to Stripe.
 *
 * Two posts, both with the PUBLISHABLE key, which is public by design: one
 * makes a payment method out of the card, the other confirms the intent that
 * Velocity's server priced. The number never reaches Velocity — not a log, not
 * a function, not a document — so there is nothing of a card here to leak.
 *
 * The amount is NOT here either. It comes from `studioCardPay`, because a
 * client that names its own price can be told to charge a penny.
 *
 * shortcut: raw card numbers through Stripe's API need "raw card data APIs"
 * enabled on the account — free for test mode, a PCI SAQ D for live. If that
 * is refused for live, this one file is replaced by @stripe/stripe-react-native
 * (its CardField keeps the number inside the SDK) and nothing else changes.
 */

const TIMEOUT_MS = 25_000;

export type Card = { number: string; name: string; exp: string; cvc: string };
/**
 * `held` is the free day's answer: the card was accepted and an authorisation
 * is sitting on it, waiting to be given back. A plan's intent captures itself,
 * so a plan only ever comes back `held: false`.
 */
export type Paid = { ok: true; ref: string; held: boolean } | { ok: false; reason: string };

async function stripe(path: string, form: Record<string, string>, publishableKey: string): Promise<Record<string, unknown>> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`https://api.stripe.com/v1/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${publishableKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      signal: stop.signal,
    });
  } catch {
    throw new Error('The card gateway did not answer. Try again in a moment.');
  } finally {
    clearTimeout(timer);
  }
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

/**
 * What to tell the customer. Stripe writes its own decline messages for exactly
 * this, so they are used as they come; only the cases it has no sentence for
 * get ours.
 */
export function reason(body: Record<string, unknown>): string {
  const error = body.error as { message?: unknown; code?: unknown } | undefined;
  if (typeof error?.message === 'string' && error.message) return error.message;
  const status = typeof body.status === 'string' ? body.status : '';
  if (status === 'requires_action') {
    // 3-D Secure needs a web view or the Stripe SDK; neither is in the app yet.
    return 'Your bank wants to check this payment itself. Use a different card, or pay by bank transfer.';
  }
  if (status === 'requires_payment_method') return 'That card was not accepted. Try another one.';
  return 'The payment did not go through. Try again, or pay by bank transfer.';
}

/** The intent id is the part of its client secret before the secret itself. */
export const intentId = (clientSecret: string) => clientSecret.split('_secret_')[0];

/** Charge the card for the intent the server made. */
export async function payWithCard(clientSecret: string, publishableKey: string, card: Card): Promise<Paid> {
  const digits = card.number.replace(/\D/g, '');
  const when = /^(\d{2})\s*\/\s*(\d{2})$/.exec(card.exp.trim());
  if (!when) return { ok: false, reason: 'The expiry goes in as MM / YY.' };

  const method = await stripe(
    'payment_methods',
    {
      type: 'card',
      'card[number]': digits,
      'card[exp_month]': when[1],
      'card[exp_year]': `20${when[2]}`,
      'card[cvc]': card.cvc.replace(/\D/g, ''),
      'billing_details[name]': card.name.trim(),
    },
    publishableKey,
  );
  const pm = typeof method.id === 'string' ? method.id : '';
  if (!pm) return { ok: false, reason: reason(method) };

  const paid = await stripe(
    `payment_intents/${intentId(clientSecret)}/confirm`,
    { client_secret: clientSecret, payment_method: pm },
    publishableKey,
  );
  if (paid.status === 'succeeded' || paid.status === 'requires_capture') {
    return { ok: true, ref: typeof paid.id === 'string' ? paid.id : pm, held: paid.status === 'requires_capture' };
  }
  return { ok: false, reason: reason(paid) };
}
