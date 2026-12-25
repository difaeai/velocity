'use client';

/** Customer Pinterest Ads account selection and Promoted Pin campaigns. */

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

import { colors } from '@/lib/config';
import { pinterestAdsApi, type AdsConfigDoc, type PinterestAdsLink, type SocialPostDoc } from '@/lib/api';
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

const field: CSSProperties = {
  width: 110,
  height: 36,
  border: `1px solid ${colors.border}`,
  borderRadius: 10,
  padding: '0 10px',
  font: 'inherit',
  fontSize: 13.5,
};

export function PinterestAdsConnect({ link, connected }: { link?: PinterestAdsLink | null; connected: boolean }) {
  const [accounts, setAccounts] = useState<{ accountId: string; name: string; currency: string }[] | null>(null);
  const chosen = link;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const list = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setAccounts((await pinterestAdsApi.accounts()).accounts);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Pinterest would not list your ad accounts.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!connected || chosen) return;
    const timer = setTimeout(() => void list(), 0);
    return () => clearTimeout(timer);
  }, [chosen, connected, list]);

  async function choose(accountId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await pinterestAdsApi.choose(accountId);
      setAccounts(null);
      setNote(`Ads will run on ${res.pinterest.name}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Pinterest would not keep that ad account.');
    } finally {
      setBusy(false);
    }
  }

  async function forget() {
    if (!window.confirm('Forget this Pinterest ad account? Nothing new will run on Pinterest until you choose one again.')) return;
    setBusy(true);
    setError(null);
    try {
      await pinterestAdsApi.forget();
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
          : 'Choose the Pinterest ad account that should pay for campaigns from this workspace.'}
      </p>
      {!connected ? (
        <p style={{ margin: 0, fontSize: 13.5, color: colors.muted }}>Connect Pinterest first, on the card above.</p>
      ) : accounts ? (
        <div style={{ display: 'grid', gap: 8 }}>
          <span style={{ fontWeight: 700, fontSize: 13.5 }}>
            {accounts.length ? 'Which ad account should the campaigns run on?' : 'That Pinterest account reaches no ad account.'}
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
              Set up your ad account and payment method in{' '}
              <a href="https://ads.pinterest.com/" target="_blank" rel="noreferrer">Pinterest Ads Manager</a>, then refresh this list.
            </p>
          ) : null}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button variant={chosen ? 'ghost' : 'primary'} onClick={() => void list()} disabled={busy}>
            {busy ? 'Asking Pinterest…' : chosen ? 'Choose a different ad account' : 'Find my Pinterest ad account'}
          </Button>
          {chosen ? (
            <Button variant="danger" onClick={() => void forget()} disabled={busy}>
              Forget it
            </Button>
          ) : null}
        </div>
      )}
      {accounts ? <Button variant="ghost" disabled={busy} onClick={() => void list()}>Refresh accounts</Button> : null}
      {chosen && connected ? <p><Link href="/dashboard/social/ads#pinterest-campaign">Run a Pinterest ad →</Link></p> : null}
      {note ? <p style={{ margin: '10px 0 0', fontSize: 13, color: colors.success }}>{note}</p> : null}
      {error ? <p style={{ margin: '10px 0 0', fontSize: 13, color: colors.danger }}>{error}</p> : null}
    </Card>
  );
}

export function PinterestPromote({ post }: { post: SocialPostDoc }) {
  const id = post.results?.pinterest?.ok ? post.results.pinterest.id : null;
  return id ? (
    <Link href={`/dashboard/social/ads?pinId=${encodeURIComponent(id)}#pinterest-campaign`}>Promote on Pinterest</Link>
  ) : null;
}

/**
 * The Pin id Pinterest's ads API needs. A published Pin is stored as its id
 * already, and a Pin link carries the same id in its path, so both are
 * accepted.
 */
function pinId(value: string) {
  const input = value.trim();
  if (/^\d{5,30}$/.test(input)) return input;
  return input.match(/pinterest\.[a-z.]+\/pin\/(\d{5,30})/)?.[1] ?? '';
}

export function PinterestCampaign({ cfg, posts }: { cfg: AdsConfigDoc; posts: SocialPostDoc[] }) {
  const [post, setPost] = useState('');
  const [name, setName] = useState('');
  const [market, setMarket] = useState('');
  const [daily, setDaily] = useState('');
  const [days, setDays] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<{ key: string; id: string } | null>(null);
  const inFlight = useRef(false);
  const { path } = useWorkspace();
  const storageKey = path('pinterestAdSubmission');
  const link = cfg.pinterest;
  const maxDays = cfg.maxDays || 14;

  // The queue's "Promote on Pinterest" hands the Pin over in the query string.
  useEffect(() => {
    const timer = setTimeout(() => {
      const handed = new URLSearchParams(window.location.search).get('pinId') ?? '';
      if (handed) setPost(handed);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  if (!link) return null;
  const id = pinId(post);
  const amount = Number(daily);
  const duration = Number(days);
  const valid = !!id && market.trim().length >= 2 && name.trim().length >= 3 &&
    amount > 0 && amount <= cfg.dailyCap && Number.isInteger(duration) && duration > 0 && duration <= maxDays;

  async function submit() {
    if (!valid || !link || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const payload = {
      accountId: link.accountId, pinId: id, name: name.trim().slice(0, 120),
      market: market.trim(), dailyBudget: amount, days: duration,
    };
    const key = JSON.stringify(payload);
    try {
      if (!request.current) {
        try { request.current = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null'); } catch { /* storage unavailable */ }
      }
      if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
      try { sessionStorage.setItem(storageKey, JSON.stringify(request.current)); } catch { /* in-memory ID still protects retries */ }
      const res = await pinterestAdsApi.promote({ ...payload, requestId: request.current.id });
      setNotice([`${res.id} · Open the campaign below to review its status and approve it.`, res.note].filter(Boolean).join(' '));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not submit the Pinterest campaign.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Card style={{ marginBottom: 16 }}>
      <form id="pinterest-campaign" onSubmit={(e) => { e.preventDefault(); void submit(); }} style={{ display: 'grid', gap: 12 }}>
        <h2 style={{ margin: 0 }}>Run a Pinterest ad</h2>
        <div>Pinterest bills {link.name} in {link.currency}. Your workspace budget is in {cfg.currency}.</div>
        <label>Pin link or id
          <input style={{ ...field, width: '100%' }} required value={post} onChange={(e) => setPost(e.target.value)} list="pinterest-published-pins" />
          <datalist id="pinterest-published-pins">{posts.filter((p) => p.results?.pinterest?.ok && p.results.pinterest.id).map((p) =>
            <option key={p.id} value={p.results!.pinterest!.id!}>{p.angle || p.caption}</option>)}</datalist>
        </label>
        <label>Campaign name <input style={{ ...field, width: '100%' }} required minLength={3} maxLength={120} value={name}
          placeholder="Riders in Islamabad" onChange={(e) => setName(e.target.value)} /></label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          <label>Target country <input required value={market} maxLength={80} placeholder="Pakistan" onChange={(e) => setMarket(e.target.value)} style={field} /></label>
          <label>Daily budget ({cfg.currency}) <input required type="number" step="0.01" min="0.01" max={cfg.dailyCap} value={daily} onChange={(e) => setDaily(e.target.value)} style={field} /></label>
          <label>Days <input required type="number" min={1} max={maxDays} value={days} onChange={(e) => setDays(e.target.value)} style={field} /></label>
        </div>
        {valid && <div>Pinterest creates it paused; nothing spends until you approve it below.
          <strong> Maximum total: {cfg.currency} {(amount * duration).toLocaleString()}</strong></div>}
        <div><button className="fx-btn lime" type="submit" disabled={busy || !valid}>
          {busy ? 'Sending to Pinterest…' : 'Prepare for approval'}
        </button></div>
        {notice && <div role="status">{notice}</div>}{error && <div role="alert" style={{ color: colors.danger }}>{error}</div>}
      </form>
    </Card>
  );
}
