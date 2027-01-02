/**
 * Buying inside the app, through the app stores.
 *
 * Apple and Google both require their own billing for anything used inside an
 * app, so Vexa sells its plans as store products: the purchase sheet is the
 * phone's own, the money is the store's to take, and the receipt is what comes
 * back. Each one is a single purchase of a month, a year or a pack of credit
 * days — nothing in Studio renews by itself, so nothing here is an
 * auto-renewing subscription, and every product is consumed once it is granted
 * so the next month can be bought the same way. `studioIapConfirm` on our backend verifies that receipt with Apple's
 * root certificate or Google's own API and turns the plan on — this app's word
 * for it buys nothing, which is why there is no "it worked" path here.
 *
 * `expo-iap` does the store talking, and its purchase flow does the part that
 * is easy to get wrong: it holds every purchase unfinished until our backend
 * has granted it, and it finds purchases left behind by a crash, a lost
 * connection or a renewal and runs them through again. A purchase finished
 * before the plan is granted is money taken for nothing, so nothing here
 * finishes one itself.
 *
 * The module is native, so there is nothing behind it in Expo Go: `iap()`
 * answers null there and the screens say so rather than crashing.
 *
 * The product ids live in `src/plans.ts` beside the prices, and are a mirror of
 * `backend/functions/src/studio/iap.ts`. Change one, change both.
 */
import type { Purchase, PurchaseFlow, PurchaseFlowStatus } from 'expo-iap';
import { Platform } from 'react-native';

import { call, type Account } from './api';

type Sdk = typeof import('expo-iap');

let sdk: Sdk | null | undefined;
let connected = false;

/** The store module, or null where there is no store behind it (Expo Go, the web). */
function iap(): Sdk | null {
  if (sdk === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      sdk = require('expo-iap') as Sdk;
    } catch {
      sdk = null;
    }
  }
  return sdk;
}

/** Whether this build can take a payment at all. */
export const canBuyInApp = (): boolean => iap() !== null;

/** What the store calls itself, for a button nobody should have to guess at. */
export const storeName = (): string => (Platform.OS === 'ios' ? 'the App Store' : 'Google Play');

async function ready(store: Sdk): Promise<void> {
  if (connected) return;
  await store.initConnection();
  connected = true;
}

/* --------------------------------- prices ---------------------------------- */

const prices: Record<string, string> = {};

/**
 * What the store charges, in the customer's own currency, for the ids asked
 * for. The store's figure is the one that must be shown: it is the one the
 * customer will be billed, and ours is only a fallback for a phone that cannot
 * reach the store.
 */
export async function storePrices(ids: string[]): Promise<Record<string, string>> {
  const store = iap();
  if (!store) return {};
  const wanted = ids.filter((id) => !prices[id]);
  if (wanted.length) {
    try {
      await ready(store);
      const found = (await store.fetchProducts({ skus: wanted, type: 'in-app' })) ?? [];
      for (const p of found) if (p && p.id && p.displayPrice) prices[p.id] = p.displayPrice;
    } catch {
      // No store, no connection, or products not published yet: our own prices stand.
    }
  }
  return { ...prices };
}

/* -------------------------------- buying ----------------------------------- */

export type Bought =
  | { ok: true; already: boolean }
  /** `reason` empty means the customer closed the sheet: say nothing. */
  | { ok: false; reason: string; pending?: true };

let flows: { uid: string; flow: PurchaseFlow<Purchase> } | null = null;

/**
 * One flow per signed-in account, as the library asks: the account is captured
 * in the call to our backend, so a different customer must get a new one.
 */
function flowFor(store: Sdk, account: Account): PurchaseFlow<Purchase> {
  if (flows && flows.uid !== account.uid) {
    flows.flow.dispose();
    flows = null;
  }
  if (!flows) {
    flows = {
      uid: account.uid,
      flow: store.createPurchaseFlow({
        // The backend is handed the receipt and nothing else; who is buying
        // comes from the signed-in session, and what was bought from the store.
        confirmWithBackend: async (purchase) => call('studioIapConfirm', store.toPurchaseConfirmationRequest(purchase), account),
        // Every product is: a month used up is a month that can be bought again,
        // and on Android a purchase left unconsumed can never be rebought.
        isConsumable: () => true,
      }),
    };
  }
  return flows.flow;
}

/** The signed-in customer changed, so the flow that spoke for the last one must go. */
export function forgetStoreAccount(): void {
  flows?.flow.dispose();
  flows = null;
  synced.clear();
}

/** The store's own words for a failure; empty when the customer simply closed the sheet. */
function failedBecause(store: Sdk, e: unknown): string {
  if (store.isUserCancelledError(e)) return '';
  const like = e instanceof Error ? { message: e.message } : typeof e === 'string' ? e : ((e ?? {}) as { code?: string; message?: string });
  return store.getUserFriendlyErrorMessage(like) || 'That did not go through. Try again in a moment.';
}

/** What the flow decided, in words a customer can act on. */
function verdict(store: Sdk, status: PurchaseFlowStatus): Bought {
  const { key } = store.describePurchaseFlowStatus(status);
  switch (key) {
    case 'access_granted':
      return { ok: true, already: false };
    case 'payment_pending':
      return { ok: false, pending: true, reason: `${storeName()} is still taking the payment. Your plan starts the moment it goes through.` };
    case 'verification_delayed':
    case 'access_pending':
      return { ok: false, pending: true, reason: 'The store is still confirming that payment. Nothing more to do — this will start shortly.' };
    case 'change_pending':
      return { ok: true, already: true };
    case 'owned_by_another_account':
      return { ok: false, reason: 'That purchase belongs to another Vexa account. Sign in with that one, or buy on this one.' };
    case 'test_purchase_not_accepted':
      return { ok: false, reason: 'That was a store test purchase, which cannot start a real plan.' };
    case 'purchase_not_valid':
      return { ok: false, reason: `${storeName()} could not confirm that purchase. Nothing has been charged.` };
    default:
      return { ok: false, reason: 'That did not go through. Try again in a moment.' };
  }
}

/**
 * Buy one product. Resolves when the store has taken the money *and* our
 * backend has granted it, because that is the only point at which the customer
 * has what they paid for.
 */
export async function buy(productId: string, account: Account): Promise<Bought> {
  const store = iap();
  if (!store) {
    return { ok: false, reason: 'This copy of Vexa cannot take payments. Install it from the App Store or Google Play, or pay on the web.' };
  }
  try {
    await ready(store);
  } catch {
    return { ok: false, reason: `Could not reach ${storeName()}. Check your connection and try again.` };
  }

  const flow = flowFor(store, account);
  return new Promise<Bought>((resolve) => {
    const stop: (() => void)[] = [];
    let settled = false;
    const finish = (answer: Bought) => {
      if (settled) return;
      settled = true;
      for (const off of stop) off();
      resolve(answer);
    };
    const outcomes = flow.subscribe(({ purchase, status }) => {
      if (purchase.productId !== productId) return;
      finish(verdict(store, status));
    });
    const errors = store.purchaseErrorListener((error) => {
      // A closed sheet is not a failure, and must not leave a red line behind.
      finish({ ok: false, reason: failedBecause(store, error) });
    });
    stop.push(outcomes, () => errors.remove());

    store
      .requestPurchase({ type: 'in-app', request: { apple: { sku: productId }, google: { skus: [productId] } } })
      .catch((e: unknown) => {
        finish({ ok: false, reason: failedBecause(store, e) });
      });
  });
}

const synced = new Set<string>();

/**
 * Once per account per run, from `hydrate`: a purchase the store took money for
 * but nobody granted — a crash, a dead connection, an app closed on the
 * store's own sheet — is handed to the backend the next time the customer is
 * here. Without this the money is taken and the plan never arrives. True the
 * first time, so that what it granted can be opened.
 */
export async function syncOwnedOnce(account: Account): Promise<boolean> {
  if (synced.has(account.uid)) return false;
  synced.add(account.uid);
  await syncOwned(account, false);
  return true;
}

/**
 * Purchases the store is still holding, put past the backend again: one a crash
 * or a dead connection left unfinished, or one the store took the money for
 * while the app was away. Safe to call at launch — a purchase already granted
 * is recognised, not sold twice.
 */
export async function syncOwned(account: Account, includeFinished = true): Promise<void> {
  const store = iap();
  if (!store) return;
  try {
    await ready(store);
    await flowFor(store, account).recoverPurchases({ includeFinished });
  } catch {
    // Nothing owed to the customer here: the store is simply not answering.
  }
}
