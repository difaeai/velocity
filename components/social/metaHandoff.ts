'use client';

/**
 * Getting an authorization code back from Meta, whichever way it comes.
 *
 * Lifted out of `instagramConnect.tsx` unchanged when a second Meta flow
 * appeared beside it (`instagramOnlyConnect.tsx`, the Instagram-only login).
 * The two flows differ in which callables they call and what they ask the
 * customer to choose; they do not differ at all in how the code travels home,
 * and that part is the fiddly part:
 *
 * - A surviving popup posts the result to its opener.
 * - A popup whose opener Meta severed leaves it in `localStorage`, and the tab
 *   that started the connect takes it from there.
 * - A popup that was never allowed to open means Meta replaced this whole tab,
 *   so the result is in `localStorage` and we are mounting fresh after the
 *   redirect.
 *
 * A blocked popup is the single most common way an OAuth flow fails for a real
 * person, which is why all three exist rather than only the first.
 */

import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';

import { META_HANDOFF_KEY, META_RETURN_KEY, type MetaHandoff } from '@/lib/api';

/**
 * `pending` holds the `state` string of the handshake in flight, so a result
 * belonging to someone else's connect is ignored. The returned `launch` opens
 * the dialog — as a popup, or as this tab when the popup is blocked.
 */
export function useMetaHandoff(
  pending: MutableRefObject<string | null>,
  exchange: (handoff: MetaHandoff) => void,
): (url: string) => void {
  const popup = useRef<Window | null>(null);

  // The popup's way home.
  useEffect(() => {
    function onMessage(ev: MessageEvent) {
      if (ev.origin !== window.location.origin) return;
      const data = ev.data as MetaHandoff | undefined;
      if (data?.kind !== 'velocity:meta-connect') return;
      exchange(data);
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [exchange]);

  // A popup whose opener Meta severed hands back through storage: only the tab
  // that started this connect takes it, and the popup then closes itself.
  useEffect(() => {
    function onStorage(ev: StorageEvent) {
      if (ev.key !== META_HANDOFF_KEY || !ev.newValue || !pending.current) return;
      let handoff: MetaHandoff;
      try {
        handoff = JSON.parse(ev.newValue) as MetaHandoff;
        window.localStorage.removeItem(META_HANDOFF_KEY);
      } catch {
        return;
      }
      exchange(handoff);
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [exchange, pending]);

  // The blocked-popup way home: Meta replaced the tab, the callback page left
  // the result behind, and we are now mounting fresh after the redirect.
  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(META_HANDOFF_KEY);
      if (raw) window.localStorage.removeItem(META_HANDOFF_KEY);
    } catch {
      return;
    }
    if (!raw) return;
    let handoff: MetaHandoff;
    try {
      handoff = JSON.parse(raw) as MetaHandoff;
    } catch {
      return; // malformed — nothing to do
    }
    // Minutes old at most. An hour-old code is spent or expired and only
    // produces a confusing error.
    if (Date.now() - handoff.atMs > 10 * 60_000) return;

    // Deferred by a tick for the same reason the postMessage path is deferred:
    // this runs during mount, and the first paint should be the card as it
    // normally looks rather than a state change racing hydration.
    queueMicrotask(() => exchange(handoff));
  }, [exchange]);

  return useCallback((url: string) => {
    // Where the callback walks back to when it cannot talk to this tab — this
    // page, not always Accounts.
    try {
      window.localStorage.setItem(META_RETURN_KEY, window.location.pathname);
    } catch {
      // blocked storage: the callback falls back to the accounts page
    }
    popup.current = window.open(url, 'velocity-meta-connect', 'width=600,height=760,menubar=no,toolbar=no');
    // Blocked. Go the whole-tab route rather than telling someone to find their
    // popup blocker.
    if (!popup.current) window.location.assign(url);
  }, []);
}
