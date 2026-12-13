'use client';

/**
 * X Ads on Connected accounts: choose the ad account, once.
 *
 * There is no second sign-in here. X's Ads API uses the same user token the X
 * card already holds, so all this card does is ask X which ad accounts that
 * person can spend on and remember the one they pick. Campaigns themselves are
 * started from a piece on Content & calendar, because X's ad product is a
 * promoted post rather than a creative we upload.
 *
 * Until X approves this app for its Ads API every call here comes back with X's
 * own refusal, which is shown as it arrived rather than softened.
 */

import { useCallback, useState, type CSSProperties } from 'react';

import { colors } from '@/lib/config';
import { xAdsApi, type SocialPostDoc, type XAdsLink } from '@/lib/api';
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
  const [picked, setPicked] = useState<XAdsLink | null | undefined>(undefined);
  const chosen = picked === undefined ? (link ?? null) : picked;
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

  async function choose(accountId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await xAdsApi.choose(accountId);
      setPicked(res.x);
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
      setPicked(null);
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
          ? `Running on ${chosen.name} (${chosen.currency}). A piece that is already up on X can be promoted from Content & calendar, inside your daily limit.`
          : 'Ads on X run on your own X ad account, with your own money, inside the daily limit on the Ads page. There is nothing new to sign in to — X uses the same account you connected above.'}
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
                <span style={{ color: colors.muted, fontSize: 12.5 }}>Bills in {a.currency}</span>
              </span>
              <span style={{ color: colors.primary, fontWeight: 800, fontSize: 13, flexShrink: 0 }}>Use this account</span>
            </button>
          ))}
          {!accounts.length ? (
            <p style={{ margin: 0, fontSize: 12.5, color: colors.muted, lineHeight: 1.5 }}>
              Make an ad account at business.x.com and add a payment method to it, then look again.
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

/**
 * "Promote on X" on a piece that is already up there.
 *
 * X promotes posts, not uploads, so this is the only honest place for an X
 * campaign: the post exists, here is what a day may cost and for how many
 * days. The server holds both to the owner's daily limit and to `maxDays`
 * whatever is typed here, and starts the campaign paused when the desk is in
 * "ask me first" mode.
 */
export function XPromote({ post }: { post: SocialPostDoc }) {
  const tweetId = post.results?.x?.ok ? post.results.x.id : null;
  const [budget, setBudget] = useState('');
  const [days, setDays] = useState('3');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  if (!tweetId) return null;

  async function promote() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await xAdsApi.promote({
        tweetId: tweetId!,
        name: (post.angle || post.caption || 'Velocity').slice(0, 120),
        ...(Number(budget) > 0 ? { dailyBudget: Number(budget) } : {}),
        ...(Number(days) > 0 ? { days: Number(days) } : {}),
      });
      setNote(
        `${res.launched ? 'Running' : 'Made, waiting for your Approve on the Ads page'}: ${res.dailyBudget} a day for ${res.days} day${res.days === 1 ? '' : 's'}.` +
          (res.note ? ` ${res.note}` : ''),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'X would not take the campaign.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ border: `1px solid ${colors.border}`, borderRadius: 12, padding: 12, display: 'grid', gap: 10 }}>
      <div>
        <strong style={{ fontSize: 13.5 }}>Promote on X</strong>
        <p style={{ margin: '4px 0 0', fontSize: 12.5, color: colors.muted, lineHeight: 1.5 }}>
          This post is on X. Put money behind it on your own X ad account — held to the daily limit on the Ads page, and it
          ends by itself on the last day.
        </p>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          style={field}
          value={budget}
          onChange={(e) => setBudget(e.target.value.replace(/[^0-9]/g, ''))}
          placeholder="A day"
          aria-label="A day's budget"
          inputMode="numeric"
        />
        <input
          style={field}
          value={days}
          onChange={(e) => setDays(e.target.value.replace(/[^0-9]/g, ''))}
          placeholder="Days"
          aria-label="Days"
          inputMode="numeric"
        />
        <Button onClick={() => void promote()} disabled={busy}>
          {busy ? 'Asking X…' : 'Promote'}
        </Button>
      </div>
      {note ? <p style={{ margin: 0, fontSize: 13, color: colors.success }}>{note}</p> : null}
      {error ? <p style={{ margin: 0, fontSize: 13, color: colors.danger }}>{error}</p> : null}
    </div>
  );
}
