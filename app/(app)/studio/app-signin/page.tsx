'use client';

/**
 * The browser half of signing into the Vexa phone app.
 *
 * The app has no password to offer any more — Vexa's front door is Google only
 * since 2026-12-07 — and giving it Google's native sign-in would mean adding
 * OAuth client ids to the Cloud project whose consent screen Google has just
 * verified, which their approval mail says needs a fresh verification. So the
 * app opens this page instead, the person signs in here with the Google button
 * that is already verified and already working, and the device is sent back to
 * the app.
 *
 * What travels in the link back is only `s`, the id the app already knows.
 * The key that redeems it was handed to the app over HTTPS before this page
 * opened and never comes near the browser, so another app answering `vexa://`
 * learns nothing it can use. `backend/functions/src/studio/appSignin.ts` has
 * the whole argument.
 */

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';

import { auth } from '@/lib/firebase';
import { useAuth } from '@/lib/auth';
import { studioApi } from '@/lib/api';
import { VelocityIcon } from '@/components/BrandMark';
import s from '../auth.module.css';

/** Where the device goes once this browser has done its part. */
const backToApp = (id: string) => `vexa://auth?s=${encodeURIComponent(id)}`;

function AppSignin() {
  const params = useSearchParams();
  const id = params.get('s') ?? '';
  const { user, initializing } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const started = useRef(false);

  /**
   * Signed in — which is the common case, because most people opening this are
   * already signed into Vexa in their phone's browser. The ref is what keeps it
   * to one attach: the effect runs again on every render this causes.
   */
  useEffect(() => {
    if (initializing || !user || !id || started.current) return;
    started.current = true;
    void (async () => {
      try {
        await studioApi.appSigninAttach({ id });
        setDone(true);
        window.location.href = backToApp(id);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'That did not work. Start again in the Vexa app.');
      }
    })();
  }, [initializing, user, id]);

  const sign = () =>
    signInWithPopup(auth, new GoogleAuthProvider()).catch((e: unknown) => {
      setError(e instanceof Error ? e.message : 'Google did not finish. Try again.');
    });

  return (
    <main className={s.page}>
      <section className={s.side}>
        <div className={s.card} style={{ maxWidth: 420, margin: '0 auto' }}>
          <div className={s.brand} style={{ marginBottom: 18 }}>
            <VelocityIcon size={32} />
            Vexa
          </div>

          {!id ? (
            <p className={s.sub}>This page opens from the Vexa app. Start the sign-in there.</p>
          ) : done ? (
            <>
              {/* Vexa's Chrome extension waits for exactly these words (apps/vexa/extension/api.js). */}
              <h1 className={s.title}>Done — back to the app</h1>
              <p className={s.sub}>
                If it did not open by itself, <a href={backToApp(id)}>tap here</a>.
              </p>
            </>
          ) : initializing || user ? (
            <p className={s.sub} role="status">
              Signing you into the app…
            </p>
          ) : (
            <>
              <h1 className={s.title}>Sign in to the Vexa app</h1>
              <p className={s.sub}>Use the same Google account as your workspace.</p>
              <button type="button" className={s.google} onClick={sign} style={{ marginTop: 18 }}>
                Continue with Google
              </button>
            </>
          )}

          {error ? (
            <p className={s.error} role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </section>
    </main>
  );
}

export default function AppSigninPage() {
  return (
    <Suspense fallback={null}>
      <AppSignin />
    </Suspense>
  );
}
