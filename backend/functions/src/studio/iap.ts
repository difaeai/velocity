/**
 * Velocity Studio — plans bought inside the Vexa app, through the app stores.
 *
 * Apple and Google both require their own billing for a subscription used
 * inside an app, so the phone cannot hand us a card: it buys from the store,
 * and the store hands it a receipt. This file is the only thing that believes a
 * receipt, and it never believes the phone.
 *
 *   Apple   `purchaseToken` is the StoreKit 2 signed transaction (a JWS). The
 *           certificate chain that signed it travels inside it, so it is
 *           verified here against Apple's own root — no Apple credential of
 *           ours is needed at all. A forged receipt fails at the root.
 *   Google  `purchaseToken` is opaque, so it is read back from the Play
 *           Developer API with the function's own service account. The answer
 *           is Google's, not the app's.
 *
 * Nothing here auto-renews, because nothing in Studio does: a payment buys one
 * day, one month or one year and then stops. So all eleven products are one-time
 * purchases — Apple non-renewing subscriptions and Play one-time products,
 * consumed after they are granted so the same customer can buy the next month
 * — and there are no renewals to be told about and no subscription state to
 * keep in step with a store.
 *
 * Whatever the store says is then sold the same way everything else in Studio
 * is: one `studioPayments` document, approved through `decideStudioPayment`, so
 * a plan bought on a phone lands in the same history, on the same workspace, as
 * a card payment or a bank transfer. The product the customer gets is the one
 * the *store* named, never the one the client asked for.
 *
 * What the owner must create before any of this can answer:
 *   • App Store Connect — seven non-renewing subscriptions and four
 *     consumables, with the ids in `IAP_PRODUCT_IDS`.
 *   • Play Console — the same eleven products, and the Google Play Android
 *     Developer API linked to this GCP project with the functions' service
 *     account invited as a user with "View financial data".
 * Until then `studioIapConfirm` refuses every purchase, and refuses it loudly.
 *
 * shortcut: a refund is not clawed back — the customer keeps the month they
 * were refunded for. Add Apple's App Store Server Notifications and Play's
 * voided-purchases API the first time that is worth more than the goodwill.
 */
import { createVerify, X509Certificate } from 'node:crypto';

import { GoogleAuth } from 'google-auth-library';
import { logger } from 'firebase-functions';
import { HttpsError, onCall } from '../lib/sessionCallable';
import { z } from 'zod';

import { db, FieldValue } from '../lib/firebase';
import { isDocId, requireAuth } from '../lib/guards';
import { decideStudioPayment } from './index';
import { CREDIT_PACKS, PLAN_IDS, TRIAL_USD, priceUsd, type Billing, type PlanId } from './plans';

/** The one app id, on both stores. Registered; never change it. */
export const APP_ID = 'com.vexavelocity.com';

/**
 * Apple Root CA - G3, which signs the chain inside every StoreKit transaction.
 * Public (apple.com/certificateauthority), pinned here so a receipt signed by
 * anything else — including a perfectly valid chain of somebody's own making —
 * cannot buy a plan. SHA-256 63:34:3A:BF:…:91:79.
 */
const APPLE_ROOT_CA = `-----BEGIN CERTIFICATE-----
MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwS
QXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9u
IEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcN
MTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBS
b290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9y
aXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49
AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtf
TjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517
IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySr
MA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gA
MGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4
at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM
6BgD56KyKA==
-----END CERTIFICATE-----`;

/* ------------------------------- the products ------------------------------- */

/** A plan on a cycle: `vexa.all.month`. One store product per plan and cycle. */
export const productIdFor = (plan: PlanId, billing: Billing): string => `vexa.${plan}.${billing}`;
/** A pack of credit days: `vexa.credits.10`. Consumable — buy it again next week. */
export const creditsProductId = (days: number): string => `vexa.credits.${days}`;

/** Every id the app may ask the stores about, and the only ones we honour. */
export const VIRAL_PRODUCT = 'vexa.viral.50';
export const VIRAL_PRICE = 50;
/** The first day, as the website sells it for a dollar. The app offers it once a store lists it, and the free day until then. */
export const TRIAL_PRODUCT = 'vexa.trial.day';
export const IAP_PRODUCT_IDS: string[] = [
  VIRAL_PRODUCT,
  TRIAL_PRODUCT,
  ...PLAN_IDS.flatMap((plan) => (['month', 'year'] as Billing[]).map((billing) => productIdFor(plan, billing))),
  ...CREDIT_PACKS.map(creditsProductId),
];

export type Sold = { kind: 'viral' } | { kind: 'trial' } | { kind: 'plan'; plan: PlanId; billing: Billing } | { kind: 'credits'; credits: number };

/**
 * What a store product sells, read off its id rather than a table that could
 * drift from the one the app shows. Anything unknown sells nothing.
 */
export function sold(productId: string): Sold | null {
  if (productId === VIRAL_PRODUCT) return { kind: 'viral' };
  if (productId === TRIAL_PRODUCT) return { kind: 'trial' };
  const credits = /^vexa\.credits\.(\d+)$/.exec(productId);
  if (credits) {
    const days = Number(credits[1]);
    return (CREDIT_PACKS as readonly number[]).includes(days) ? { kind: 'credits', credits: days } : null;
  }
  const plan = /^vexa\.([a-z]+)\.(month|year)$/.exec(productId);
  if (!plan || !(PLAN_IDS as readonly string[]).includes(plan[1])) return null;
  return { kind: 'plan', plan: plan[1] as PlanId, billing: plan[2] as Billing };
}

/* ------------------------------ Apple's receipt ----------------------------- */

export interface AppleTransaction {
  transactionId: string;
  originalTransactionId: string;
  productId: string;
  expiresMs: number | null;
  revoked: boolean;
  sandbox: boolean;
  quantity: number;
}

const b64url = (part: string): Buffer => Buffer.from(part, 'base64url');

/**
 * A StoreKit 2 transaction, verified. Three things have to hold: the chain in
 * the token ends at `rootPem`, each certificate really signed the next, and the
 * token's own signature matches its leaf. Then, and only then, is the payload
 * worth reading.
 *
 * `rootPem` is injectable so a test can prove the chain is what is trusted:
 * pass it a root of your own and a token signed by Apple is refused, which is
 * the same check that refuses a receipt somebody forged.
 */
export function appleTransaction(jws: string, rootPem: string = APPLE_ROOT_CA): AppleTransaction {
  const parts = jws.split('.');
  if (parts.length !== 3) throw new HttpsError('invalid-argument', 'That is not an App Store receipt.');
  const header = JSON.parse(b64url(parts[0]).toString('utf8')) as { alg?: unknown; x5c?: unknown };
  if (header.alg !== 'ES256') throw new HttpsError('invalid-argument', 'Receipt signed the wrong way.');
  const x5c = Array.isArray(header.x5c) ? (header.x5c as string[]) : [];
  if (x5c.length < 2) throw new HttpsError('invalid-argument', 'Receipt carries no certificate chain.');

  const root = new X509Certificate(rootPem);
  const chain = x5c.map((der) => new X509Certificate(Buffer.from(der, 'base64')));
  const now = Date.now();
  for (const cert of chain) {
    if (Date.parse(cert.validFrom) > now || Date.parse(cert.validTo) < now) {
      throw new HttpsError('invalid-argument', 'Receipt signed by an expired certificate.');
    }
  }
  // The chain Apple sends ends with its own root; ours is the one that must
  // have signed the certificate above it, whatever the token claims.
  const upwards = [...chain.slice(0, -1), root];
  for (let i = 0; i < upwards.length - 1; i += 1) {
    const [child, parent] = [upwards[i], upwards[i + 1]];
    if (!child.checkIssued(parent) || !child.verify(parent.publicKey)) {
      throw new HttpsError('invalid-argument', 'Receipt was not signed by Apple.');
    }
  }

  // shortcut: Apple's own libraries also require the receipt-signing extension
  // (OID 1.2.840.113635.100.6.11.1) on the leaf, which would need an ASN.1
  // reader here. Forging past the chain above already needs a certificate Apple
  // itself issued; add the OID check if that ever stops being true.
  const leaf = chain[0];
  const signed = createVerify('sha256').update(`${parts[0]}.${parts[1]}`);
  if (!signed.verify({ key: leaf.publicKey, dsaEncoding: 'ieee-p1363' }, b64url(parts[2]))) {
    throw new HttpsError('invalid-argument', 'That receipt has been altered.');
  }

  const p = JSON.parse(b64url(parts[1]).toString('utf8')) as Record<string, unknown>;
  if (p.bundleId !== APP_ID) throw new HttpsError('invalid-argument', 'That receipt belongs to another app.');
  const transactionId = typeof p.transactionId === 'string' ? p.transactionId : '';
  const productId = typeof p.productId === 'string' ? p.productId : '';
  if (!/^[0-9]{6,30}$/.test(transactionId) || !productId) {
    throw new HttpsError('invalid-argument', 'That receipt names no transaction.');
  }
  return {
    transactionId,
    originalTransactionId: typeof p.originalTransactionId === 'string' ? p.originalTransactionId : transactionId,
    productId,
    expiresMs: typeof p.expiresDate === 'number' ? p.expiresDate : null,
    revoked: typeof p.revocationDate === 'number',
    sandbox: p.environment === 'Sandbox',
    quantity: typeof p.quantity === 'number' && p.quantity > 0 ? p.quantity : 1,
  };
}

/* ------------------------------ Google's answer ----------------------------- */

const playAuth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/androidpublisher'] });

/**
 * Ask Google about a purchase token. The functions' own service account does
 * the asking, so the answer cannot be shaped by the phone; a 404 means the
 * token and the product do not belong together, which is a forgery's usual
 * shape.
 */
async function play(path: string): Promise<Record<string, unknown>> {
  const token = await playAuth.getAccessToken();
  if (!token) throw new HttpsError('failed-precondition', 'Play purchases are not set up yet.');
  const res = await fetch(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${APP_ID}/purchases/${path}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 404 || res.status === 400) throw new HttpsError('invalid-argument', 'Google does not know that purchase.');
  if (res.status === 401 || res.status === 403) {
    // Nobody can be credited until the owner finishes linking Play; say so here
    // rather than telling a paying customer their purchase was invalid.
    logger.error('iap: Play API refused us — is the service account invited in Play Console?', { status: res.status, body });
    throw new HttpsError('failed-precondition', 'We cannot reach Google Play. Nothing was charged twice — try again shortly.');
  }
  if (!res.ok) {
    logger.error('iap: Play API error', { status: res.status, body });
    throw new Error(`play: ${res.status}`);
  }
  return body;
}

export interface PlayPurchase {
  orderId: string;
  productId: string;
  /** Bought and paid for. A pending purchase is neither owed nor refused — it waits. */
  state: 'purchased' | 'pending' | 'gone';
  sandbox: boolean;
  quantity: number;
}

/** One purchase — a month, a year, or a pack of credit days — read from Play. */
export async function playProduct(productId: string, purchaseToken: string): Promise<PlayPurchase> {
  const body = await play(`products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}`);
  const purchaseState = body.purchaseState;
  return {
    orderId: typeof body.orderId === 'string' ? body.orderId : '',
    // The token was looked up under this id, so Google agreeing is what proves it.
    productId,
    state: purchaseState === 0 ? 'purchased' : purchaseState === 2 ? 'pending' : 'gone',
    sandbox: body.purchaseType === 0,
    quantity: typeof body.quantity === 'number' && body.quantity > 0 ? body.quantity : 1,
  };
}

/* ------------------------------- the grant --------------------------------- */

/** What the app's purchase flow expects back; `entitled` is the only one that gives access. */
type Confirmation =
  | { status: 'entitled'; alreadyGranted: boolean }
  | { status: 'ownership_conflict'; alreadyGranted: boolean }
  | { status: 'store_pending' }
  | { status: 'invalid'; reason?: string };

/**
 * The workspace this person owns, or null before they have one.
 *
 * Sign-up records it as `workspaceId` (`touchStudioUser`); only the admin comp
 * path writes `wid`; a row made before either has neither, so the query is the
 * one answer that is always true. Reading the wrong field is not a cosmetic
 * slip: `decideStudioPayment` parks a payment with no workspace as `prepaid`,
 * and nothing spends a prepaid for somebody who already has a workspace — the
 * renewal is taken and the plan never moves.
 */
async function workspaceOf(uid: string): Promise<string | null> {
  const user = (await db.doc(`studioUsers/${uid}`).get()).data() ?? {};
  const named = (user.workspaceId ?? user.wid) as unknown;
  if (typeof named === 'string' && isDocId(named)) return named;
  const owned = await db.collection('workspaces').where('ownerUid', '==', uid).limit(1).get();
  return owned.empty ? null : owned.docs[0].id;
}

/**
 * A verified purchase, recorded and approved. The document id is the store's
 * own: one per Apple transaction, one per Play order, so the store replaying a
 * receipt — which it does on every launch — credits nothing twice, and a
 * renewal next month is its own row in the customer's history.
 */
async function grant(
  args: { uid: string; email: string | null; id: string; store: 'apple' | 'google'; productId: string; sandbox: boolean; what: Exclude<Sold, { kind: 'viral' }> },
): Promise<Confirmation> {
  const { uid, id, store, productId, sandbox, what } = args;
  const payRef = db.doc(`studioPayments/${id}`);
  const existing = (await payRef.get()).data() as { uid?: string } | undefined;
  if (existing) {
    // Same purchase, same person: already paid for, and the app may finish it.
    if (existing.uid === uid) return { status: 'entitled', alreadyGranted: true };
    logger.warn('iap: purchase already belongs to another account', { id, uid, had: existing.uid });
    return { status: 'ownership_conflict', alreadyGranted: true };
  }

  const now = Date.now();
  // Credit days sit on top of whatever plan the workspace has; the row still
  // needs a plan, and `decideStudioPayment` reads `kind` rather than this one.
  // The first day is a day of the whole team.
  const plan: PlanId = what.kind === 'plan' ? what.plan : 'all';
  const billing: Billing = what.kind === 'plan' ? what.billing : 'month';
  const wid = await workspaceOf(uid);
  await db.runTransaction(async (tx) => {
    if ((await tx.get(payRef)).exists) return;
    tx.create(payRef, {
      wid,
      uid,
      business: null,
      email: args.email,
      plan,
      billing,
      // What the store charged is the store's business; ours is what was bought.
      amountUsd: what.kind === 'credits' ? what.credits : what.kind === 'trial' ? TRIAL_USD : priceUsd(plan, billing),
      ...(what.kind === 'credits' ? { kind: 'credits', credits: what.credits } : {}),
      ...(what.kind === 'trial' ? { kind: 'trial' } : {}),
      txnId: id,
      txnKey: null,
      screenshotPath: null,
      analysis: null,
      method: store === 'apple' ? 'app-store' : 'play-store',
      productId,
      sandbox,
      status: 'pending',
      createdAtMs: now,
      decidedAtMs: null,
      decidedBy: null,
      note: null,
    });
  });

  try {
    await decideStudioPayment(id, true, store === 'apple' ? 'app-store' : 'play-store', `Bought in the Vexa app${sandbox ? ' (store test purchase)' : ''}`);
  } catch (e) {
    // The store retries the same receipt; one already decided is done, not failed.
    if (!(e instanceof HttpsError && e.code === 'failed-precondition')) throw e;
    return { status: 'entitled', alreadyGranted: true };
  }
  return { status: 'entitled', alreadyGranted: false };
}

/**
 * The app's purchase, confirmed. Called by the app's own purchase flow with
 * nothing but the store's receipt; the customer is whoever is signed in, and
 * the product is whatever the store says that receipt bought.
 */
export const studioIapConfirm = onCall(async (req) => {
  const ctx = requireAuth(req);
  const parsed = z
    .object({
      store: z.enum(['apple', 'google']),
      purchaseToken: z.string().min(16).max(8192),
      productId: z.string().min(3).max(120),
    })
    .safeParse(req.data ?? {});
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Which purchase?');
  const { store, purchaseToken } = parsed.data;
  const email = typeof ctx.token.email === 'string' ? ctx.token.email : null;

  // The id the client asked for decides only which Google endpoint is read; the
  // product that is sold comes back from the store.
  const asked = parsed.data.productId;
  let productId: string;
  let id: string;
  let sandbox: boolean;
  let quantity = 1;

  if (store === 'apple') {
    const txn = appleTransaction(purchaseToken);
    if (txn.revoked) return { status: 'invalid', reason: 'That purchase was refunded.' } satisfies Confirmation;
    if (txn.expiresMs !== null && txn.expiresMs < Date.now()) {
      return { status: 'invalid', reason: 'That subscription has run out.' } satisfies Confirmation;
    }
    ({ productId, sandbox, quantity } = txn);
    id = `iap_apple_${txn.transactionId}`;
  } else {
    const found = await playProduct(asked, purchaseToken);
    if (found.state === 'pending') return { status: 'store_pending' } satisfies Confirmation;
    if (found.state === 'gone') return { status: 'invalid', reason: 'Google says that purchase was not paid for.' } satisfies Confirmation;
    ({ productId, sandbox, quantity } = found);
    // Every Play purchase has its own order; next month's is a new row rather
    // than a replay of this one.
    id = found.orderId ? `iap_play_${found.orderId}` : `iap_play_${Buffer.from(purchaseToken).toString('base64url').slice(0, 40)}`;
  }

  const what = sold(productId);
  if (!what) {
    logger.error('iap: a store sold a product we do not know', { store, productId, uid: ctx.uid });
    return { status: 'invalid', reason: 'We do not sell that any more.' } satisfies Confirmation;
  }
  if (what.kind === 'viral') {
    const wallet = db.doc(`studioUsers/${ctx.uid}`);
    const receipt = db.doc(`studioPayments/${id}`);
    return db.runTransaction(async tx => {
      const prior = await tx.get(receipt);
      if (prior.exists) return { status: prior.get('uid') === ctx.uid ? 'entitled' : 'ownership_conflict', alreadyGranted: true };
      const amountUsd = VIRAL_PRICE * quantity;
      tx.create(receipt, { uid: ctx.uid, kind: 'viral', status: 'approved', amountUsd, method: store === 'apple' ? 'app-store' : 'play-store',
        createdAtMs: Date.now(), sandbox, productId });
      tx.set(wallet, { [sandbox ? 'viralTestCredits' : 'viralCredits']: FieldValue.increment(amountUsd) }, { merge: true });
      return { status: 'entitled', alreadyGranted: false };
    });
  }
  // Credit packs can be bought several at a time; a plan cannot.
  const bought: Sold = what.kind === 'credits' ? { kind: 'credits', credits: what.credits * quantity } : what;
  return (await grant({ uid: ctx.uid, email, id, store, productId, sandbox, what: bought })) satisfies Confirmation;
});

/**
 * The first day, free, in the app, for as long as the stores do not list
 * `TRIAL_PRODUCT`, and for the copies of the app that do not know it.
 *
 * On the web the day costs a dollar, which proves the customer is real. Here it
 * is given on the account alone: once ever, kept by `trialUsedAtMs`, and never
 * to somebody who already has a workspace.
 *
 * shortcut: an older app, or a phone whose store does not answer, still gets
 * the day free after it is on sale. Refuse it here once those copies are gone.
 */
export const studioAppTrial = onCall(async (req) => {
  const ctx = requireAuth(req);
  const now = Date.now();
  const id = `trial_${ctx.uid}`;
  const given = await db.runTransaction(async (tx) => {
    const userRef = db.doc(`studioUsers/${ctx.uid}`);
    const user = (await tx.get(userRef)).data() ?? {};
    // Paid on the website, or given before, and never opened: there is nothing to give and nothing to refuse. The app
    // opens the workspace next, and it starts on what waits. Refused here, they stayed outside with it (1 Jan 2027).
    if (user.prepaid) return false;
    if (user.trialUsedAtMs) throw new HttpsError('failed-precondition', 'You have already had your free day.');
    // `workspaceId` is what sign-up writes; `wid` only ever comes from the admin comp path.
    if (user.workspaceId ?? user.wid) throw new HttpsError('failed-precondition', 'Your workspace is already running.');
    if ((await tx.get(db.doc(`studioPayments/${id}`))).exists) return true;
    tx.create(db.doc(`studioPayments/${id}`), {
      wid: null,
      uid: ctx.uid,
      business: null,
      email: typeof ctx.token.email === 'string' ? ctx.token.email : null,
      // The free day is the whole team: there is nothing held back on a day
      // nobody paid for.
      plan: 'all' as PlanId,
      billing: 'month' as Billing,
      amountUsd: 0,
      kind: 'trial',
      txnId: id,
      txnKey: null,
      screenshotPath: null,
      analysis: null,
      method: 'app',
      status: 'pending',
      createdAtMs: now,
      decidedAtMs: null,
      decidedBy: null,
      note: null,
    });
    tx.set(userRef, { trialUsedAtMs: now }, { merge: true });
    return true;
  });

  if (given) await decideStudioPayment(id, true, 'app', 'One day free in the app — nothing charged');
  return { ok: true, hours: 24 };
});
