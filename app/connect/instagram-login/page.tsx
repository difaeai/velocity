'use client';

/**
 * Where Instagram lands after a customer allows Vexa — the Instagram-only
 * connect, with no Facebook account involved anywhere.
 *
 * A route of its own rather than a second use of `/connect/instagram`, for two
 * reasons that both bite in practice:
 *
 * - The two flows spend their codes at different callables. When the popup is
 *   blocked and Instagram replaces the whole tab, the landing path is the only
 *   thing left that says which flow this was.
 * - Meta whitelists them separately. Facebook Login has its own redirect field
 *   and Instagram's Business login settings has another, so a shared string
 *   would have to be pasted in both and would still be ambiguous here.
 *
 * Everything else is `/connect/instagram`'s behaviour exactly: hand the code
 * back to the window that opened this one, and get out of the way. Letting the
 * page be public is safe for the same reason — an authorization code cannot be
 * spent without the app secret, which only Cloud Functions has, and the code is
 * single-use, lives an hour, and is bound to a `state` the backend minted.
 */

import { Suspense, useEffect, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';

import { colors } from '@/lib/config';
import { META_HANDOFF_KEY, META_RETURN_KEY, type MetaHandoff } from '@/lib/api';

export default function InstagramLoginCallback() {
  return (
    <Suspense fallback={<Shell message="Finishing up…" />}>
      <Handoff />
    </Suspense>
  );
}

function Handoff() {
  const params = useSearchParams();

  const result = useMemo(
    () => ({
      code: params.get('code'),
      state: params.get('state'),
      // On a decline Instagram sends error_description ("The user denied your
      // request."), which is the sentence worth showing rather than the
      // machine-readable `error` beside it.
      error: params.get('error_description') ?? params.get('error'),
    }),
    [params],
  );

  const message = result.error
    ? result.error
    : !result.code
      ? 'Instagram sent us back without an authorization code.'
      : 'Signed in with Instagram. Finishing the connection…';

  useEffect(() => {
    const handoff: MetaHandoff = { kind: 'velocity:meta-connect', ...result, atMs: Date.now() };

    if (window.opener) {
      window.opener.postMessage(handoff, window.location.origin);
      // A beat, so a human sees that something happened rather than a flash.
      const t = setTimeout(() => window.close(), 600);
      return () => clearTimeout(t);
    }

    let back = '/dashboard/social/accounts';
    try {
      const from = window.localStorage.getItem(META_RETURN_KEY);
      if (from && /^\/(dashboard\/social|studio)(\/[\w-]+)*$/.test(from)) back = from;
      window.localStorage.setItem(META_HANDOFF_KEY, JSON.stringify(handoff));
    } catch {
      // Private window, blocked storage. The redirect below still happens and
      // the page simply shows its normal "press Connect" state.
    }
    const t = setTimeout(() => {
      // A popup whose opener Instagram cut off: the console tab took the result
      // through storage, so this window only has to get out of the way.
      let taken = false;
      try {
        taken = window.localStorage.getItem(META_HANDOFF_KEY) === null;
      } catch {
        // unreadable storage: walk back below
      }
      if (taken) window.close();
      window.location.replace(back);
    }, 900);
    return () => clearTimeout(t);
  }, [result]);

  return <Shell message={message} />;
}

function Shell({ message }: { message: string }) {
  return (
    <main
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        background: colors.bg,
        color: colors.text,
        padding: 24,
        textAlign: 'center',
      }}
    >
      <div style={{ maxWidth: 420 }}>
        <div
          aria-hidden
          style={{
            width: 46,
            height: 46,
            margin: '0 auto 18px',
            borderRadius: '50%',
            border: `3px solid ${colors.border}`,
            borderTopColor: colors.primary,
            animation: 'velocity-spin 900ms linear infinite',
          }}
        />
        <h1 style={{ fontSize: 18, fontWeight: 800, margin: '0 0 6px' }}>Instagram</h1>
        <p style={{ fontSize: 14, color: colors.muted, margin: 0, lineHeight: 1.5 }}>{message}</p>
        <style>{'@keyframes velocity-spin { to { transform: rotate(360deg) } }'}</style>
      </div>
    </main>
  );
}
