'use client';

/**
 * "Connect Threads".
 *
 * The desk could already post to Threads — the adapter has been there all
 * along — but the only way in was pasting a 60-day token into the setup form,
 * which is fine for Velocity's own account and hopeless for a customer. This
 * is the sign-in.
 *
 * It looks like the Instagram-only card on purpose, and differs where Threads
 * differs: a plain scope list instead of a login configuration, its own app id,
 * and a token that expires. The expiry is the one thing worth saying out loud,
 * because the honest version ("signing in again every two months") would be
 * wrong — the nightly refresh keeps it alive as long as the account stays
 * connected.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { colors } from '@/lib/config';
import { socialApi, type MetaHandoff, type SocialAccountDoc, type ThreadsLoginState } from '@/lib/api';
import { Button, Card } from '@/components/ui';
import { ConnectSteps, PlatformBadge } from './shared';
import { useMetaHandoff } from './metaHandoff';

type Step = 'idle' | 'waiting' | 'connecting' | 'done';

export function ThreadsConnect({ account }: { account?: SocialAccountDoc }) {
  const [state, setState] = useState<ThreadsLoginState | null>(null);
  const [step, setStep] = useState<Step>('idle');
  const [error, setError] = useState<string | null>(null);
  const [handle, setHandle] = useState<string | null>(null);

  /** The `state` string of the handshake in flight, matched on the way back. */
  const pending = useRef<string | null>(null);

  const refresh = useCallback(() => {
    socialApi
      .threadsLoginState({})
      .then(setState)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not read the Threads app settings.'));
  }, []);

  useEffect(refresh, [refresh]);

  const exchange = useCallback(async (handoff: MetaHandoff) => {
    if (handoff.error) {
      setStep('idle');
      setError(handoff.error);
      return;
    }
    if (!handoff.code || !handoff.state) return;
    // Instagram's cards listen on the same channel, so a code that belongs to
    // one of those must not be spent here.
    if (!pending.current || handoff.state !== pending.current) return;

    setStep('connecting');
    setError(null);
    try {
      const res = await socialApi.finishThreadsLogin({ code: handoff.code, state: handoff.state });
      pending.current = null;
      setHandle(res.handle);
      setStep('done');
    } catch (e) {
      setStep('idle');
      setError(e instanceof Error ? e.message : 'Threads would not complete the connection.');
    }
  }, []);

  const launch = useMetaHandoff(pending, (handoff) => void exchange(handoff));

  async function start() {
    setError(null);
    setHandle(null);
    setStep('waiting');
    try {
      const { url, state: s } = await socialApi.startThreadsLogin({});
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
    <Card style={{ marginBottom: 16, borderColor: connected ? colors.border : '#38bdf855' }}>
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <PlatformBadge platform="threads" size={44} />
        <div style={{ flex: 1, minWidth: 'min(100%, 220px)' }}>
          <strong style={{ fontSize: 16 }}>{connected ? 'Threads is connected' : 'Connect Threads'}</strong>
          <p style={{ fontSize: 13.5, color: colors.muted, margin: '5px 0 0', lineHeight: 1.55 }}>
            {connected ? (
              <>
                Posting as <strong style={{ color: colors.text }}>{account?.handle ?? account?.displayName}</strong>.
                Connecting again opens the same sign-in and replaces the stored one.
              </>
            ) : (
              <>
                Sign in with Threads and allow Vexa to post, read replies and answer them. Threads posts are short —
                500 characters — so the desk writes them shorter than an Instagram caption on purpose.
              </>
            )}
          </p>
          {/* Said out loud because "you will have to do this again in 60 days"
              is what a customer would otherwise reasonably assume. */}
          {!connected ? (
            <p style={{ fontSize: 12.5, color: colors.muted, margin: '8px 0 0', lineHeight: 1.5 }}>
              Threads hands out a {state?.tokenDays ?? 60}-day sign-in, and Vexa renews it every night, so you only do
              this once — unless you disconnect or leave the desk unused for two months.
            </p>
          ) : null}
        </div>

        {state?.ready ? (
          <Button onClick={start} disabled={busy}>
            {step === 'waiting'
              ? 'Waiting for Threads…'
              : step === 'connecting'
                ? 'Connecting…'
                : connected
                  ? 'Reconnect with Threads'
                  : 'Continue with Threads'}
          </Button>
        ) : null}
      </div>

      {busy ? (
        <ConnectSteps
          reached={step === 'waiting' ? 0 : step === 'connecting' ? 1 : 2}
          labels={['Signing in with Threads', 'Connected']}
        />
      ) : null}

      {error ? (
        <p style={{ fontSize: 13, color: colors.danger, margin: '12px 0 0', lineHeight: 1.5 }}>{error}</p>
      ) : null}

      {step === 'done' ? (
        <p style={{ fontSize: 13.5, color: colors.success, margin: '12px 0 0', lineHeight: 1.5 }}>
          {handle ? `Connected as ${handle}.` : 'Connected.'} Posts and replies are live on this account.
        </p>
      ) : null}

      {/* Not ready is an operator's problem, the same as on every other card:
          say it rather than offering a paste that would not help. */}
      {state && !state.ready ? (
        <p style={{ fontSize: 13, color: colors.warn, margin: '14px 0 0', lineHeight: 1.55 }}>
          {state.vaultReady
            ? 'This deployment has no Threads app configured (THREADS_APP_ID), so Threads can only be connected by pasting a token.'
            : 'SOCIAL_TOKEN_KEY is missing from the backend secrets, so no credential can be stored.'}
        </p>
      ) : null}
    </Card>
  );
}
