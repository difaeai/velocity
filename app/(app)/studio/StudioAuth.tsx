'use client';

/**
 * Velocity Studio's front door: log in, or create an account.
 *
 * One page in two modes — /studio/login and /studio/signup — so a returning
 * customer and a new one land in the same place and switch with a link.
 *
 * Google only. Email and password were here too, and were removed on
 * 2026-12-07: the 6-digit code they needed could never be sent, because that
 * wants a mailbox nobody had connected, so every address that tried was left
 * standing at a screen waiting for a code. Google proves the address itself, so
 * there is nothing to send and nothing to wait for. Facebook goes beside it when
 * Meta approves the app.
 *
 * Whoever is signed in is sent on: a customer with a workspace to their team, an
 * admin to the console, anyone else to the first-run steps at /studio/start. The
 * plan and billing picked on the pricing page ride along in the query, and so does
 * `day=1` from a "Try a day" button.
 */

import { Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { FirebaseError } from 'firebase/app';

import { auth } from '@/lib/firebase';
import { takeSessionEnded, useAuth } from '@/lib/auth';
import { PRIVACY_URL, TERMS_URL } from '@/lib/site';
import {
  STUDIO_PLAN_IDS,
  STUDIO_PLANS,
  STUDIO_TRIAL_HOURS,
  STUDIO_TRIAL_USD,
  studioUsd,
  type StudioPlanId,
} from '@/lib/studio';
import { VelocityIcon } from '@/components/BrandMark';
import { useReducedMotion } from '@/components/site/useReducedMotion';
import s from './auth.module.css';

export type AuthMode = 'login' | 'signup';

export function StudioAuth({ mode }: { mode: AuthMode }) {
  return (
    <Suspense fallback={null}>
      <AuthForm mode={mode} />
    </Suspense>
  );
}

/** The pricing page's plan and billing, and whether they came for one day, as a query string for the next page. */
export function carried(params: { get: (k: string) => string | null }): string {
  const q = new URLSearchParams();
  const plan = params.get('plan');
  if (plan && STUDIO_PLAN_IDS.includes(plan as StudioPlanId)) q.set('plan', plan);
  if (params.get('billing') === 'year') q.set('billing', 'year');
  if (params.get('day') === '1') q.set('day', '1');
  const out = q.toString();
  return out ? `?${out}` : '';
}

/** Where a signed-in account belongs. */
export function homeFor(a: { isAdmin: boolean; workspaceId: string | null }, keep: string): string {
  return a.workspaceId ? '/dashboard/social' : a.isAdmin ? '/dashboard' : `/studio/start${keep}`;
}

function AuthForm({ mode }: { mode: AuthMode }) {
  const { user, isAdmin, workspaceId, initializing } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const keep = carried(params);
  const next = params.get('next') ?? '';
  const deskDestination = /^\/dashboard\/social(?:\/[a-z-]+)?(?:\?chat=[A-Za-z0-9_-]{8,80})?$/.test(next) ? next : null;
  const plan = params.get('plan') as StudioPlanId | null;
  /** "Buy now" on a plan; every other way here leads to the $1 day or offers it. */
  const buying = Boolean(plan && STUDIO_PLANS[plan]) && params.get('day') !== '1';
  const signup = mode === 'signup';

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(() =>
    typeof window !== 'undefined' && takeSessionEnded()
      ? 'Your session ended, so you were signed out. Log in again — anything you were typing is saved in this browser.'
      : null,
  );

  useEffect(() => {
    if (!initializing && user) router.replace(((isAdmin || workspaceId) && deskDestination) || homeFor({ isAdmin, workspaceId }, keep));
  }, [initializing, user, isAdmin, workspaceId, keep, deskDestination, router]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      const code = e instanceof FirebaseError ? e.code : '';
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') setError(authMessage(code, mode));
      setBusy(false);
    }
  }

  const signedIn = !initializing && Boolean(user);

  return (
    <main className={s.page}>
      <section className={s.side}>
        <header className={s.top}>
          <Link href="/" className={s.brand}>
            <VelocityIcon size={32} />
            Vexa
          </Link>
          <Link href={signup ? `/studio/login${keep}` : `/studio/signup${keep}`} className={s.topLink}>
            {signup ? 'Log in' : 'Sign up'}
          </Link>
        </header>

        <div className={s.center}>
          <div className={s.inner}>
            {signup && plan && STUDIO_PLANS[plan] ? (
              <span className={s.planPill}>
                <span className={s.planDot}>✓</span>
                <span>
                  {buying ? 'Your plan' : `${STUDIO_TRIAL_HOURS} hours for ${studioUsd(STUDIO_TRIAL_USD)}`}:{' '}
                  <b>{STUDIO_PLANS[plan].name}</b>
                </span>
              </span>
            ) : null}

            <div className={s.head}>
              <h1 className={s.title}>{signup ? 'Hire Vexa in two minutes' : 'Welcome back'}</h1>
              <p className={s.sub}>
                {!signup
                  ? 'Log in to see what your team did while you were away.'
                  : buying
                    ? 'Create your account, then pay by card or bank transfer.'
                    : `Create your account. The first ${STUDIO_TRIAL_HOURS} hours cost ${studioUsd(STUDIO_TRIAL_USD)}, by card or bank transfer.`}
              </p>
            </div>

            <div className={s.card}>
              {signedIn ? (
                <p className={s.sub} style={{ textAlign: 'center' }} role="status">
                  Signing you in…
                </p>
              ) : (
                <>
                  <button
                    type="button"
                    className={s.google}
                    disabled={busy}
                    onClick={() => run(() => signInWithPopup(auth, new GoogleAuthProvider()))}
                  >
                    <GoogleMark /> Continue with Google
                  </button>
                  {error ? (
                    <p className={s.error} role="alert">
                      {error}
                    </p>
                  ) : null}
                  {notice ? (
                    <p className={s.notice} role="status">
                      {notice}
                    </p>
                  ) : null}
                </>
              )}
            </div>

            <p className={s.switch}>
              {signup ? 'Already have an account? ' : 'New to Vexa? '}
              <Link href={signup ? `/studio/login${keep}` : `/studio/signup${keep}`} className={s.link}>
                {signup ? 'Log in' : 'Create an account'}
              </Link>
            </p>
            <p className={s.fine}>
              By continuing, you agree to Velocity&apos;s <a href={TERMS_URL}>Terms</a> and{' '}
              <a href={PRIVACY_URL}>Privacy Policy</a>.
            </p>
          </div>
        </div>
      </section>

      <Showcase title={signup ? 'Give all your social media work to Vexa, your Social Media Virtual Assistant.' : 'Your team kept working while you were away.'} />
    </main>
  );
}

const WIDE = '(min-width: 901px)';
const subscribeWide = (cb: () => void) => {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};

/** The product beside the form: the studio film behind what the team does, one line at a time. */
function Showcase({ title }: { title: string }) {
  const reduced = useReducedMotion();
  // Phones never see this panel, so they never download its film.
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => false);
  return (
    <aside className={s.show} aria-hidden>
      {wide && !reduced ? (
        <video className={s.film} src="/site/studio.mp4" poster="/site/studio.jpg" muted loop autoPlay playsInline />
      ) : null}
      <div className={s.showBody}>
        <span className={s.showKicker}>Vexa — Your Social Media Virtual Assistant</span>
        <h2 className={s.showTitle}>{title}</h2>
        <ul className={s.feed}>
          {FEED.map((f) => (
            <li key={f.title}>
              <span className={s.feedIcon}>{f.icon}</span>
              <span>
                {f.title}
                <small>{f.detail}</small>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}

const FEED = [
  { icon: '🔎', title: 'Market read', detail: 'Your buyers, your competitors, an audience test' },
  { icon: '🗓️', title: '30 days of content, made ahead', detail: 'Reels, posts and carousels on a calendar' },
  { icon: '💬', title: 'Posted at your time, comments answered', detail: 'Instagram and Facebook, on its own' },
  { icon: '📈', title: 'Meta Ad Expert on your ads', detail: 'Winners kept running, losers paused' },
];

export function authMessage(code: string, mode: AuthMode = 'login'): string {
  switch (code) {
    case 'auth/email-already-in-use':
      return 'That email already has an account. Log in instead.';
    case 'auth/invalid-email':
      return 'That email address does not look right.';
    case 'auth/weak-password':
      return 'Use at least 6 characters for the password.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return mode === 'login'
        ? 'Email or password is wrong. Signed up with Google? Use “Continue with Google”.'
        : 'Email or password is wrong.';
    case 'auth/too-many-requests':
      return 'Too many tries. Wait a few minutes, then try again.';
    case 'auth/operation-not-allowed':
      return 'Email sign-up is not switched on yet. Use Google, or email business@velocityrides.app.';
    case 'auth/account-exists-with-different-credential':
      return 'That email already signs in with a password. Use the email form.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google window. Allow pop-ups for this site and try again.';
    case 'auth/network-request-failed':
      return 'You are offline — your connection dropped, not Velocity. Reconnect and try again.';
    default:
      return 'Signing in failed on our side — not your fault. Try again in a minute.';
  }
}

/** Google's "G", as its sign-in guidelines ask the button to carry. */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 38.2 44 33 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
