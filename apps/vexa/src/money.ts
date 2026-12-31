/**
 * The money, and who the customer is — all of it from the server.
 *
 * `hydrate()` is what fills the app after a sign-in: the account, the workspace
 * it owns, what is running on it, and every payment it has ever made. Nothing
 * here is written locally and nothing is guessed; a screen shows what came back
 * or shows nothing. `refresh()` reads it again, which is what the app does
 * after a purchase, because the plan is turned on by the backend verifying the
 * store's receipt rather than by this phone.
 */
import { call, getDoc, queryDocs, type Account } from './api';
import { forgetStoreAccount, syncOwnedOnce } from './iap';
import { PLANS, type AnyPlanId } from './plans';
import { forgetSession, keepSession } from './session';
import { accessOf, clearStore, commit, db, type Payment, type Workspace } from './store';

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
  if (p.kind === 'viral') return 'Go Viral with Vexa campaign credits';
  if (p.kind === 'trial') return 'One day free — nothing charged';
  if (p.kind === 'credits') return `${p.credits ?? 0} credits`;
  if (p.kind === 'agents') return 'AI calling agents';
  const name = p.plan ? PLANS[p.plan].short : 'Vexa';
  return `${name} — ${p.billing === 'year' ? 'one year' : '30 days'}`;
}

/** Everything the app knows about this customer, read fresh. */
export async function hydrate(a: Account): Promise<void> {
  if (db.account?.uid !== a.uid) clearStore();
  db.account = a;
  db.me.email = a.email;
  // Every route into the app comes through here — the two sign-ins, a resumed
  // launch, and each token a payment refreshed — so this is the one place that
  // has to remember the account for the next launch.
  keepSession(a);

  // `trialUsedAtMs` is the server's own one-free-day-ever marker.
  const user = await call<{ trialUsed: boolean; houseAdmin: boolean }>('vexaAccountStatus', {}, a).catch(() => null);
  if (db.account !== a) return;
  db.me.trialUsed = !!user?.trialUsed;
  db.me.houseAdmin = !!user?.houseAdmin;

  const ws = a.wid ? await getDoc<Workspace>(`workspaces/${a.wid}`, a).catch(() => null) : null;
  if (db.account !== a) return;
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
    db.me.name = a.email.split('@')[0];
    db.me.plan = null;
    db.me.access = 'none';
    db.me.renews = 0;
  }

  await loadPayments(a);
  commit();

  // Anything the store charged for and nobody granted — the app closed on the
  // store's own sheet, a connection that died — is settled here, once.
  if (db.account !== a) return;
  void syncOwnedOnce(a).then(() => loadPayments(a).then(commit));
}

/** The payment history, newest first, straight out of `studioPayments`. */
export async function loadPayments(a: Account): Promise<void> {
  const rows = await queryDocs<ServerPayment>('studioPayments', { field: 'uid', value: a.uid }, a, {
    orderBy: 'createdAtMs',
    limit: 30,
  }).catch(() => []);
  if (db.account !== a) return;
  db.payments = rows.map((r) => ({
    id: r.docId,
    what: bought(r),
    amount: r.amountUsd ?? 0,
    // The rails it can have come in on: a card on the web, a store purchase
    // in the app, the free day, or a transfer somebody checked by hand.
    method: (['card', 'app-store', 'play-store', 'app'] as const).find((k) => k === r.method) ?? 'bank',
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
  forgetStoreAccount();
  forgetSession();
  clearStore();
}
