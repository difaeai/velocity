'use client';

/**
 * YouTube, TikTok, TikTok Ads and LinkedIn on Connected accounts: one card, four
 * networks, "Continue with…" instead of a pasted token.
 *
 * The handshake is GoogleAdsConnect's: a popup to the network, /connect/video
 * hands the code back by postMessage (or localStorage when the popup was blocked
 * and the whole tab went), and the backend spends it. All three cards listen to
 * the same page, so each takes only a state carrying its own mark.
 *
 * An admin stores the TikTok apps once. YouTube uses the Google client saved in
 * the Google Ads card. A Studio customer never sees those forms.
 */

import { useCallback, useEffect, useState, type CSSProperties } from 'react';

import { useAuth } from '@/lib/auth';
import { colors } from '@/lib/config';
import {
  VIDEO_CONNECT_HANDOFF_KEY,
  VIDEO_CONNECT_RETURN_KEY,
  socialApi,
  videoConnectApi,
  type SocialAccountDoc,
  type TikTokAdsLink,
  type LinkedInPageChoice,
  type TikTokAdvertiserChoice,
  type VideoConnectHandoff,
  type VideoProvider,
  type YouTubeChannelChoice,
} from '@/lib/api';
import { Button, Card } from '@/components/ui';
import { SkeletonRows } from '@/components/states';

const COPY: Record<VideoProvider, { mark: string; id: string; title: string; button: string; off: string; on: string }> = {
  youtube: {
    mark: 'yt',
    id: 'youtube',
    title: 'YouTube',
    button: 'Continue with Google',
    off: 'Connect your channel. If your Google account has several, Google lists them and you pick one. Every reel the team makes goes up as a Short, and comments come to your Inbox. YouTube ads also need Google Ads connected.',
    on: 'Every reel the team makes goes up here as a Short.',
  },
  tiktok: {
    mark: 'tt',
    id: 'tiktok',
    title: 'TikTok',
    button: 'Continue with TikTok',
    off: 'Connect your account. Each reel then waits for you: open it on Content & calendar and press Post to TikTok. Until TikTok has audited this app, it can only post as "Only me" to a private account.',
    on: 'Each reel waits for you on Content & calendar: press Post to TikTok. Until TikTok has audited this app, it posts as "Only me" to a private account.',
  },
  'tiktok-ads': {
    mark: 'ta',
    id: 'tiktok-ads',
    title: 'TikTok Ads',
    button: 'Continue with TikTok for Business',
    off: 'Connect the ad account the New campaign agent runs on TikTok, inside your daily limit.',
    on: 'The New campaign agent runs ads here, inside your daily limit.',
  },
  x: {
    mark: 'xx',
    id: 'x',
    title: 'X',
    button: 'Continue with X',
    // The cost is said here because it is X's own, not ours: X charges per post
    // created, and a post carrying a link costs more than one without.
    off: 'Optional. Nothing posts through this: X charges for every post an app makes, so each piece waits for you on Content & calendar \u2014 Post on X, which is free. Sign in only to show your account and its followers here.',
    on: 'Shown here so you can see the account. Posting still happens on Content & calendar \u2014 Post on X, free \u2014 because X charges for every post an app makes.',
  },
  buffer: {
    mark: 'bf',
    id: 'x',
    title: 'X',
    button: 'Continue with Buffer',
    // Buffer rather than X's own API, because X charges for every post an app
    // makes and the desk posts every day. Buffer is an authorised X partner
    // whose free plan publishes to X automatically, so this costs nothing and
    // needs nobody to tap anything.
    off: 'Add your X account inside Buffer (buffer.com, free), then sign in here and pick it. The team posts to X on its own after that, free \u2014 Buffer is X\u2019s own partner, so no per-post charge and nothing for you to tap. Posts on X never carry a link.',
    on: 'The team posts to X here on its own, through Buffer, free. Posts on X never carry a link.',
  },
  linkedin: {
    mark: 'li',
    id: 'linkedin',
    title: 'LinkedIn',
    button: 'Continue with LinkedIn',
    // The 60 days is said here rather than in a help page, because it is the one
    // thing about this card a customer has to know: LinkedIn gives a self-serve
    // app no way to renew access in the background, so this is theirs to redo.
    off: 'Sign in and pick your company Page: the team posts the business side of each piece as the Page, not as you. If you administer no Page, it asks you first. LinkedIn only allows access for 60 days at a time, so it asks you to sign in again twice a year.',
    on: 'The team posts the business side of each piece here. LinkedIn only allows access 60 days at a time, so twice a year this card turns red and asks for one more sign-in.',
  },
};

const field: CSSProperties = { width: '100%', height: 38, border: `1px solid ${colors.border}`, borderRadius: 10, padding: '0 10px', font: 'inherit', fontSize: 13.5 };
const channelRow: CSSProperties = { display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: 10, border: `1px solid ${colors.border}`, borderRadius: 12, background: colors.surface, font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer' };

export function VideoConnect({
  provider,
  account,
  link,
}: {
  provider: VideoProvider;
  account?: SocialAccountDoc;
  link?: TikTokAdsLink | null;
}) {
  const { isAdmin } = useAuth();
  const copy = COPY[provider];
  const [app, setApp] = useState<Awaited<ReturnType<typeof videoConnectApi.state>> | null>(null);
  const [choices, setChoices] = useState<{ state: string; list: TikTokAdvertiserChoice[] } | null>(null);
  const [channels, setChannels] = useState<{ state: string; list: YouTubeChannelChoice[] } | null>(null);
  const [pages, setPages] = useState<{ state: string; list: LinkedInPageChoice[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(() => {
    videoConnectApi
      .state(provider)
      .then(setApp)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not read the set-up.'));
  }, [provider]);
  useEffect(load, [load]);

  const name = provider === 'tiktok-ads' ? (link?.name ?? null) : account?.status === 'connected' ? account.displayName : null;
  const connected = Boolean(name);
  const problem = provider === 'tiktok-ads' ? (link?.lastError ?? null) : account?.status === 'error' ? account.lastError : null;

  const exchange = useCallback(
    async (h: VideoConnectHandoff) => {
      if (h.error || !h.code || !h.state) {
        setError(h.error ?? 'The sign-in came back without a code.');
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const res = await videoConnectApi.finish(h.code, h.state);
        if (res.connected) setNote(`Connected: ${res.connected}.`);
        else if (res.channels?.length) setChannels({ state: h.state, list: res.channels });
        // An empty list is the question itself: no Page, so ask before anything
        // goes out under somebody's own name.
        else if (res.pages) setPages({ state: h.state, list: res.pages });
        else setChoices({ state: h.state, list: res.choices });
      } catch (e) {
        setError(e instanceof Error ? e.message : 'The connection could not be finished.');
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  useEffect(() => {
    const mine = (h: VideoConnectHandoff | undefined) => Boolean(h?.state?.startsWith(`${copy.mark}.`));
    function onMessage(ev: MessageEvent) {
      if (ev.origin !== window.location.origin) return;
      const data = ev.data as VideoConnectHandoff | undefined;
      if (data?.kind === 'velocity:video-connect' && mine(data)) void exchange(data);
    }
    window.addEventListener('message', onMessage);
    try {
      const raw = window.localStorage.getItem(VIDEO_CONNECT_HANDOFF_KEY);
      const h = raw ? (JSON.parse(raw) as VideoConnectHandoff) : undefined;
      if (h && mine(h)) {
        window.localStorage.removeItem(VIDEO_CONNECT_HANDOFF_KEY);
        if (Date.now() - h.atMs < 10 * 60_000) queueMicrotask(() => void exchange(h));
      }
    } catch {
      // blocked storage or a malformed note: only the popup path works
    }
    return () => window.removeEventListener('message', onMessage);
  }, [copy.mark, exchange]);

  async function start() {
    setError(null);
    setNote(null);
    setChannels(null);
    setPages(null);
    try {
      const { url } = await videoConnectApi.start(provider);
      try {
        window.localStorage.setItem(VIDEO_CONNECT_RETURN_KEY, window.location.pathname);
      } catch {
        // the callback falls back to Connected accounts
      }
      if (!window.open(url, 'velocity-video-connect', 'width=520,height=720,menubar=no,toolbar=no')) window.location.assign(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start the connection.');
    }
  }

  async function choose(advertiserId: string) {
    if (!choices) return;
    setBusy(true);
    setError(null);
    try {
      const res = await videoConnectApi.choose(choices.state, advertiserId);
      setChoices(null);
      setNote(`Connected: ${res.connected}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'TikTok would not keep that ad account.');
    } finally {
      setBusy(false);
    }
  }

  async function keepPage(pageId: string) {
    if (!pages) return;
    setBusy(true);
    setError(null);
    try {
      const res = await videoConnectApi.page(pages.state, pageId);
      setPages(null);
      setNote(`Connected: ${res.connected}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'LinkedIn would not keep that Page.');
    } finally {
      setBusy(false);
    }
  }

  async function keepChannel(channelId: string) {
    if (!channels) return;
    setBusy(true);
    setError(null);
    try {
      const res = await videoConnectApi.channel(channels.state, channelId);
      setChannels(null);
      setNote(`Connected: ${res.connected}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That account could not be kept.');
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!window.confirm(`Disconnect ${copy.title}? Nothing will post or run there until you connect again.`)) return;
    setBusy(true);
    setError(null);
    try {
      if (provider === 'tiktok-ads') await videoConnectApi.disconnect();
      // Buffer's card is the X account's card: that is the connection to remove.
      else await socialApi.disconnect({ platform: provider === 'buffer' ? 'x' : provider, externalId: account?.externalId ?? undefined });
      setNote('Disconnected. The stored access has been deleted.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not disconnect.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id={copy.id} style={{ marginBottom: 22 }}>
      <h2 style={{ fontSize: 17, fontWeight: 900, margin: '0 0 4px' }}>{copy.title}</h2>
      <p style={{ color: colors.muted, margin: '0 0 12px', fontSize: 13.5, lineHeight: 1.5 }}>
        {connected ? `Connected to ${name}${account?.handle ? ` (${account.handle})` : ''}. ${copy.on}` : copy.off}
      </p>
      <Card>
        {problem ? <p style={{ margin: '0 0 10px', color: colors.danger, fontSize: 13.5 }}>{problem}</p> : null}
        {!app ? (
          error ? null : (
            <SkeletonRows rows={1} />
          )
        ) : channels ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <span style={{ fontWeight: 700 }}>
              {provider === 'buffer'
                ? channels.list.length > 1
                  ? 'Which X account should the team post to?'
                  : 'Is this the X account the team should post to?'
                : channels.list.length > 1
                  ? 'Which channel should the team post to?'
                  : 'Is this the channel the team should post to?'}
            </span>
            {channels.list.map((c) => (
              <button key={c.channelId} type="button" disabled={busy} onClick={() => void keepChannel(c.channelId)} style={channelRow}>
                {c.avatarUrl ? (
                  // A Google-hosted picture of someone else's channel: nothing to optimise.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.avatarUrl} alt="" width={40} height={40} style={{ borderRadius: '50%', flexShrink: 0 }} />
                ) : null}
                <span style={{ flex: 1, minWidth: 0 }}>
                  <strong style={{ display: 'block', fontSize: 14.5 }}>{c.name}</strong>
                  <span style={{ color: colors.muted, fontSize: 12.5 }}>
                    {[c.handle, c.subscribers === null ? null : `${c.subscribers.toLocaleString()} subscribers`].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span style={{ color: colors.primary, fontWeight: 800, fontSize: 13, flexShrink: 0 }}>{provider === 'buffer' ? 'Use this account' : 'Use this channel'}</span>
              </button>
            ))}
            <div>
              <Button variant="ghost" onClick={start} disabled={busy}>
                {provider === 'buffer' ? 'Not this one? Choose a different account' : 'Not this one? Choose a different channel'}
              </Button>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: colors.muted, lineHeight: 1.5 }}>
              {provider === 'buffer'
                ? 'These are the X accounts your Buffer account can post to. Each sign-in connects the one you pick here.'
                : 'Google lists every channel on your account after you choose the account. Each sign-in connects the one channel you pick there.'}
            </p>
          </div>
        ) : pages ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <span style={{ fontWeight: 700 }}>
              {pages.list.length
                ? 'Which company Page should the posts and ads go out from?'
                : 'You administer no LinkedIn company Page. Post from your personal profile instead?'}
            </span>
            {pages.list.map((o) => (
              <button key={o.id} type="button" disabled={busy} onClick={() => void keepPage(o.id)} style={channelRow}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <strong style={{ display: 'block', fontSize: 14.5 }}>{o.name}</strong>
                  <span style={{ color: colors.muted, fontSize: 12.5 }}>Company Page</span>
                </span>
                <span style={{ color: colors.primary, fontWeight: 800, fontSize: 13, flexShrink: 0 }}>Use this Page</span>
              </button>
            ))}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button variant="ghost" disabled={busy} onClick={() => void keepPage('personal')}>
                {pages.list.length ? 'None of these — post as me' : 'Yes, post as me'}
              </Button>
              <Button variant="ghost" onClick={start} disabled={busy}>
                Start again
              </Button>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: colors.muted, lineHeight: 1.5 }}>
              {pages.list.length
                ? 'The team posts as the Page you pick here, so the work carries your business rather than your own name.'
                : 'Make a LinkedIn company Page and sign in again, and everything goes out as the business instead. Until then this would post from your own profile.'}
            </p>
          </div>
        ) : choices ? (
          <div style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontWeight: 700 }}>That sign-in reaches several ad accounts. Which one should run your ads?</span>
            {choices.list.map((c) => (
              <Button key={c.advertiserId} variant="ghost" disabled={busy} onClick={() => void choose(c.advertiserId)}>
                {c.name} · {c.currency}
              </Button>
            ))}
          </div>
        ) : connected ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="ghost" onClick={start} disabled={busy}>
              {provider === 'youtube' ? 'Choose a different channel' : 'Connect a different account'}
            </Button>
            <Button variant="danger" onClick={disconnect} disabled={busy}>
              Disconnect
            </Button>
          </div>
        ) : app.ready ? (
          <Button onClick={start} disabled={busy}>
            {busy ? 'Finishing…' : copy.button}
          </Button>
        ) : provider === 'youtube' ? (
          <p style={{ color: colors.muted, margin: 0, fontSize: 13.5 }}>
            {isAdmin ? 'Save the Google OAuth client in the Google Ads card first. YouTube signs in with the same one.' : 'YouTube is not available on this desk yet.'}
          </p>
        ) : isAdmin ? (
          <AppSetup provider={provider} redirectUri={app.redirectUri} vaultReady={app.vaultReady} onSaved={load} />
        ) : (
          <p style={{ color: colors.muted, margin: 0, fontSize: 13.5 }}>{copy.title} is not available on this desk yet.</p>
        )}
        {isAdmin && app && !connected ? (
          <p style={{ margin: '10px 0 0', fontSize: 12.5, color: colors.muted }}>
            Redirect address for this app: <code style={{ userSelect: 'all' }}>{app.redirectUri}</code>
          </p>
        ) : null}
        {note ? <p style={{ margin: '10px 0 0', fontSize: 13, color: colors.success }}>{note}</p> : null}
        {error ? <p style={{ margin: '10px 0 0', fontSize: 13, color: colors.danger }}>{error}</p> : null}
      </Card>
    </section>
  );
}

/** A TikTok app, stored once by an admin. */
function AppSetup({ provider, redirectUri, vaultReady, onSaved }: { provider: 'tiktok' | 'tiktok-ads' | 'linkedin' | 'x' | 'buffer'; redirectUri: string; vaultReady: boolean; onSaved: () => void }) {
  const [id, setId] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const posting = provider === 'tiktok';
  const names = provider === 'linkedin' || provider === 'x' || provider === 'buffer' ? ['Client ID', 'Client Secret'] : posting ? ['Client key', 'Client secret'] : ['App ID', 'Secret'];

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await videoConnectApi.setApp({ provider, id: id.trim(), secret: secret.trim() });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the app.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 10, fontSize: 13.5 }}>
      <strong>One-time set-up (admins only)</strong>
      <ol style={{ margin: 0, paddingLeft: 18, color: colors.muted, lineHeight: 1.6 }}>
        {provider === 'linkedin' ? (
          <>
            <li>
              linkedin.com/developers → Create app, against the company&apos;s own LinkedIn Page. Then Products → request
              <strong> Sign In with LinkedIn using OpenID Connect</strong> and <strong>Share on LinkedIn</strong>. Both are granted
              straight away; neither is reviewed.
            </li>
            <li>Auth → Authorized redirect URLs → add: <code style={{ userSelect: 'all' }}>{redirectUri}</code></li>
            <li>Paste the app&apos;s Client ID and Client Secret below.</li>
            <li>
              Not available here: posting as the company Page (LinkedIn&apos;s Community Management API) and LinkedIn ads
              (Marketing Developer Platform). Both need LinkedIn to approve an application first.
            </li>
          </>
        ) : provider === 'buffer' ? (
          <>
            <li>
              buffer.com — sign in, then Settings → Developers → <strong>App clients</strong> → create one. Buffer&apos;s free plan
              includes the API and publishes to X automatically, so there is nothing to pay.
            </li>
            <li>Redirect URL on that app client: <code style={{ userSelect: 'all' }}>{redirectUri}</code></li>
            <li>Paste its Client ID and Client Secret below.</li>
            <li>
              Each customer adds their own X account inside their own Buffer account, then signs in here. X ads are not
              available this way — those need X&apos;s Ads API, approved per app.
            </li>
          </>
        ) : provider === 'x' ? (
          <>
            <li>
              console.x.com → create a project and an app, type <strong>Web App, Automated App or Bot</strong>, with
              <strong> Read and write</strong> permissions. X API v2 is pay-per-usage: buy credits on the console, or
              nothing posts.
            </li>
            <li>User authentication settings → Callback URI: <code style={{ userSelect: 'all' }}>{redirectUri}</code></li>
            <li>Paste the app&apos;s OAuth 2.0 Client ID and Client Secret below.</li>
            <li>
              Not available here: X ads. The Ads API has to be requested per app on X&apos;s Ads API access form and
              approved first.
            </li>
          </>
        ) : posting ? (
          <>
            <li>developers.tiktok.com → Manage apps → create an app with Login Kit and the Content Posting API (Direct Post on).</li>
            <li>Under Login Kit add this redirect address: <code style={{ userSelect: 'all' }}>{redirectUri}</code></li>
            <li>Paste the app&apos;s Client key and Client secret below.</li>
          </>
        ) : (
          <>
            <li>business-api.tiktok.com → My Apps → create a Marketing API app, and have it approved.</li>
            <li>Set the app&apos;s Advertiser redirect URL to: <code style={{ userSelect: 'all' }}>{redirectUri}</code></li>
            <li>Paste the App ID and Secret below.</li>
          </>
        )}
      </ol>
      {!vaultReady ? <p style={{ color: colors.danger, margin: 0 }}>SOCIAL_TOKEN_KEY is missing, so nothing can be stored.</p> : null}
      <input style={field} placeholder={names[0]} value={id} onChange={(e) => setId(e.target.value)} aria-label={names[0]} />
      <input style={field} placeholder={names[1]} value={secret} onChange={(e) => setSecret(e.target.value)} aria-label={names[1]} type="password" />
      <div>
        <Button onClick={save} disabled={busy || !vaultReady || id.trim().length < 3 || secret.trim().length < 8}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </div>
      {error ? <p style={{ margin: 0, color: colors.danger }}>{error}</p> : null}
    </div>
  );
}
