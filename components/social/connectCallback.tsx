'use client';

/**
 * Where a network lands after a customer allows Vexa.
 *
 * Lifted out of `/connect/instagram-login` unchanged when Threads needed the
 * same page: every network's callback does the same three things in the same
 * order, and the only differences are the word in the heading and where to walk
 * back to. Each network still gets its own ROUTE — Meta whitelists redirect
 * URIs per flow, the flows spend their codes at different callables, and when a
 * popup is blocked and the tab is replaced the landing path is the only thing
 * left that says which flow this was.
 *
 * Letting these pages be public is safe: an authorization code cannot be spent
 * without the app secret, which only Cloud Functions has, and the code is
 * single-use, lives an hour, and is bound to a `state` the backend minted.
 */

import { Suspense, useEffect, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';

import { colors } from '@/lib/config';
import { META_HANDOFF_KEY, META_RETURN_KEY, type MetaHandoff } from '@/lib/api';

export function ConnectCallback({ network }: { network: string }) {
  return (
    <Suspense fallback={<Shell network={network} message="Finishing up…" />}>
      <Handoff network={network} />
    </Suspense>
  );
}

function Handoff({ network }: { network: string }) {
  const params = useSearchParams();

  const result = useMemo(
    () => ({
      code: params.get('code'),
      state: params.get('state'),
      // On a decline Meta sends error_description ("The user denied your
      // request."), which is the sentence worth showing rather than the
      // machine-readable `error` beside it.
      error: params.get('error_description') ?? params.get('error'),
    }),
    [params],
  );

  const message = result.error
    ? result.error
    : !result.code
      ? `${network} sent us back without an authorization code.`
      : `Signed in with ${network}. Finishing the connection…`;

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
      // A popup whose opener the network cut off: the console tab took the
      // result through storage, so this window only has to get out of the way.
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

  return <Shell network={network} message={message} />;
}

function Shell({ network, message }: { network: string; message: string }) {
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
        <h1 style={{ fontSize: 18, fontWeight: 800, margin: '0 0 6px' }}>{network}</h1>
        <p style={{ fontSize: 14, color: colors.muted, margin: 0, lineHeight: 1.5 }}>{message}</p>
        <style>{'@keyframes velocity-spin { to { transform: rotate(360deg) } }'}</style>
      </div>
    </main>
  );
}
