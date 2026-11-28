/**
 * The money, and who the customer is — all of it from the server.
 *
 * `hydrate()` is what fills the app after a sign-in: the account, the workspace
 * it owns, what is running on it, and every payment it has ever made. Nothing
 * here is written locally and nothing is guessed; a screen shows what came back
 * or shows nothing. `refresh()` reads it again, which is what the app does after
 * a card goes through, because the plan is turned on by Stripe's webhook rather
 * than by this phone.
 *
 * The card checks are the one piece of real logic that belongs on the phone: a
 * typo should be answered in the field instead of by the bank.
 */
import { getDoc, queryDocs, type Account } from './api';
import { PLANS, type AnyPlanId } from './plans';
import { accessOf, commit, db, type Payment, type Workspace } from './store';

/* ───────────────────────────── the customer ───────────────────────────── */

/** One payment as the server wrote it down. */
type ServerPayment = {
  plan?: AnyPlanId;
  billing?: string;
  amountUsd?: number;
  method?: string;
  status?: string;
  kind?: string;
  credits?: number;
  txnId?: string | null;
  note?: string | null;
  createdAtMs?: number;
};

/** What a payment bought, in the words the history reads. */
function bought(p: ServerPayment): string {
  if (p.kind === 'trial') return 'One day free — card checked, not charged';
  if (p.kind === 'credits') return `${p.credits ?? 0} credit days`;
  if (p.kind === 'agents') return 'AI calling agents';
  const name = p.plan ? PLANS[p.plan].short : 'Vexa';
  return `${name} — ${p.billing === 'year' ? 'one year' : '30 days'}`;
}

/** Everything the app knows about this customer, read fresh. */
export async function hydrate(a: Account): Promise<void> {
  db.account = a;
  db.me.email = a.email;

  // `trialUsedAtMs` is the server's own one-free-day-ever marker.
  const user = await getDoc<{ trialUsedAtMs?: number }>(`studioUsers/${a.uid}`, a).catch(() => null);
  db.me.trialUsed = !!user?.trialUsedAtMs;

  const ws = a.wid ? await getDoc<Workspace>(`workspaces/${a.wid}`, a).catch(() => null) : null;
  db.workspace = ws;
  if (ws) {
    db.me.business = ws.brand?.name ?? ws.name ?? '';
    db.me.name = ws.brand?.name ?? a.email.split('@')[0];
    db.me.trade = ws.brand?.audience ?? '';
    db.me.about = ws.brand?.what ?? '';
    db.me.city = ws.brand?.market ?? '';
    db.me.voice = ws.brand?.language ?? '';
    db.me.plan = ws.plan;
    db.me.access = accessOf(ws);
    db.me.renews = Math.max(ws.trialEndsAtMs ?? 0, ws.paidUntilMs ?? 0);
  } else {
    db.me.plan = null;
    db.me.access = 'none';
    db.me.renews = 0;
  }

  await loadPayments(a);
  commit();
}

/** The payment history, newest first, straight out of `studioPayments`. */
export async function loadPayments(a: Account): Promise<void> {
  const rows = await queryDocs<ServerPayment>('studioPayments', { field: 'uid', value: a.uid }, a, {
    orderBy: 'createdAtMs',
    limit: 30,
  }).catch(() => []);
  db.payments = rows.map((r) => ({
    id: r.docId,
    what: bought(r),
    amount: r.amountUsd ?? 0,
    method: r.method === 'card' ? 'card' : 'bank',
    status: r.status === 'approved' ? 'approved' : r.status === 'rejected' ? 'refused' : 'pending',
    at: r.createdAtMs ?? Date.now(),
    ref: r.txnId ?? null,
    // The server issues no invoice numbers, so the app offers no receipt to download.
    receipt: null,
    card: null,
    note: r.note ?? null,
    buys: null,
  })) as Payment[];
}

/** Read the workspace and the payments again — after a charge, or on a pull. */
export async function refresh(): Promise<void> {
  const a = db.account;
  if (a) await hydrate(a);
}

/** Nobody is signed in any more: the app must know nothing about them. */
export function forget(): void {
  db.account = null;
  db.workspace = null;
  db.payments = [];
  db.me.email = '';
  db.me.name = '';
  db.me.business = '';
  db.me.trade = '';
  db.me.about = '';
  db.me.city = '';
  db.me.voice = '';
  db.me.plan = null;
  db.me.access = 'none';
  db.me.renews = 0;
  db.me.trialUsed = false;
  commit();
}

/* ───────────────────────────── the card, on the phone ───────────────────────────── */

/** What the customer types on the payment screen. The number goes no further than the gateway. */
export type CardInput = { number: string; name: string; exp: string; cvc: string };

/** Who issued it, from the first digits — what the row and the brand mark show. */
export function cardBrand(number: string): string {
  const d = number.replace(/\D/g, '');
  if (/^4/.test(d)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(d)) return 'Mastercard';
  if (/^3[47]/.test(d)) return 'Amex';
  if (/^62/.test(d)) return 'UnionPay';
  return 'Card';
}

/** The checksum every card number carries, so a typo is caught before the bank is asked. */
export function luhn(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  let even = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = digits.charCodeAt(i) - 48;
    if (even) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    even = !even;
  }
  return sum % 10 === 0;
}

/** What is wrong with what was typed, in the words the screen shows. Null when it can be sent. */
export function cardFault(c: CardInput): string | null {
  const d = c.number.replace(/\D/g, '');
  const amex = cardBrand(d) === 'Amex';
  if (d.length < (amex ? 15 : 16) || !luhn(d)) return 'That card number is not right — check it against the card.';
  if (!c.name.trim()) return 'Put the name printed on the card.';
  const when = /^(\d{2})\s*\/\s*(\d{2})$/.exec(c.exp.trim());
  if (!when) return 'The expiry goes in as MM / YY.';
  const month = Number(when[1]);
  if (month < 1 || month > 12) return `There is no month ${when[1]}.`;
  // A card is good to the last day of the month printed on it.
  if (new Date(2000 + Number(when[2]), month, 1).getTime() <= Date.now()) return `That card expired in ${c.exp.trim()}.`;
  if (c.cvc.replace(/\D/g, '').length !== (amex ? 4 : 3))
    return `The CVC is the ${amex ? '4 digits on the front' : '3 digits on the back'}.`;
  return null;
}
