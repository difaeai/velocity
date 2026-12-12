'use client';

/**
 * "Connect Instagram" for a customer who has no Facebook anything.
 *
 * The card beside this one (`instagramConnect.tsx`) reaches Instagram the way
 * Meta did it first: sign in with Facebook, tick a Page, read the Instagram
 * Business account linked to it. It stays, because it is also what the Ads desk
 * connects with — every creative runs from a Page identity.
 *
 * But it asks for a Facebook Page, and a shop that sells on Instagram usually
 * has none and does not want one. This card is Meta's own answer to that,
 * "Instagram API with Instagram Login": a login dialog on instagram.com, four
 * `instagram_business_*` permissions, no Page in the flow at all.
 *
 * Two steps, not three. One Instagram login reaches exactly one account, so
 * there is nothing to choose and nothing to confirm — it is connected when the
 * second call returns.
 *
 * Everything Vexa does afterwards is the same desk: posts, comments, DMs,
 * numbers. The difference lives entirely in the backend, where the token goes
 * to graph.instagram.com instead of graph.facebook.com.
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
  const [setup, setSetup] = useState(false);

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
                . Connecting again opens Instagram and replaces the stored sign-in.
              </>
            ) : (
              <>
                No Facebook Page needed. Sign in with the Instagram account itself and allow Vexa to read your
                profile, publish posts, handle comments and answer DMs. Your account has to be a{' '}
                <strong style={{ color: colors.text }}>professional account</strong> — Business or Creator, which is
                free to switch to in the Instagram app.
              </>
            )}
          </p>
          {/* The sixty days are worth saying out loud: it is the one way this path is
              worse than connecting through a Page, and a customer who is told nothing
              reads an expiry as the product breaking. */}
          {!connected ? (
            <p style={{ fontSize: 12.5, color: colors.muted, margin: '8px 0 0', lineHeight: 1.5 }}>
              Instagram sign-ins last sixty days. Vexa renews yours by itself every night, so you only come back
              here if you change your Instagram password or remove the app.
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

      {state && !state.ready ? (
        <InstagramAppSetup state={state} open={setup} onOpen={() => setSetup(true)} onSaved={refresh} />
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

/**
 * The one-time setup, shown only while it is genuinely missing.
 *
 * It asks for the *Instagram* app id and secret, which are a different pair
 * from the App ID and App Secret on Settings → Basic that the Facebook card
 * asks for. Meta shows them in a different place and does not document them as
 * the same values, so pasting the Facebook pair here fails at the login dialog
 * with an error about the app rather than about the paste — which is why the
 * steps below name the exact screen.
 */
function InstagramAppSetup({
  state,
  open,
  onOpen,
  onSaved,
}: {
  state: InstagramLoginState;
  open: boolean;
  onOpen: () => void;
  onSaved: () => void;
}) {
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!state.vaultReady) {
    return (
      <p style={{ fontSize: 13, color: colors.warn, margin: '14px 0 0', lineHeight: 1.55 }}>
        <code>SOCIAL_TOKEN_KEY</code> is missing from the backend secrets, so no credential can be stored. That has
        to be fixed before anything can be connected, by any route.
      </p>
    );
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await socialApi.setInstagramApp({ appId: appId.trim(), appSecret: appSecret.trim() });
      setAppId('');
      setAppSecret('');
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That pair could not be stored.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 14, paddingTop: 14, borderTop: `1px solid ${colors.border}` }}>
      {!open ? (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, color: colors.muted }}>
            One-time setup first: Instagram-only sign-in needs its own app id and secret.
          </span>
          <Button variant="ghost" onClick={onOpen}>
            Set it up
          </Button>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          <ol style={{ fontSize: 13, color: colors.muted, lineHeight: 1.65, margin: 0, paddingLeft: 18 }}>
            <li>
              Open <strong>developers.facebook.com</strong> → your app → <strong>Instagram</strong> in the left
              menu → <strong>API setup with Instagram login</strong>.
            </li>
            <li>
              Open step 3, <strong>Set up Instagram business login</strong> → <strong>Business login settings</strong>
              , and paste this into <strong>Redirect URI</strong>:
              <span style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
                <code
                  style={{
                    background: colors.bg,
                    border: `1px solid ${colors.border}`,
                    borderRadius: 8,
                    padding: '5px 9px',
                    fontSize: 12.5,
                    color: colors.text,
                  }}
                >
                  {state.redirectUri}
                </code>
                <Button
                  variant="ghost"
                  onClick={() => {
                    void navigator.clipboard?.writeText(state.redirectUri);
                    setCopied(true);
                  }}
                >
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              </span>
            </li>
            <li>
              Copy the <strong>Instagram App ID</strong> and <strong>Instagram app secret</strong> from that same
              section — not the App ID on Settings → Basic, which is a different number — and paste them here. The
              secret is stored encrypted and is never readable from this console again.
            </li>
            <li>
              Nothing checks the pair until somebody presses Connect: Instagram has no way to prove a secret on its
              own. If the login dialog says the app is invalid, it is this paste.
            </li>
          </ol>

          <label style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 13, fontWeight: 700 }}>Instagram App ID</span>
            <input
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              style={setupInput}
            />
          </label>
          <label style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 13, fontWeight: 700 }}>Instagram app secret</span>
            <input
              type="password"
              value={appSecret}
              onChange={(e) => setAppSecret(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              style={setupInput}
            />
          </label>

          {error ? <p style={{ fontSize: 13, color: colors.danger, margin: 0 }}>{error}</p> : null}

          <div>
            <Button onClick={save} disabled={busy || !appId.trim() || !appSecret.trim()}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

const setupInput: React.CSSProperties = {
  height: 40,
  borderRadius: 10,
  border: `1px solid ${colors.border}`,
  padding: '0 12px',
  fontSize: 14,
  fontFamily: 'inherit',
};
