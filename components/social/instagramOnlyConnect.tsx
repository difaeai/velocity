'use client';

/**
 * "Connect Instagram" for a customer who has no Facebook Page.
 *
 * The card beside this one (`instagramConnect.tsx`) reaches Instagram the way
 * Meta did it first: sign in with Facebook, tick a Page, read the Instagram
 * Business account linked to it. It stays, because the Ads desk needs it —
 * every creative runs from a Page identity.
 *
 * This one signs in against a login configuration whose only required asset is
 * an Instagram account, so the dialog never asks for a Page. Two steps, not
 * three: one configuration with one asset reaches one account, so there is
 * nothing to choose and nothing to confirm.
 *
 * There is no setup card under it. The configuration lives on Velocity's own
 * Meta app and is named in the backend, so there is nothing for a customer or
 * an admin to paste — which is the difference between this card and the other
 * one, and the reason it is this short.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { colors } from '@/lib/config';
import { socialApi, type InstagramLoginState, type MetaHandoff, type SocialAccountDoc } from '@/lib/api';
import { Button, Card } from '@/components/ui';
import { PlatformBadge } from './shared';
import { useMetaHandoff } from './metaHandoff';

type Step = 'idle' | 'waiting' | 'connecting' | 'done';

export function InstagramOnlyConnect({ account }: { account?: SocialAccountDoc }) {
  const [state, setState] = useState<InstagramLoginState | null>(null);
  const [step, setStep] = useState<Step>('idle');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  /** The `state` string of the handshake in flight, matched on the way back. */
  const pending = useRef<string | null>(null);

  const refresh = useCallback(() => {
    socialApi
      .instagramLoginState({})
      .then(setState)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not read the Instagram app settings.'));
  }, []);

  useEffect(refresh, [refresh]);

  /** Spend the code. One call, and the account is connected or it is not. */
  const exchange = useCallback(async (handoff: MetaHandoff) => {
    if (handoff.error) {
      setStep('idle');
      setError(handoff.error);
      return;
    }
    if (!handoff.code || !handoff.state) return;
    if (pending.current && handoff.state !== pending.current) return;

    setStep('connecting');
    setError(null);
    try {
      const res = await socialApi.finishInstagramLogin({ code: handoff.code, state: handoff.state });
      pending.current = null;
      setNote(res.note);
      setStep('done');
    } catch (e) {
      setStep('idle');
      setError(e instanceof Error ? e.message : 'Instagram would not complete the connection.');
    }
  }, []);

  const launch = useMetaHandoff(pending, (handoff) => void exchange(handoff));

  async function start() {
    setError(null);
    setNote(null);
    setStep('waiting');
    try {
      const { url, state: s } = await socialApi.startInstagramLogin({});
      pending.current = s;
      launch(url);
    } catch (e) {
      setStep('idle');
      setError(e instanceof Error ? e.message : 'Could not start the connection.');
    }
  }

  const connected = account?.status === 'connected';
  const busy = step === 'waiting' || step === 'connecting';

  return (
    <Card style={{ marginBottom: 16, borderColor: connected ? colors.border : '#d946ef55' }}>
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <PlatformBadge platform="instagram" size={44} />
        <div style={{ flex: 1, minWidth: 220 }}>
          <strong style={{ fontSize: 16 }}>
            {connected ? 'Instagram is connected' : 'Connect Instagram on its own'}
          </strong>
          <p style={{ fontSize: 13.5, color: colors.muted, margin: '5px 0 0', lineHeight: 1.55 }}>
            {connected ? (
              <>
                Posting as <strong style={{ color: colors.text }}>{account?.handle ?? account?.displayName}</strong>
                {typeof account?.followers === 'number'
                  ? ` · ${account.followers.toLocaleString('en-PK')} followers`
                  : ''}
                . Connecting again opens the same sign-in and replaces the stored one.
              </>
            ) : (
              <>
                No Facebook Page needed. Sign in, tick your Instagram account, and allow Vexa to read your profile,
                publish posts, handle comments and answer DMs. Your account has to be a{' '}
                <strong style={{ color: colors.text }}>professional account</strong> — Business or Creator, which is
                free to switch to in the Instagram app.
              </>
            )}
          </p>
          {/* Said out loud because the dialog asks for it and an unexplained
              "choose a business portfolio" screen reads as the wrong flow. Meta
              makes one during the login for anybody who has none. */}
          {!connected ? (
            <p style={{ fontSize: 12.5, color: colors.muted, margin: '8px 0 0', lineHeight: 1.5 }}>
              Instagram will ask you to pick a business portfolio — it makes one for you if you have none. The
              sign-in does not expire, so this is the only time you do it.
            </p>
          ) : null}
        </div>

        {state?.ready ? (
          <Button onClick={start} disabled={busy}>
            {step === 'waiting'
              ? 'Waiting for Instagram…'
              : step === 'connecting'
                ? 'Connecting…'
                : connected
                  ? 'Reconnect with Instagram'
                  : 'Continue with Instagram'}
          </Button>
        ) : null}
      </div>

      {busy ? (
        <Steps step={step} labels={['Signing in with Instagram', 'Connected']} />
      ) : null}

      {error ? (
        <p style={{ fontSize: 13, color: colors.danger, margin: '12px 0 0', lineHeight: 1.5 }}>{error}</p>
      ) : null}

      {step === 'done' ? (
        <p style={{ fontSize: 13.5, color: note ? colors.warn : colors.success, margin: '12px 0 0', lineHeight: 1.5 }}>
          {note ?? 'Connected. Posts, comments and DMs are all live on this account.'}
        </p>
      ) : null}

      {/* Not ready means the deployment has no Meta app or no token vault, which
          is an operator's problem on every other card too — say it, do not offer
          a paste that would not help. */}
      {state && !state.ready ? (
        <p style={{ fontSize: 13, color: colors.warn, margin: '14px 0 0', lineHeight: 1.55 }}>
          {state.vaultReady
            ? 'This deployment has no Meta app configured, so nothing can be connected by any route.'
            : 'SOCIAL_TOKEN_KEY is missing from the backend secrets, so no credential can be stored.'}
        </p>
      ) : null}
    </Card>
  );
}

/** Two dots. The same shape as the Facebook card's three, one step shorter. */
function Steps({ step, labels }: { step: Step; labels: string[] }) {
  const reached = step === 'waiting' ? 0 : step === 'connecting' ? 1 : 2;
  return (
    <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
      {labels.map((label, i) => {
        const done = i < reached;
        const live = i === reached;
        return (
          <span
            key={label}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              fontSize: 12.5,
              fontWeight: 700,
              color: done ? colors.success : live ? colors.text : colors.muted,
            }}
          >
            <span
              style={{
                width: 9,
                height: 9,
                borderRadius: '50%',
                background: done ? colors.success : live ? colors.primary : colors.border,
                animation: live ? 'velocity-pulse 1.1s ease-in-out infinite' : undefined,
              }}
            />
            {label}
          </span>
        );
      })}
      <style>{'@keyframes velocity-pulse { 0%,100% { opacity: 1 } 50% { opacity: .25 } }'}</style>
    </div>
  );
}
