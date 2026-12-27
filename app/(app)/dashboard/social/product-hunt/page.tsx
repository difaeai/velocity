'use client';

/**
 * Vexa → Product Hunt.
 *
 * Every other page on this desk assumes the owner already has something to
 * sell. This one runs before that: they pick a category or say what they are
 * drawn to, and get back real products with the evidence that people buy them,
 * what they go for where the owner is, what they cost to source there, and the
 * vendors to buy from — with links and prices.
 *
 * **The page is the workflow, in four steps, down the page.** Pick → the short
 * list → open one and read its sourcing → hand it to the desk to sell. The last
 * step is the point: a product nobody acts on is a bookmark, so every product
 * carries a button that writes its own brief and hands it to the Ad Expert or
 * the content team. Nothing on this page is a dead end.
 *
 * **What it will not print.** There is no estimated monthly sales number here,
 * and the absence is deliberate — see the header of
 * `backend/functions/src/social/productHunt.ts`. Tools that show one derive it
 * from a rank feed and a fitted model we do not have, and it is exactly the
 * number somebody would spend their savings against. So a row shows ratings,
 * review counts and real prices, each with the page it came from, and the score
 * beside every product says *how many of four checks it rests on* — because a
 * score of 80 from one check and 80 from four are different answers and the
 * owner is the one who has to tell them apart.
 *
 * Nothing here writes Firestore; the search and the delete are callables.
 */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';

import { db } from '@/lib/firebase';
import { useWorkspace } from '@/lib/workspace';
import { colors } from '@/lib/config';
import { HUNT_CATEGORIES, productHuntApi, type HuntCategory, type HuntProduct, type ProductHuntDoc } from '@/lib/api';
import { Button, Card } from '@/components/ui';
import { FX_CSS } from '@/components/social/fx';
import { EmptyState, SkeletonRows } from '@/components/states';

/** What a score of this size, resting on this many checks, is worth calling. */
function grade(score: number, known: number): { label: string; colour: string } {
  if (known <= 1) return { label: 'Barely checked', colour: colors.muted };
  if (score >= 70) return { label: 'Worth a look', colour: colors.success };
  if (score >= 45) return { label: 'Maybe', colour: colors.secondary };
  return { label: 'Probably not', colour: colors.danger };
}

/** Money the way the hunt's own currency says it. A missing price reads "—", never 0. */
function price(amount: number | null, currency: string): string {
  if (amount == null) return '—';
  const n = Math.round(amount).toLocaleString('en-US');
  return currency === 'PKR' ? `Rs ${n}` : currency === 'USD' ? `$${n}` : `${n} ${currency}`;
}

export default function ProductHuntPage() {
  const { path, ws } = useWorkspace();
  const [hunts, setHunts] = useState<(ProductHuntDoc & { id: string })[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [category, setCategory] = useState<HuntCategory | null>(null);
  const [ask, setAsk] = useState('');
  const [country, setCountry] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const market = ws?.brand?.market || 'Pakistan';

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, path('productHunts')), orderBy('atMs', 'desc'), limit(10)),
        (snap) => {
          const rows = snap.docs.map((d) => ({ ...(d.data() as ProductHuntDoc), id: d.id }));
          setHunts(rows);
          // The newest hunt opens itself: after pressing the button, its answer
          // is the only thing on this page the owner is waiting for.
          setOpenId((open) => (open && rows.some((r) => r.id === open) ? open : rows[0]?.id ?? null));
        },
        (e) => setError(e.message),
      ),
    [path],
  );

  // A "find me something to sell" handed over from the one box on the overview.
  // Out of the effect body on a timeout, the way the Ads page takes its own
  // handed brief: setting state inside an effect cascades a render.
  useEffect(() => {
    const t = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const handed = params.get('ask');
      if (!handed) return;
      setAsk(handed.slice(0, 400));
      params.delete('ask');
      history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const open = useMemo(() => hunts?.find((h) => h.id === openId) ?? null, [hunts, openId]);

  async function run() {
    if (!category && ask.trim().length < 3) {
      setError('Pick a category, or say what kind of thing you want to sell.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await productHuntApi.search({
        ...(category ? { category } : {}),
        ...(ask.trim() ? { ask: ask.trim() } : {}),
        ...(country.trim() ? { country: country.trim() } : {}),
      });
      setOpenId(res.id);
      setNotice(`${res.products} product${res.products === 1 ? '' : 's'} found, best-evidenced first.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The hunt could not be run.');
    } finally {
      setBusy(false);
    }
  }

  async function forget(huntId: string) {
    if (!confirm('Throw this hunt away? Nothing was bought, so there is nothing to undo.')) return;
    try {
      await productHuntApi.forget({ huntId });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'It could not be thrown away.');
    }
  }

  return (
    <div style={{ maxWidth: 1040 }}>
      <style>{FX_CSS}</style>

      <h1 style={{ margin: '0 0 4px', fontSize: 24, fontWeight: 900 }}>Product Hunt</h1>
      <p style={{ margin: '0 0 18px', fontSize: 14, color: colors.muted, lineHeight: 1.6, maxWidth: 760 }}>
        What is worth selling in {market}, and where to buy it. Every rating, review count and price below is one a page
        actually stated, with the page beside it. There is no estimated sales figure here on purpose — nobody can
        compute an honest one, and it is the number people bet their savings on.
      </p>

      {/* 1 — pick */}
      <Card style={{ marginBottom: 16 }}>
        <h2 style={{ margin: '0 0 2px', fontSize: 16, fontWeight: 900 }}>What do you want to sell?</h2>
        <p style={{ margin: '0 0 12px', fontSize: 13, color: colors.muted }}>
          Pick a category, type what you are drawn to, or both.
        </p>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
          {HUNT_CATEGORIES.map((c) => {
            const on = category === c.id;
            return (
              <button
                key={c.id}
                type="button"
                title={c.hint}
                onClick={() => setCategory(on ? null : c.id)}
                disabled={busy}
                style={{
                  padding: '8px 13px',
                  borderRadius: 999,
                  border: `1px solid ${on ? colors.primary : colors.border}`,
                  background: on ? colors.primary : '#fff',
                  color: on ? '#fff' : colors.text,
                  font: 'inherit',
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: busy ? 'default' : 'pointer',
                }}
              >
                {c.label}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'grid', gap: 10 }}>
          <input
            value={ask}
            onChange={(e) => setAsk(e.target.value.slice(0, 400))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !busy) void run();
            }}
            placeholder="Something light I can courier, under Rs 2,000 — or: mujhe kuch aisa chahiye jo ghar se bech sakun"
            aria-label="What kind of product"
            style={{ width: '100%', padding: '11px 13px', borderRadius: 11, border: `1px solid ${colors.border}`, font: 'inherit', fontSize: 14 }}
          />
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              value={country}
              onChange={(e) => setCountry(e.target.value.slice(0, 60))}
              placeholder={`Where you sell — ${market}`}
              aria-label="Country"
              style={{ padding: '10px 12px', borderRadius: 11, border: `1px solid ${colors.border}`, font: 'inherit', fontSize: 13.5, width: 220 }}
            />
            <Button onClick={run} disabled={busy}>
              {busy ? 'Searching the web…' : 'Hunt for products'}
            </Button>
            {busy ? (
              <span style={{ fontSize: 12.5, color: colors.muted }}>
                Reading best-seller pages, listings and wholesale markets — a minute or two.
              </span>
            ) : null}
          </div>
        </div>

        {error ? <p style={{ margin: '12px 0 0', fontSize: 13, color: colors.danger, lineHeight: 1.55 }}>{error}</p> : null}
        {notice ? <p style={{ margin: '12px 0 0', fontSize: 13, color: colors.success }}>{notice}</p> : null}
      </Card>

      {/* the hunts so far */}
      {hunts && hunts.length > 1 ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
          {hunts.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => setOpenId(h.id)}
              style={{
                padding: '6px 11px',
                borderRadius: 9,
                border: `1px solid ${h.id === openId ? colors.primary : colors.border}`,
                background: '#fff',
                font: 'inherit',
                fontSize: 12.5,
                fontWeight: 700,
                color: h.id === openId ? colors.primary : colors.muted,
                cursor: 'pointer',
              }}
            >
              {HUNT_CATEGORIES.find((c) => c.id === h.category)?.label || h.ask.slice(0, 32) || 'Hunt'} · {h.country}
            </button>
          ))}
        </div>
      ) : null}

      {/* 2 — the short list */}
      {hunts === null ? (
        <SkeletonRows rows={3} />
      ) : !hunts.length ? (
        <EmptyState
          icon="🔍"
          title="No hunts yet"
          why="Pick a category above and press Hunt for products. Vexa searches the web, reads what it finds, and brings back only what it can stand behind — which is sometimes three products rather than eight."
        />
      ) : open ? (
        <Card>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 900 }}>
              {open.products.length} product{open.products.length === 1 ? '' : 's'} in {open.country}
            </h2>
            <span style={{ fontSize: 12.5, color: colors.muted }}>
              {new Date(open.atMs).toLocaleString('en-PK')} · prices in {open.currency}
            </span>
            <button
              type="button"
              onClick={() => forget(open.id)}
              style={{ marginLeft: 'auto', border: 0, background: 'none', padding: 0, font: 'inherit', fontSize: 12.5, color: colors.muted, cursor: 'pointer', textDecoration: 'underline' }}
            >
              Throw this hunt away
            </button>
          </div>
          <p style={{ margin: '0 0 14px', fontSize: 12.5, color: colors.muted, lineHeight: 1.55 }}>
            Best-evidenced first, not highest-scoring first: a product checked four ways beats one checked once, whatever
            the number says.
          </p>

          <div style={{ display: 'grid', gap: 14 }}>
            {open.products.map((p, i) => (
              <Product key={`${p.name}-${i}`} product={p} currency={open.currency} country={open.country} />
            ))}
          </div>

          {open.sources.length ? (
            <details style={{ marginTop: 16 }}>
              <summary style={{ fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                Everything Vexa read for this hunt ({open.sources.length})
              </summary>
              <ul style={{ margin: '8px 0 0', paddingLeft: 18, display: 'grid', gap: 4, fontSize: 12.5 }}>
                {open.sources.map((s) => (
                  <li key={s.url}>
                    <a href={s.url} target="_blank" rel="noopener noreferrer" style={{ color: colors.secondary }}>
                      {s.title || s.url}
                    </a>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}

/** 3 — one product: the evidence, the sourcing, and what it would not tell you. */
function Product({ product: p, currency, country }: { product: HuntProduct; currency: string; country: string }) {
  const [open, setOpen] = useState(false);
  const g = grade(p.score.score, p.score.known);
  const s = p.signals;
  const margin = s.retail != null && s.cost != null && s.retail > 0 ? (s.retail - s.cost) / s.retail : null;

  // 4 — the brief that turns a find into work. The Ad Expert and the content
  // team both read `?brief=`, so a product can leave this page as a campaign.
  const brief = `Sell ${p.name} in ${country}. ${p.what} The buyer: ${p.buyer || 'people who need this'}.${
    s.retail != null ? ` It sells for about ${price(s.retail, currency)}.` : ''
  }`;

  return (
    <div style={{ border: `1px solid ${colors.border}`, borderRadius: 14, padding: 16 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 'min(100%, 260px)' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 3 }}>
            <strong style={{ fontSize: 15.5 }}>{p.name}</strong>
            <span style={{ fontSize: 11, fontWeight: 800, padding: '3px 8px', borderRadius: 7, color: g.colour, background: `${g.colour}14` }}>
              {g.label}
            </span>
          </div>
          <p style={{ margin: '0 0 6px', fontSize: 13.5, lineHeight: 1.55 }}>{p.what}</p>
          {p.buyer ? (
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
              <span style={{ color: colors.muted }}>Who buys it: </span>
              {p.buyer}
            </p>
          ) : null}
        </div>

        {/* the score, with what it rests on right beside it — the two are one fact */}
        <div style={{ flex: 'none', textAlign: 'center', minWidth: 96 }}>
          <div style={{ fontSize: 28, fontWeight: 900, color: g.colour, lineHeight: 1.1 }}>{p.score.score}</div>
          <div style={{ fontSize: 11, color: colors.muted, lineHeight: 1.4 }}>
            out of 100
            <br />
            on {p.score.known} of 4 checks
          </div>
        </div>
      </div>

      {/* the numbers, each one a figure a page stated */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(118px,1fr))', gap: 10, marginTop: 13, padding: 12, borderRadius: 11, background: '#f7faf8' }}>
        <Num label="Rating" value={s.rating != null ? `${s.rating.toFixed(1)}★` : '—'} />
        <Num label="Ratings counted" value={s.reviews != null ? s.reviews.toLocaleString('en-US') : '—'} />
        <Num label="Sells for" value={price(s.retail, currency)} />
        <Num label="Wholesale price" value={price(s.cost, currency)} />
        <Num label="Gross margin" value={margin != null ? `${Math.round(margin * 100)}%` : '—'} />
        <Num label="Sellers found" value={s.sellers != null ? String(s.sellers) : '—'} />
      </div>

      {p.demand ? (
        <p style={{ margin: '11px 0 0', fontSize: 13, lineHeight: 1.6 }}>
          <span style={{ color: colors.muted }}>Demand: </span>
          {p.demand}
        </p>
      ) : null}

      {p.score.reasons.length ? (
        <ul style={{ margin: '9px 0 0', paddingLeft: 18, display: 'grid', gap: 3, fontSize: 12.5, lineHeight: 1.5 }}>
          {p.score.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}

      {/* what the score is blind to, said plainly rather than left for somebody to discover */}
      {p.score.gaps.length ? (
        <p style={{ margin: '9px 0 0', fontSize: 12.5, color: colors.warn, lineHeight: 1.55 }}>
          Not known: {p.score.gaps.join('. ')}.
        </p>
      ) : null}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 13 }}>
        <Button variant="secondary" onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide sourcing' : `Where to buy it${p.vendors.length ? ` (${p.vendors.length})` : ''}`}
        </Button>
        <Link
          href={`/dashboard/social/ads?brief=${encodeURIComponent(brief)}#design`}
          style={{ fontSize: 13, fontWeight: 700, color: colors.secondary }}
        >
          Plan an ad for it →
        </Link>
        <Link
          href={`/dashboard/social?brief=${encodeURIComponent(brief)}`}
          style={{ fontSize: 13, fontWeight: 700, color: colors.secondary }}
        >
          Make content for it →
        </Link>
      </div>

      {open ? (
        <div style={{ marginTop: 12 }}>
          {p.vendors.length ? (
            <>
              <h3 style={{ margin: '0 0 8px', fontSize: 13.5, fontWeight: 900 }}>Vendors — {country} first</h3>
              <div style={{ display: 'grid', gap: 8 }}>
                {[...p.vendors].sort((a, b) => Number(a.where === 'import') - Number(b.where === 'import')).map((v) => (
                  <div key={v.url} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '9px 11px', borderRadius: 10, border: `1px solid ${colors.border}` }}>
                    <a href={v.url} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700, fontSize: 13.5, color: colors.secondary }}>
                      {v.name}
                    </a>
                    <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 7px', borderRadius: 6, color: v.where === 'local' ? colors.success : colors.warn, background: v.where === 'local' ? `${colors.success}14` : `${colors.warn}14` }}>
                      {v.where === 'local' ? country : 'Import'}
                    </span>
                    {v.kind ? (
                      <span style={{ fontSize: 12.5, color: v.supply ? colors.success : colors.muted, fontWeight: v.supply ? 700 : 400 }}>
                        {v.kind}
                      </span>
                    ) : null}
                    {v.city ? <span style={{ fontSize: 12.5, color: colors.muted }}>· {v.city}</span> : null}
                    <strong style={{ marginLeft: 'auto', fontSize: 13.5 }}>{price(v.price, currency)}</strong>
                  </div>
                ))}
              </div>
              <p style={{ margin: '9px 0 0', fontSize: 12, color: colors.muted, lineHeight: 1.55 }}>
                Check the price on the page before you order — listings change, and an import price does not include duty
                or freight.
              </p>
            </>
          ) : (
            <p style={{ margin: 0, fontSize: 13, color: colors.muted, lineHeight: 1.55 }}>
              No vendor page could be found for this one. That is not the same as none existing — it means Vexa would
              have had to guess an address, and it does not.
            </p>
          )}

          {p.risks.length ? (
            <>
              <h3 style={{ margin: '14px 0 6px', fontSize: 13.5, fontWeight: 900 }}>What would go wrong</h3>
              <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 3, fontSize: 13, lineHeight: 1.55 }}>
                {p.risks.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </>
          ) : null}

          {p.sources.length ? (
            <>
              <h3 style={{ margin: '14px 0 6px', fontSize: 13.5, fontWeight: 900 }}>Where these numbers came from</h3>
              <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 3, fontSize: 12.5 }}>
                {p.sources.map((src) => (
                  <li key={src.url}>
                    <a href={src.url} target="_blank" rel="noopener noreferrer" style={{ color: colors.secondary }}>
                      {src.title || src.url}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Num({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div style={{ fontSize: 11, color: colors.muted, marginBottom: 1 }}>{label}</div>
      <div style={{ fontSize: 14, fontWeight: 800 }}>{value}</div>
    </div>
  );
}
