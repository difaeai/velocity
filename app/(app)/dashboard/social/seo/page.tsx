'use client';

/**
 * Vexa → SEO.
 *
 * The owner's brief (2026-11-17): this agent does the website's SEO and tells
 * the web developer where to add what, so the site ranks.
 *
 * So the page is a work order, not a report card. There is no score, because a
 * score is something you read and then do nothing about. There is a list, in
 * the order it should be done, and each item carries the exact lines to paste
 * and a Copy button — so the customer forwards this to whoever built their site
 * and that person can work straight down it.
 *
 * Critical first, and critical means "nothing on this site can rank while this
 * is true" — a noindex tag, a robots.txt that blocks everything, no mobile
 * viewport, plain http. Those are the four that make everything else pointless.
 */

import { useCallback, useEffect, useState } from 'react';

import { socialApi, type SeoFinding, type SeoReport } from '@/lib/api';
import { Button, Card, StatCard } from '@/components/ui';
import { FX_CSS } from '@/components/social/fx';
import { colors } from '@/lib/config';

const TONE: Record<SeoFinding['severity'], { label: string; color: string }> = {
  critical: { label: 'Critical', color: '#ff5c5c' },
  important: { label: 'Important', color: '#ffb020' },
  polish: { label: 'Polish', color: colors.primary },
};

export default function SeoPage() {
  const [report, setReport] = useState<SeoReport | null>(null);
  const [site, setSite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await socialApi.getSeoReport({});
      setReport(r);
      setSite((s) => s || r.url || '');
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the SEO report.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run() {
    const url = site.trim();
    if (!url) {
      setError('Add your website address first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Stored before the run, so the address survives a site that is down.
      await socialApi.setSeoSite({ url });
      const r = await socialApi.runSeoAudit({ url });
      setReport(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read that website.');
    } finally {
      setBusy(false);
    }
  }

  async function copy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      window.setTimeout(() => setCopied(null), 1500);
    } catch {
      // A browser that refuses the clipboard is not worth an error dialog —
      // the snippet is on screen and can be selected by hand.
    }
  }

  const findings = report?.findings ?? [];
  const plan = report?.searchAds ?? null;

  return (
    <div className="fx seo">
      <style>{FX_CSS + SEO_CSS}</style>
      <div>
        <h1>SEO &amp; search ads</h1>
        <p className="seo-dim">
          Vexa reads your website and tells your developer exactly what to add, and where — and
          writes the search-ads plan to go with it. She never changes your site and never spends in
          your ad account: both are yours to apply.
        </p>
      </div>

      <Card>
        <label>
          <b>Your website</b>
          <div className="seo-row" style={{ marginTop: 8, alignItems: 'center' }}>
            <input
              className="fx-input"
              style={{ flex: '1 1 260px', width: 'auto' }}
              placeholder="https://yourbusiness.com"
              value={site}
              onChange={(e) => setSite(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void run();
              }}
            />
            <Button disabled={busy} onClick={run}>
              {busy ? 'Reading your site…' : report?.ranAtMs ? 'Check again' : 'Check my site'}
            </Button>
          </div>
        </label>
        {report?.ranAtMs ? (
          <p className="seo-dim" style={{ marginTop: 10 }}>
            Last checked {new Date(report.ranAtMs).toLocaleString()}
          </p>
        ) : null}
        {error ? <p role="alert" style={{ marginTop: 10, fontSize: 13.5, color: colors.danger }}>{error}</p> : null}
      </Card>

      {report?.ranAtMs ? (
        <div className="seo-row">
          <StatCard label="Critical" value={String(report.counts.critical)} />
          <StatCard label="Important" value={String(report.counts.important)} />
          <StatCard label="Polish" value={String(report.counts.polish)} />
        </div>
      ) : null}

      {report?.ranAtMs && findings.length === 0 ? (
        <Card>
          <b>Nothing to fix.</b>
          <p className="seo-dim">
            Every technical signal we check is already in place on {report.url}. Rankings now come
            from content and links rather than from markup — which is what the rest of Vexa is for.
          </p>
        </Card>
      ) : null}

      {plan ? (
        <Card>
          <b>Search ads — the plan to paste in</b>
          <p className="seo-dim">
            Written from this page&apos;s own words, inside Google&apos;s limits (30 characters a headline, 90 a
            description). Create the campaign in your own Google or Bing account and paste these in — Vexa does not run
            it for you.
          </p>

          <SemList
            label="Keywords — start on phrase match"
            rows={plan.keywords}
            empty="Not enough text on the page to pull keywords from."
            onCopy={() => copy('sem-keywords', plan.keywords.join('\n'))}
            copied={copied === 'sem-keywords'}
          />
          <SemList
            label="Negatives — exclude these on day one"
            rows={plan.negatives}
            onCopy={() => copy('sem-negatives', plan.negatives.join('\n'))}
            copied={copied === 'sem-negatives'}
          />
          <SemList
            label="Headlines (max 30 characters)"
            rows={plan.headlines}
            empty="Add your own: the page gave nothing long enough to use."
            onCopy={() => copy('sem-headlines', plan.headlines.join('\n'))}
            copied={copied === 'sem-headlines'}
          />
          <SemList
            label="Descriptions (max 90 characters)"
            rows={plan.descriptions}
            empty="Add your own: write one sentence saying what you do and where."
            onCopy={() => copy('sem-descriptions', plan.descriptions.join('\n'))}
            copied={copied === 'sem-descriptions'}
          />

          <p className="seo-key">Send the clicks to</p>
          <p style={{ overflowWrap: 'anywhere' }}>{plan.landing}</p>

          <p className="seo-key">Daily budget</p>
          <p className="seo-dim">{plan.budget}</p>

          {plan.gaps.length > 0 ? (
            <>
              <p className="seo-key">Read this first</p>
              <ul className="seo-dim" style={{ paddingLeft: 20 }}>
                {plan.gaps.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </>
          ) : null}
        </Card>
      ) : null}

      {findings.length > 0 ? (
        <>
          <p className="seo-dim">
            Work down this list in order. Send it to whoever built your site — every item says
            where it goes.
          </p>
          {findings.map((f, i) => {
            const tone = TONE[f.severity];
            return (
              <Card key={f.id}>
                <div className="seo-row">
                  <div style={{ flex: '1 1 260px' }}>
                    <b>
                      {i + 1}. {f.title}
                    </b>
                    <p className="seo-dim">{f.why}</p>
                  </div>
                  <span className="seo-pill" style={{ background: `${tone.color}1A`, color: tone.color }}>
                    {tone.label}
                  </span>
                </div>

                <p className="seo-key">Where</p>
                <p>{f.where}</p>

                {f.fix ? (
                  <>
                    <div className="seo-row">
                      <p className="seo-key">Add this</p>
                      <button type="button" className="fx-btn ghost small" onClick={() => copy(f.id, f.fix)}>
                        {copied === f.id ? 'Copied ✓' : 'Copy'}
                      </button>
                    </div>
                    <pre>
                      <code>{f.fix}</code>
                    </pre>
                  </>
                ) : null}
              </Card>
            );
          })}
        </>
      ) : null}
    </div>
  );
}

const SEO_CSS = `
.seo { display: grid; gap: 16px; }
.seo h1 { margin: 0 0 4px; font-size: 24px; font-weight: 900; }
.seo p { margin: 0; font-size: 14px; line-height: 1.55; }
.seo .seo-dim { margin-top: 4px; max-width: 720px; font-size: 13.5px; color: var(--muted); }
.seo .seo-key { margin-top: 16px; font-size: 11.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.seo-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; justify-content: space-between; }
.seo-pill { align-self: flex-start; border-radius: 999px; padding: 4px 11px; font-size: 11.5px; font-weight: 800; }
.seo pre { margin: 8px 0 0; padding: 12px 14px; overflow-x: auto; border: 1px solid var(--line); border-radius: 12px; background: #fff; font-size: 12.5px; line-height: 1.55; }
.seo-lines { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0 0; padding: 0; list-style: none; }
.seo-lines li { border: 1px solid var(--line); border-radius: 10px; padding: 5px 10px; background: #fff; font-size: 13.5px; }
`;

/** One block of the search-ads plan: a label, the lines, and one Copy for the lot. */
function SemList({
  label,
  rows,
  empty,
  onCopy,
  copied,
}: {
  label: string;
  rows: string[];
  empty?: string;
  onCopy: () => void;
  copied: boolean;
}) {
  return (
    <div>
      <div className="seo-row">
        <p className="seo-key">{label}</p>
        {rows.length > 0 ? (
          <button type="button" className="fx-btn ghost small" onClick={onCopy}>
            {copied ? 'Copied \u2713' : 'Copy'}
          </button>
        ) : null}
      </div>
      {rows.length > 0 ? (
        <ul className="seo-lines">
          {rows.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : (
        <p className="seo-dim">{empty}</p>
      )}
    </div>
  );
}
