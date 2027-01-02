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
import { call, getDoc, queryDocs, refresh as newToken, type Account } from './api';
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
  if (p.kind === 'trial' && !p.amountUsd) return 'One day free — nothing charged';
  if (p.kind === 'credits') return `${p.credits ?? 0} credits`;
  if (p.kind === 'agents') return 'AI calling agents';
  const name = p.plan ? PLANS[p.plan].short : 'Vexa';
  if (p.kind === 'trial') return `${name} — one day`;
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

  // Whether this account still has a first day is the server's to say: the website's dollar counts too.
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
  // store's own sheet, a connection that died — is settled here, once. Behind
  // the first paint, because opening a workspace outlasts the splash.
  if (db.account !== a) return;
  void syncOwnedOnce(a)
    .then(async (first) => {
      await loadPayments(a);
      commit();
      if (first) await openPaid(a);
    })
    .catch(() => undefined);
}

/**
 * Opens what this account has paid for, or gives back the workspace that is
 * already there, as the website does it. The answer is the new token, since the
 * workspace is written in it. Null when nothing is paid.
 */
async function openWorkspace(a: Account): Promise<Account | null> {
  try {
    await call('studioCreateWorkspace', {}, a);
  } catch (e) {
    if (e instanceof Error && /^Pay for a plan/.test(e.message)) return null;
    throw e;
  }
  return newToken(a);
}

/**
 * Paid for, and this phone knows no workspace: the website's dollar, a transfer
 * approved meanwhile, or a purchase whose last step was cut off. It opens by
 * itself, so that nobody is offered again what they have.
 */
async function openPaid(a: Account): Promise<void> {
  if (a.wid || !db.me.paid || db.account !== a) return;
  const next = await openWorkspace(a);
  if (next && db.account === a) await hydrate(next);
}

/**
 * Before any money moves, when this phone knows no workspace or the first day
 * is what they want. The server is asked, because the website may have been paid
 * meanwhile, and no answer means no sale. A workspace opens only on a proved
 * address, so that is proved before paying and never after.
 *
 * `go`: sell it. `open`: it was theirs already, and it is running. `verify`:
 * the address first. Otherwise the words that say why not.
 */
export async function beforePaying(kind: 'trial' | 'day' | 'plan' | 'credits'): Promise<'go' | 'open' | 'verify' | { stop: string }> {
  const first = kind === 'trial' || kind === 'day';
  const was = db.account;
  if (!was) return { stop: 'Sign in first.' };
  if (was.wid && !first) return 'go';

  let a = await newToken(was);
  // Once proved stays proved: a look-up that failed just now reads as not proved.
  const proved = !!a.wid || a.emailVerified || was.emailVerified;
  if (!a.wid && proved) a = (await openWorkspace(a)) ?? a;
  await hydrate(a);
  if (!proved) return 'verify';

  if (a.wid) {
    if (db.me.access === 'none') {
      return first ? { stop: 'This account has had its first day. Choose a plan and Vexa carries on. Nothing was charged.' } : 'go';
    }
    return first ? 'open' : { stop: 'Vexa is already running on this account, so nothing was charged. Press again if you still want to buy this.' };
  }
  // The website takes one payment at a time too. Only the free day costs nothing meanwhile.
  if (kind !== 'trial' && db.payments.some((p) => p.status === 'pending')) {
    return { stop: 'We have your payment and are checking it. Vexa opens by itself when it is through, so there is nothing to pay here.' };
  }
  return 'go';
}

/** The payment history, newest first, straight out of `studioPayments`. */
export async function loadPayments(a: Account): Promise<void> {
  const rows = await queryDocs<ServerPayment>('studioPayments', { field: 'uid', value: a.uid }, a, {
    orderBy: 'createdAtMs',
    limit: 30,
  }).catch(() => []);
  if (db.account !== a) return;
  // Campaign credits need no workspace, so they say nothing about one.
  db.me.paid = rows.some((r) => r.status === 'approved' && r.kind !== 'viral');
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
  if (!a) return;
  // The workspace is written in the token, so one opened on the website since this token was taken is not in it yet.
  const now = a.wid ? a : await newToken(a).catch(() => a);
  if (db.account !== a) return; // signed out meanwhile
  await hydrate(now);
  await openPaid(now).catch(() => undefined);
}

/** Nobody is signed in any more: the app must know nothing about them. */
export function forget(): void {
  forgetStoreAccount();
  forgetSession();
  clearStore();
}
