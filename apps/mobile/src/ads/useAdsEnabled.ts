/**
 * "Should this user see ads?" — the single entitlement gate every placement asks.
 *
 * Paying users are ad-free: an active Travel Partner subscription
 * (`travelMateSubscriptions`) clears ads across the WHOLE app, not just the
 * section it was bought in. Someone paying for Travel Partner Pro who still
 * gets banners in the booking sheet reads it as the payment not working, and
 * that becomes a refund request.
 *
 * The Pro partner tier used to buy it too (`partners/{uid}.tier === 'pro'`).
 * Earn with Velocity was removed from the app on 2026-12-03 and its documents
 * are no longer client-readable, so that listener could only ever have failed
 * closed — it is gone rather than left in to log a permission error on every
 * launch. Nobody can buy that tier any more; anyone still inside a paid Pro
 * window sees ads again, which is the one thing this removal costs.
 *
 * The listener is a module-level singleton keyed by uid rather than per-hook,
 * because up to three banners can be mounted at once and each additional
 * onSnapshot is a real cost on a low-end handset on mobile data.
 */
import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where, type Timestamp } from 'firebase/firestore';

import { db } from '../firebase';
import { useAuth } from '../auth/AuthContext';

/** Undefined while unknown — callers must treat that as "no ads yet". */
type Entitlement = boolean | undefined;

interface Store {
  paid: Entitlement;
  listeners: Set<() => void>;
  stop: () => void;
}

let current: { uid: string; store: Store } | null = null;

/** A Firestore timestamp that is absent or in the past does not grant anything. */
function stillValid(ts: Timestamp | null | undefined): boolean {
  if (!ts) return false;
  return ts.toMillis() > Date.now();
}

function open(uid: string): Store {
  let hasSub = false;

  const store: Store = {
    paid: undefined,
    listeners: new Set(),
    stop: () => {},
  };

  const publish = () => {
    if (store.paid === hasSub) return;
    store.paid = hasSub;
    store.listeners.forEach((l) => l());
  };

  const unsubSubs = onSnapshot(
    query(
      collection(db, 'travelMateSubscriptions'),
      where('uid', '==', uid),
      where('status', '==', 'active'),
    ),
    (snap) => {
      hasSub = snap.docs.some((d) => stillValid(d.data()?.endAt as Timestamp | undefined));
      publish();
    },
    () => {
      // A permission error or offline read must not grant free access, but it
      // also must not hang the gate — report "not paid" and let ads show.
      hasSub = false;
      publish();
    },
  );

  store.stop = unsubSubs;
  return store;
}

/**
 * True when ads should be shown to the current user.
 *
 * Signed-out users see ads (they cannot have bought anything). Signed-in users
 * see ads only once both entitlement sources have confirmed they hold neither.
 */
export function useAdsEnabled(): boolean {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const [, force] = useState(0);

  useEffect(() => {
    if (!uid) return;

    if (current?.uid !== uid) {
      current?.store.stop();
      current = { uid, store: open(uid) };
    }
    const store = current.store;
    const rerender = () => force((n) => n + 1);
    store.listeners.add(rerender);

    return () => {
      store.listeners.delete(rerender);
      // Last placement unmounted — drop the listeners rather than holding two
      // snapshots open for the rest of the session.
      if (store.listeners.size === 0 && current?.store === store) {
        store.stop();
        current = null;
      }
    };
  }, [uid]);

  if (!uid) return true;
  const paid = current?.uid === uid ? current.store.paid : undefined;
  const enabled = paid === false;

  // Ads failing closed is right for policy but invisible to debug: "no banner
  // anywhere" looks identical whether the user is a paying Pro partner, the
  // entitlement is still loading, or something is actually broken. Say which,
  // once per state change, in development only.
  if (__DEV__) logGate(uid, paid);

  return enabled;
}

let lastLogged: string | null = null;

function logGate(uid: string, paid: Entitlement) {
  const state = `${uid}:${String(paid)}`;
  if (state === lastLogged) return;
  lastLogged = state;
  if (paid === undefined) {
    console.log('[ads] hidden — entitlement still loading for', uid);
  } else if (paid) {
    console.log(
      `[ads] hidden — ${uid} is a PAYING user (Pro partner or active Travel Partner ` +
        'subscription). This is intended: sign in with a non-paying account to see ads.',
    );
  } else {
    console.log('[ads] enabled —', uid, 'holds no paid entitlement');
  }
}
