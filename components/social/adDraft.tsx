'use client';

/**
 * "Waiting for you" — the finished ad, before any network has heard of it.
 *
 * The Ads desk used to create the campaign at Meta and leave it paused for an
 * Approve. That protected the money and nothing else: the creative was already
 * uploaded, the ad was already in Meta's review queue, and the first time the
 * owner saw what their brand was about to say was after it had been filed. The
 * only way to say "no, not that one" was to end the campaign.
 *
 * So this card is the step that was missing. It shows the four things somebody
 * actually needs in order to say yes or no, in that order:
 *
 *   1. **The ad itself**, at a size you can read — the picture or the reel, the
 *      text above it, the headline and the button, laid out the way a phone
 *      will lay it out. Not a 64px thumbnail.
 *   2. **Who it is aimed at** — the cities, the ages, the genders, the
 *      interests. "Is this the right market for this product" is the question
 *      the owner is best placed in the world to answer and the desk is worst,
 *      and until now the page never asked them.
 *   3. **The strategy** — the expert's case for the objective, the audience and
 *      the money, in its own words, plus what the spend should buy.
 *   4. **What a test audience made of it** before a rupee moved.
 *
 * And three answers: approve it, send it back with a reason, or throw it away.
 * "Send it back" is the one that matters — the reason goes into the next brief,
 * so the second attempt is an answer to the objection rather than a reroll.
 *
 * Nothing here writes Firestore; every button is a callable, and Approve is the
 * same `adsApi.create` the desk has always used, handed the creative that was
 * approved so that what goes live is what was looked at.
 */

import { useState } from 'react';

import { colors } from '@/lib/config';
import { adsApi, type AdDraftDoc, type AdNetwork } from '@/lib/api';
import { Button, Card } from '@/components/ui';
import { adMoney } from './ads';

const NETWORK: Record<AdNetwork, string> = { meta: 'Facebook & Instagram', youtube: 'YouTube', tiktok: 'TikTok' };

const CTA_LABEL: Record<string, string> = {
  LEARN_MORE: 'Learn more',
  DOWNLOAD: 'Download',
  SIGN_UP: 'Sign up',
  APPLY_NOW: 'Apply now',
  GET_QUOTE: 'Get quote',
  BOOK_TRAVEL: 'Book now',
  GET_OFFER: 'Get offer',
  SHOP_NOW: 'Shop now',
  WHATSAPP_MESSAGE: 'Send WhatsApp message',
  INSTALL_MOBILE_APP: 'Install now',
};

const GOAL: Record<AdDraftDoc['plan']['objective'], string> = {
  traffic: 'get people to tap through to your link',
  messages: 'get people to start a WhatsApp chat with you',
  leads: 'get names and phone numbers of people who want to hear from you',
  sales: 'get people to buy on your website',
  installs: 'get people to install your app from Google Play',
  awareness: 'put it in front of as many of the right people as possible',
  engagement: 'get likes, comments, shares and views',
};

/** Who the ad is aimed at, in a sentence anybody can check against what they sell. */
export function audienceLine(plan: AdDraftDoc['plan'], market: string): string {
  const a = plan.audience;
  return [
    a.cities.length ? a.cities.join(', ') : `all of ${market}`,
    `ages ${a.ageMin}–${a.ageMax}`,
    a.genders === 'all' ? 'men and women' : a.genders,
    a.interests.length ? `interested in ${a.interests.join(', ')}` : 'no interest targeting — a broad audience',
  ].join(' · ');
}

export function AdDrafts({
  drafts,
  market,
  onDone,
  onError,
}: {
  drafts: AdDraftDoc[];
  /** Where the business sells, for the "all of X" case. */
  market: string;
  onDone: (m: string) => void;
  onError: (m: string) => void;
}) {
  if (!drafts.length) return null;
  return (
    <Card style={{ marginBottom: 16 }}>
      <span id="ad-drafts" style={{ display: 'block', scrollMarginTop: 16 }} aria-hidden />
      <h2 style={{ margin: '0 0 2px', fontSize: 17, fontWeight: 900 }}>
        Waiting for you{drafts.length > 1 ? ` · ${drafts.length}` : ''}
      </h2>
      <p style={{ margin: '0 0 14px', fontSize: 13, color: colors.muted, lineHeight: 1.55 }}>
        The finished ad, before anything is created. Nothing has been sent to any network and nothing has been spent —
        approve it and the campaign is made with exactly this creative, or send it back and the expert draws another.
      </p>
      <div style={{ display: 'grid', gap: 14 }}>
        {drafts.map((d) => (
          <DraftCard key={d.id} draft={d} market={market} onDone={onDone} onError={onError} />
        ))}
      </div>
    </Card>
  );
}

function DraftCard({
  draft,
  market,
  onDone,
  onError,
}: {
  draft: AdDraftDoc;
  market: string;
  onDone: (m: string) => void;
  onError: (m: string) => void;
}) {
  const [busy, setBusy] = useState<'approve' | 'again' | 'discard' | null>(null);
  // The link to our own bucket is signed for a week. A draft that sat longer
  // than that still approves fine — the backend re-signs it from the storage
  // path — but the picture here would 404, and a broken image on the one screen
  // whose whole job is "look at this" is worse than saying so.
  const [broken, setBroken] = useState(false);
  const [sendBack, setSendBack] = useState(false);
  const [reason, setReason] = useState('');
  const [showPanel, setShowPanel] = useState(false);
  const p = draft.plan;
  const cur = draft.currency;
  const f = draft.forecast;

  async function approve() {
    setBusy('approve');
    try {
      const res = await adsApi.create({
        brief: draft.brief,
        plan: p,
        source: { kind: 'draft', draftId: draft.id },
        network: draft.network,
        launch: true,
      });
      onDone(
        `"${res.plan.name}" is live on ${NETWORK[draft.network]} at ${adMoney(res.budget, cur)} a day for ${res.plan.days} days.` +
          (res.note ? ` ${res.note}` : '') +
          (draft.network === 'meta' ? ' Meta reviews every new ad; it starts delivering once that clears.' : ''),
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : 'The campaign could not be created.');
    } finally {
      setBusy(null);
    }
  }

  async function again() {
    const said = reason.trim();
    if (said.length < 3) {
      onError('Say in a few words what is wrong with it — that is what the next one is written against.');
      return;
    }
    setBusy('again');
    try {
      await adsApi.draft({
        brief: draft.brief,
        note: said,
        dailyBudget: p.dailyBudget,
        days: p.days,
        network: draft.network,
        replaces: draft.id,
      });
      setSendBack(false);
      setReason('');
      onDone('Sent back. The expert is drawing another one against what you said.');
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Another one could not be drawn just now.');
    } finally {
      setBusy(null);
    }
  }

  async function discard() {
    if (!confirm(`Throw away "${p.name}"? It was never created anywhere, so there is nothing to stop.`)) return;
    setBusy('discard');
    try {
      await adsApi.discardDraft({ draftId: draft.id });
      onDone('Thrown away. Nothing was created and nothing was spent.');
    } catch (e) {
      onError(e instanceof Error ? e.message : 'It could not be thrown away.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div style={{ border: `1px solid ${colors.border}`, borderRadius: 14, padding: 16 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <strong style={{ fontSize: 15 }}>{p.name}</strong>
        <Tag text={NETWORK[draft.network]} />
        <Tag text={p.format === 'video' ? 'Video ad' : 'Picture ad'} />
        {draft.attempt > 1 ? <Tag text={`Attempt ${draft.attempt}`} tone={colors.warn} /> : null}
        <span style={{ marginLeft: 'auto', fontSize: 12, color: colors.muted }}>
          by {draft.plannedBy} · nothing created yet
        </span>
      </div>

      {/* 1 — the ad as a phone will show it */}
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div style={{ width: 232, maxWidth: '100%' }}>
          {broken || (!draft.video?.url && !draft.still.url) ? (
            <div style={{ height: 290, borderRadius: 12, background: '#f1f4f2', display: 'grid', placeItems: 'center', padding: 14, textAlign: 'center', fontSize: 12.5, color: colors.muted, lineHeight: 1.5 }}>
              This preview link has run out. The ad itself is fine — press Not this one for a fresh draft if you want to
              see it before approving.
            </div>
          ) : draft.video?.url ? (
            // The reel itself, muted and loopable: an ad nobody watched is an ad nobody approved.
            <video
              src={draft.video.url}
              poster={draft.still.url ?? undefined}
              controls
              muted
              loop
              playsInline
              onError={() => setBroken(true)}
              style={{ width: '100%', borderRadius: 12, background: '#000', display: 'block' }}
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={draft.still.url ?? ''}
              alt={`The picture for ${p.name}`}
              onError={() => setBroken(true)}
              style={{ width: '100%', borderRadius: 12, display: 'block' }}
            />
          )}
        </div>

        <div style={{ flex: 1, minWidth: 'min(100%, 240px)', display: 'grid', gap: 10 }}>
          <Field label="Text above the ad">{p.primaryText}</Field>
          <Field label="Headline">
            <strong>{p.headline}</strong>
          </Field>
          <Field label="Button">{CTA_LABEL[p.cta] ?? p.cta}</Field>
          {p.lines.length ? <Field label="Words on the picture">{p.lines.join(' · ')}</Field> : null}
          {p.objective === 'leads' ? <Field label="The form asks">{['Name', 'phone number', ...(p.ask ?? [])].join(' · ')}</Field> : null}
        </div>
      </div>

      {/* 2 — who it is aimed at: the one question the owner answers better than the desk */}
      <div style={{ marginTop: 14, padding: 12, borderRadius: 12, background: '#f7faf8' }}>
        <Field label="Who sees it">{audienceLine(p, market)}</Field>
        <div style={{ marginTop: 8 }}>
          <Field label="What it is for">
            {p.objective} — {GOAL[p.objective]}
          </Field>
        </div>
        <div style={{ marginTop: 8 }}>
          <Field label="What it costs">
            {adMoney(p.dailyBudget, cur)} a day for {p.days} days — at most {adMoney(p.dailyBudget * p.days, cur)}
            {f ? `, which should buy ${f.results[0].toLocaleString('en-PK')}–${f.results[1].toLocaleString('en-PK')} ${f.label}` : ''}
            {draft.budgetNote ? ` · ${draft.budgetNote}` : ''}
          </Field>
        </div>
      </div>

      {/* 3 — the expert's case, in its own words */}
      {p.why ? (
        <p style={{ margin: '12px 0 0', fontSize: 13, lineHeight: 1.6, color: colors.text }}>
          <span style={{ color: colors.muted }}>Why this: </span>
          {p.why}
        </p>
      ) : null}

      {/* 4 — what ten simulated people made of it, free of ad spend */}
      {draft.pretest ? (
        <div style={{ marginTop: 10, fontSize: 12.5, color: draft.pretest.verdict === 'not_yet' ? colors.warn : colors.muted, lineHeight: 1.55 }}>
          Test audience, before anything ran: {Math.round(draft.pretest.score * 100)}% would act
          {draft.pretest.rewritten && draft.pretest.firstScore != null
            ? `, after one rewrite (was ${Math.round(draft.pretest.firstScore * 100)}%)`
            : ''}
          .{draft.pretest.objections.length ? ` Doubts: ${draft.pretest.objections.join('; ')}.` : ''}
          {draft.pretest.panel?.length ? (
            <>
              {' '}
              <button
                type="button"
                onClick={() => setShowPanel((v) => !v)}
                style={{ border: 0, background: 'none', padding: 0, color: colors.secondary, font: 'inherit', cursor: 'pointer', textDecoration: 'underline' }}
              >
                {showPanel ? 'Hide what they said' : 'Read what they said'}
              </button>
            </>
          ) : null}
          {showPanel && draft.pretest.panel ? (
            <ul style={{ margin: '8px 0 0', paddingLeft: 18, display: 'grid', gap: 6, color: colors.text }}>
              {draft.pretest.panel.map((person, i) => (
                <li key={`${person.name}-${i}`}>
                  <strong>{person.name}</strong> ({person.who}) — {person.reaction}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {draft.note ? (
        <p style={{ margin: '10px 0 0', fontSize: 12.5, color: colors.muted }}>
          Last time you said: “{draft.note}”
        </p>
      ) : null}

      {/* the three answers */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 14 }}>
        <Button onClick={approve} disabled={!!busy}>
          {busy === 'approve' ? 'Creating it…' : `Approve & launch on ${NETWORK[draft.network]}`}
        </Button>
        <Button variant="secondary" onClick={() => setSendBack((v) => !v)} disabled={!!busy}>
          Not this one
        </Button>
        <Button variant="ghost" onClick={discard} disabled={!!busy}>
          {busy === 'discard' ? 'Throwing it away…' : 'Throw it away'}
        </Button>
      </div>

      {sendBack ? (
        <div style={{ marginTop: 10, display: 'grid', gap: 8 }}>
          <label htmlFor={`why-${draft.id}`} style={{ fontSize: 12.5, color: colors.muted }}>
            What is wrong with it? The next one is written against this, so be blunt — “too salesy”, “wrong city”,
            “show the price”, “ye humaray customers nahi hain”.
          </label>
          <textarea
            id={`why-${draft.id}`}
            value={reason}
            onChange={(e) => setReason(e.target.value.slice(0, 600))}
            rows={2}
            style={{ width: '100%', padding: 10, borderRadius: 10, border: `1px solid ${colors.border}`, font: 'inherit', fontSize: 13.5, resize: 'vertical' }}
          />
          <div>
            <Button onClick={again} disabled={!!busy}>
              {busy === 'again' ? 'Drawing another…' : 'Draw another one'}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ fontSize: 13.5, lineHeight: 1.55 }}>
      <span style={{ color: colors.muted, fontSize: 12 }}>{label}: </span>
      {children}
    </div>
  );
}

function Tag({ text, tone }: { text: string; tone?: string }) {
  return (
    <span
      style={{
        fontSize: 11,
        fontWeight: 800,
        padding: '3px 8px',
        borderRadius: 7,
        color: tone ?? colors.secondary,
        background: `${tone ?? colors.secondary}14`,
      }}
    >
      {text}
    </span>
  );
}
