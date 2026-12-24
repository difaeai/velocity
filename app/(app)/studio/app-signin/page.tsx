'use client';

/**
 * The browser half of signing into the Vexa phone app, and into Vexa in Chrome.
 *
 * Vexa's front door is Google only since 2026-12-07, and giving the app Google's
 * native sign-in would mean adding OAuth client ids to the Cloud project whose
 * consent screen Google has just verified, which their approval mail says needs
 * a fresh verification. So the app opens this page instead, the person signs in
 * here with the Google button that is already verified and already working, and
 * the device is sent back to the app.
 *
 * An account made in the app, or opened for a store reviewer, has an email and a
 * password and no Google. The app has its own form for those; Chrome has only
 * this page, so the form is here too.
 *
 * Nothing leaves this page until somebody presses a button on it.
 *
 * What travels in the link back is only `s`, the id the app already knows.
 * The key that redeems it was handed to the app over HTTPS before this page
 * opened and never comes near the browser, so another app answering `vexa://`
 * learns nothing it can use. `backend/functions/src/studio/appSignin.ts` has
 * the whole argument.
 */

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { GoogleAuthProvider, signInWithEmailAndPassword, signInWithPopup } from 'firebase/auth';
import { FirebaseError } from 'firebase/app';

import { auth } from '@/lib/firebase';
import { useAuth } from '@/lib/auth';
import { studioApi } from '@/lib/api';
import { VelocityIcon } from '@/components/BrandMark';
import { authMessage } from '../StudioAuth';
import s from '../auth.module.css';

/** Where the device goes once this browser has done its part. */
const backToApp = (id: string) => `vexa://auth?s=${encodeURIComponent(id)}`;

/** Asks which account, for somebody who wants another one than Google would pick by itself. */
const google = () => signInWithPopup(auth, new GoogleAuthProvider().setCustomParameters({ prompt: 'select_account' }));

function AppSignin() {
  const params = useSearchParams();
  const id = params.get('s') ?? '';
  const { user, initializing } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<'ask' | 'busy' | 'done'>('ask');

  /** Signs the app or the extension in. Called by a press only, never by the page on its own. */
  async function handOver(signIn?: () => Promise<unknown>) {
    setStage('busy');
    setError(null);
    try {
      await signIn?.();
      await studioApi.appSigninAttach({ id });
      setStage('done');
      window.location.assign(backToApp(id));
    } catch (e) {
      const code = e instanceof FirebaseError ? e.code : '';
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        setError(code ? authMessage(code) : e instanceof Error ? e.message : 'That did not work. Start again in Vexa.');
      }
      setStage('ask');
    }
  }

  return (
    <main className={`${s.page} ${s.single}`}>
      <section className={s.side}>
        <div className={s.card} style={{ maxWidth: 420, margin: '0 auto' }}>
          <div className={s.brand} style={{ marginBottom: 18 }}>
            <VelocityIcon size={32} />
            Vexa
          </div>

          {!id ? (
            <p className={s.sub}>This page opens from the Vexa app, or from Vexa in Chrome. Start the sign-in there.</p>
          ) : stage === 'done' ? (
            <>
              {/* Vexa's Chrome extension waits for exactly these words (apps/vexa/extension/api.js). */}
              <h1 className={s.title}>Done — back to the app</h1>
              <p className={s.sub}>
                If it did not open by itself, <a href={backToApp(id)}>tap here</a>.
              </p>
            </>
          ) : initializing || stage === 'busy' ? (
            <p className={s.sub} role="status">
              {stage === 'busy' ? 'Signing you in…' : 'One moment…'}
            </p>
          ) : (
            <>
              <h1 className={s.title}>Sign in to Vexa</h1>
              <p className={s.sub}>
                For the Vexa app, or Vexa in Chrome. Go on only if you opened this page from there yourself, just now.
                If somebody sent you the link, close it.
              </p>
              {user ? (
                <>
                  <button
                    type="button"
                    className={s.primary}
                    style={{ padding: '8px 14px', overflowWrap: 'anywhere' }}
                    onClick={() => handOver()}
                  >
                    Continue as {user.email ?? 'this account'}
                  </button>
                  <p className={s.orLine}>or another account</p>
                </>
              ) : null}
              <button type="button" className={s.google} onClick={() => handOver(google)}>
                Continue with Google
              </button>
              <p className={s.orLine}>or with email</p>
              <form
                style={{ display: 'grid', gap: 14 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  void handOver(() => signInWithEmailAndPassword(auth, email.trim(), password));
                }}
              >
                <label className={s.field}>
                  Email
                  <input
                    className={s.input}
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                <label className={s.field}>
                  Password
                  <input
                    className={s.input}
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </label>
                <button type="submit" className={s.primary}>
                  Sign in
                </button>
              </form>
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
