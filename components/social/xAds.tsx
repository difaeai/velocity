'use client';

/** Customer X Ads account selection and campaign review. */

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

import { colors } from '@/lib/config';
import { xAdsApi, type AdsConfigDoc, type SocialPostDoc, type XAdsLink } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace';
import { Button, Card } from '@/components/ui';

const row: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  width: '100%',
  padding: 10,
  border: `1px solid ${colors.border}`,
  borderRadius: 12,
  background: colors.surface,
  font: 'inherit',
  color: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
};

export function XAdsConnect({ link, xConnected }: { link?: XAdsLink | null; xConnected: boolean }) {
  const [accounts, setAccounts] = useState<{ accountId: string; name: string; currency: string }[] | null>(null);
  // undefined = nothing picked in this session, so the stored one stands.
  const chosen = link;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const list = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setAccounts((await xAdsApi.accounts()).accounts);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'X would not list your ad accounts.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!xConnected || chosen) return;
    const timer = setTimeout(() => void list(), 0);
    return () => clearTimeout(timer);
  }, [chosen, xConnected, list]);

  async function choose(accountId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await xAdsApi.choose(accountId);
      setAccounts(null);
      setNote(`Ads will run on ${res.x.name}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'X would not keep that ad account.');
    } finally {
      setBusy(false);
    }
  }

  async function forget() {
    if (!window.confirm('Forget this X ad account? Nothing new will run on X until you choose one again.')) return;
    setBusy(true);
    setError(null);
    try {
      await xAdsApi.forget();
      setNote('Forgotten. Campaigns already running are not touched.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not forget it.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <p style={{ color: colors.muted, margin: '0 0 12px', fontSize: 13.5, lineHeight: 1.5 }}>
        {chosen
          ? `Running on ${chosen.name} (${chosen.currency}). Use the Ads page to create a campaign.`
          : 'Choose the X ad account that should pay for campaigns from this workspace.'}
      </p>
      {!xConnected ? (
        <p style={{ margin: 0, fontSize: 13.5, color: colors.muted }}>Connect X first, on the card above.</p>
      ) : accounts ? (
        <div style={{ display: 'grid', gap: 8 }}>
          <span style={{ fontWeight: 700, fontSize: 13.5 }}>
            {accounts.length ? 'Which ad account should the campaigns run on?' : 'That X account reaches no ad account.'}
          </span>
          {accounts.map((a) => (
            <button key={a.accountId} type="button" disabled={busy} onClick={() => void choose(a.accountId)} style={row}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <strong style={{ display: 'block', fontSize: 14.5 }}>{a.name}</strong>
                <span style={{ color: colors.muted, fontSize: 12.5 }}>{a.currency ? `Bills in ${a.currency}` : 'An active payment method is needed'}</span>
              </span>
              <span style={{ color: colors.primary, fontWeight: 800, fontSize: 13, flexShrink: 0 }}>Use this account</span>
            </button>
          ))}
          {!accounts.length ? (
            <p style={{ margin: 0, fontSize: 12.5, color: colors.muted, lineHeight: 1.5 }}>
              Set up your ad account and payment method in <a href="https://ads.x.com" target="_blank" rel="noreferrer">X Ads</a>, then refresh this list.
            </p>
          ) : null}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button variant={chosen ? 'ghost' : 'primary'} onClick={() => void list()} disabled={busy}>
            {busy ? 'Asking X…' : chosen ? 'Choose a different ad account' : 'Find my X ad account'}
          </Button>
          {chosen ? (
            <Button variant="danger" onClick={() => void forget()} disabled={busy}>
              Forget it
            </Button>
          ) : null}
        </div>
      )}
      {accounts ? <Button variant="ghost" disabled={busy} onClick={() => void list()}>Refresh accounts</Button> : null}
      {chosen && xConnected ? <p><Link href="/dashboard/social/ads#x-campaign">Run an X ad →</Link></p> : null}
      {note ? <p style={{ margin: '10px 0 0', fontSize: 13, color: colors.success }}>{note}</p> : null}
      {error ? <p style={{ margin: '10px 0 0', fontSize: 13, color: colors.danger }}>{error}</p> : null}
    </Card>
  );
}

const field: CSSProperties = {
  width: 110,
  height: 36,
  border: `1px solid ${colors.border}`,
  borderRadius: 10,
  padding: '0 10px',
  font: 'inherit',
  fontSize: 13.5,
};

export function XPromote({ post }: { post: SocialPostDoc }) {
  const tweetId = post.results?.x?.ok ? post.results.x.id : null;
  return tweetId ? <Link href={`/dashboard/social/ads?xPost=${encodeURIComponent(tweetId)}#x-campaign`}>Promote on X</Link> : null;
}

function postId(value: string) {
  const input = value.trim();
  if (/^\d{5,25}$/.test(input)) return input;
  return input.match(/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:i\/web|[\w]+)\/status\/(\d{5,25})(?:[/?#].*)?$/i)?.[1] ?? '';
}

export function XCampaign({ cfg, posts }: { cfg: AdsConfigDoc; posts: SocialPostDoc[] }) {
  const [brief, setBrief] = useState('');
  const [source, setSource] = useState<'post' | 'text'>('post');
  const [post, setPost] = useState('');
  const [copy, setCopy] = useState('');
  const [authorId, setAuthorId] = useState('');
  const [market, setMarket] = useState('');
  const [daily, setDaily] = useState('');
  const [days, setDays] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<{ key: string; id: string } | null>(null);
  const inFlight = useRef(false);
  const { path } = useWorkspace();
  const storageKey = path('xAdSubmission');
  const briefKey = path('xAdBrief');
  const link = cfg.x;
  const maxDays = cfg.maxDays || 14;

  useEffect(() => {
    const timer = setTimeout(() => {
      let query = window.location.search;
      try { query ||= sessionStorage.getItem(briefKey) || ''; } catch { /* private browsing */ }
      const params = new URLSearchParams(query);
      const text = params.get('xBrief') ?? '';
      setBrief(text);
      const url = text.match(/https?:\/\/[^\s]+/)?.[0] ?? '';
      setPost(params.get('xPost') || postId(url));
      const amount = text.match(/(?:PKR|Rs\.?|USD|\$)\s*([\d,]+(?:\.\d+)?)/i)?.[1]
        ?? text.match(/([\d,]+(?:\.\d+)?)\s*(?:rupees?|rupay|rupaye|PKR|dollars?)/i)?.[1];
      const mentionedCurrency = /\b(?:PKR|Rs|rupees?|rupay|rupaye)\b/i.test(text) ? 'PKR'
        : /\b(?:USD|dollars?)\b|\$/.test(text) ? 'USD' : null;
      setDaily(params.get('daily') || ((!mentionedCurrency || mentionedCurrency === cfg.currency) && amount?.replace(/,/g, '')) || '');
      setDays(params.get('days') || text.match(/\b(\d+)\s*(?:days?|din)\b/i)?.[1] || '');
      // Only unambiguous country names are prefilled. The owner can edit the target before spending.
      const countries = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
      if (text) {
        const names: string[] = [];
        for (const a of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') for (const b of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
          const name = countries.of(a + b);
          if (name && name.length > 2 && text.toLowerCase().includes(name.toLowerCase())) names.push(name);
        }
        setMarket(names.sort((a, b) => b.length - a.length)[0] ?? '');
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [cfg.currency, briefKey]);

  if (!link) return null;
  const tweetId = postId(post);
  const amount = Number(daily);
  const duration = Number(days);
  const valid = (source === 'post' ? !!tweetId : !!copy.trim()) && market.trim().length >= 2 &&
    amount > 0 && amount <= cfg.dailyCap && Number.isInteger(duration) && duration > 0 && duration <= maxDays;
  async function submit() {
    if (!valid || !link || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const payload = {
      accountId: link.accountId, name: (brief.trim() || (copy.trim() ? 'X ad · ' + copy.trim() : '') || `Promote X post ${tweetId}`).slice(0, 120),
      market: market.trim(), dailyBudget: amount, days: duration,
      ...(source === 'post' ? { tweetId } : { adText: copy.trim(), ...(authorId.trim() ? { authorId: authorId.trim() } : {}) }),
    };
    const key = JSON.stringify(payload);
    try {
      if (!request.current) {
        try { request.current = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null'); } catch { /* storage unavailable */ }
      }
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
      try { sessionStorage.setItem(storageKey, JSON.stringify(request.current)); } catch { /* in-memory ID still protects retries */ }
      const res = await xAdsApi.promote({ ...payload, requestId: request.current.id });
      try { sessionStorage.removeItem(briefKey); } catch { /* private browsing */ }
      setNotice([`${res.id} · ${res.launched ? 'Activated on X' : 'Open the campaign below to review its status and approve it'}.`, res.note].filter(Boolean).join(' '));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not submit the X campaign.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <Card style={{ marginBottom: 16 }}>
      <form id="x-campaign" onSubmit={(e) => { e.preventDefault(); void submit(); }} style={{ display: 'grid', gap: 12 }}>
        <h2 style={{ margin: 0 }}>Run an X ad</h2>
        <div>X bills {link.name} in {link.currency}. Your workspace budget is in {cfg.currency}.</div>
        {brief && <div>Your request: {brief}</div>}
        <label>Ad creative <select value={source} onChange={(e) => setSource(e.target.value === 'text' ? 'text' : 'post')}>
          <option value="post">Promote an existing X post</option><option value="text">Create a text ad</option>
        </select></label>
        {source === 'post' ? <label>X post link or ID
          <input style={{ ...field, width: '100%' }} required value={post} onChange={(e) => setPost(e.target.value)} list="x-published-posts" />
          <datalist id="x-published-posts">{posts.filter((p) => p.results?.x?.ok && p.results.x.id).map((p) =>
            <option key={p.id} value={p.results!.x!.id!}>{p.angle || p.caption}</option>)}</datalist>
        </label> : <><label>Ad text (no links) <textarea required maxLength={280} value={copy} onChange={(e) => setCopy(e.target.value)} style={{ width: '100%' }} /></label>
          <details><summary>Advertiser X user ID</summary>
            <label>Numeric user ID, if X requires it <input inputMode="numeric" pattern="[0-9]{1,20}" value={authorId}
              onChange={(e) => setAuthorId(e.target.value)} style={field} /></label>
          </details></>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          <label>Target country <input required value={market} maxLength={80} placeholder="Pakistan" onChange={(e) => setMarket(e.target.value)} style={field} /></label>
          <label>Daily budget ({cfg.currency}) <input required type="number" step="0.01" min="0.01" max={cfg.dailyCap} value={daily} onChange={(e) => setDaily(e.target.value)} style={field} /></label>
          <label>Days <input required type="number" min={1} max={maxDays} value={days} onChange={(e) => setDays(e.target.value)} style={field} /></label>
        </div>
        {valid && <div>Starts on the next full UTC hour, subject to activation and X review.
          <strong> Maximum total: {cfg.currency} {(amount * duration).toLocaleString()}</strong></div>}
        <div><button className="fx-btn lime" type="submit" disabled={busy || !valid}>
          {busy ? 'Sending to X…' : cfg.mode === 'direct' ? 'Run ad on X' : 'Prepare for approval'}
        </button></div>
        {notice && <div role="status">{notice}</div>}{error && <div role="alert" style={{ color: colors.danger }}>{error}</div>}
      </form>
    </Card>
  );
}
