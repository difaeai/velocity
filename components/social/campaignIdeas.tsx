'use client';

/**
 * Campaign ideas — ten ads a live campaign should be running and is not.
 *
 * Pick a campaign, and the expert reads it: its own hook, its own audience, its
 * own week of figures, and the competitor ads on file. What comes back is ten
 * angles it is not using, each with what it could buy at that campaign's own
 * daily budget and whether the competition already runs it.
 *
 * Two things are kept honest on the screen rather than in the prose:
 *
 * - The figures are the account's own arithmetic, and the card says which
 *   yardstick they came from — this account's own medians, or what Pakistan
 *   typically pays.
 * - "The competition is not running this" is only ever said about ads we have
 *   actually read. With none on file the card says so and points at Research,
 *   because nobody can prove what the competition is not doing.
 *
 * An idea is not a note: **Make this ad** hands its brief to the same draft
 * call the designer uses, so it comes back as a real ad waiting for approval.
 */

import { useCallback, useState } from 'react';

import { adsApi, type AdCampaignDoc, type CampaignIdea, type CampaignIdeasDoc } from '@/lib/api';
import { Button, Card, glass } from '@/components/ui';
import { SkeletonRows } from '@/components/states';
import { colors } from '@/lib/config';

const FORMAT_WORD: Record<CampaignIdea['format'], string> = {
  image: 'One picture',
  video: 'A reel',
  carousel: 'A carousel',
};

/** Money the way the rest of the ads pages write it. */
function money(amount: number, currency: string): string {
  const small = Math.abs(amount) < 100;
  const n = amount.toLocaleString('en-PK', { maximumFractionDigits: small ? 2 : 0 });
  return currency === 'PKR' ? `Rs ${n}` : currency === 'USD' ? `$${n}` : `${n} ${currency}`;
}

export function CampaignIdeas({
  campaigns,
  onDone,
  onError,
}: {
  campaigns: AdCampaignDoc[];
  onDone: (note: string) => void;
  onError: (note: string) => void;
}) {
  // Nothing picked means the one the owner is most likely to be thinking about:
  // the first in the list the page already ordered, running first. Derived
  // rather than stored, so a campaign that disappears does not leave a dead id.
  const [chosen, setChosen] = useState<string>('');
  const [doc, setDoc] = useState<CampaignIdeasDoc | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(
    async (campaignId: string, refresh: boolean) => {
      setBusy(true);
      setNote(null);
      try {
        const res = await adsApi.ideas({ campaignId, ...(refresh ? { refresh: true } : {}) });
        setDoc(res.ideas);
      } catch (e) {
        setNote(e instanceof Error ? e.message : 'The ideas could not be worked out.');
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  // A different campaign is a different set: clear the last one rather than
  // showing one campaign's ideas under another's name.
  const choose = (id: string) => {
    setChosen(id);
    setDoc(null);
    setNote(null);
  };

  if (!campaigns.length) return null;
  const picked = campaigns.some((c) => c.id === chosen) ? chosen : campaigns[0].id;
  const campaign = campaigns.find((c) => c.id === picked);
  const showing = doc?.campaignId === picked ? doc : null;

  return (
    <Card style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 6, flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: 15, fontWeight: 800, margin: 0, flex: 1 }}>Campaign ideas</h2>
        {showing ? (
          <span style={{ fontSize: 12, color: colors.muted }}>
            Worked out {new Date(showing.atMs).toLocaleString('en-PK')}
          </span>
        ) : null}
      </div>
      <p style={{ fontSize: 12.5, color: colors.muted, margin: '0 0 14px', lineHeight: 1.55 }}>
        Ten ads this campaign should be running and is not. The expert reads the campaign&apos;s own hook, audience and
        week of figures, and the competitor ads you have collected, then says what it is not saying — and what each idea
        could buy at this campaign&apos;s own daily budget.
      </p>

      {campaigns.length > 1 ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
          {campaigns.slice(0, 12).map((c) => (
            <button
              key={c.id}
              onClick={() => choose(c.id)}
              style={{
                ...glass,
                borderRadius: 999,
                padding: '6px 12px',
                fontSize: 12.5,
                fontWeight: 700,
                cursor: 'pointer',
                color: c.id === picked ? '#fff' : colors.text,
                backgroundColor: c.id === picked ? colors.primary : undefined,
              }}
            >
              {c.name}
            </button>
          ))}
        </div>
      ) : null}

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <Button onClick={() => void load(picked, Boolean(showing))} disabled={busy || !picked}>
          {busy ? 'Reading the campaign…' : showing ? 'Think of ten more' : 'Give me ten ideas'}
        </Button>
        {busy ? (
          <span style={{ fontSize: 12.5, color: colors.muted }}>
            It reads the campaign, the account and your competitor ads — about a minute.
          </span>
        ) : null}
      </div>

      {note ? <p style={{ fontSize: 12.5, color: colors.danger, margin: '12px 0 0' }}>{note}</p> : null}
      {busy && !showing ? <div style={{ marginTop: 14 }}><SkeletonRows rows={3} h={72} label="Working out ideas" /></div> : null}

      {showing ? (
        <>
          <p style={{ fontSize: 12, color: colors.muted, margin: '14px 0 0' }}>
            {showing.ideas.length} ideas for <strong>{showing.campaignName}</strong>
            {showing.seenCompetitorAds
              ? ` · checked against ${showing.seenCompetitorAds} competitor ad${showing.seenCompetitorAds === 1 ? '' : 's'} on file`
              : ' · no competitor ads on file yet'}
          </p>
          {!showing.seenCompetitorAds ? (
            <p style={{ fontSize: 12, color: colors.warn, margin: '6px 0 0' }}>
              Nothing is claimed about the competition here. Add a rival&apos;s live ads on Research and ask again, and
              each idea will say whether they already run it.
            </p>
          ) : null}
          <div style={{ display: 'grid', gap: 12, marginTop: 14 }}>
            {showing.ideas.map((idea) => (
              <IdeaRow
                key={idea.n}
                idea={idea}
                campaignName={showing.campaignName}
                network={campaign?.network}
                onDone={onDone}
                onError={onError}
              />
            ))}
          </div>
        </>
      ) : null}
    </Card>
  );
}

function IdeaRow({
  idea,
  campaignName,
  network,
  onDone,
  onError,
}: {
  idea: CampaignIdea;
  campaignName: string;
  network?: AdCampaignDoc['network'];
  onDone: (note: string) => void;
  onError: (note: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState(false);
  const n = idea.numbers;
  // X campaigns are made on their own page (`adminXAds`), not through the draft
  // call — so the button is honest about it rather than drafting a Meta ad.
  const draftable = network !== 'x';

  async function makeIt() {
    setBusy(true);
    try {
      await adsApi.draft({
        brief: `${idea.brief}\n\nThis is idea ${idea.n} for the campaign “${campaignName}”. Hook: "${idea.hook}". Angle: ${
          idea.angle || 'as written'
        }. Format: ${idea.format}.`,
        ...(network === 'youtube' || network === 'tiktok' ? { network } : {}),
      });
      setMade(true);
      onDone('The ad is being drawn — it appears above, waiting for your yes.');
    } catch (e) {
      onError(e instanceof Error ? e.message : 'The ad could not be drafted.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ ...glass, borderRadius: 12, padding: 14 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12, fontWeight: 800, color: colors.muted }}>{idea.n}</span>
        <strong style={{ fontSize: 14, flex: 1 }}>{idea.title}</strong>
        <Pill text={FORMAT_WORD[idea.format]} />
        {idea.angle ? <Pill text={idea.angle} /> : null}
      </div>

      <p style={{ fontSize: 14, fontWeight: 700, margin: '10px 0 0' }}>&ldquo;{idea.hook}&rdquo;</p>
      {idea.audience ? (
        <p style={{ fontSize: 12.5, color: colors.muted, margin: '6px 0 0' }}>Who sees it: {idea.audience}</p>
      ) : null}
      {idea.why ? <p style={{ fontSize: 12.5, margin: '8px 0 0', lineHeight: 1.55 }}>{idea.why}</p> : null}
      {idea.benefit ? (
        <p style={{ fontSize: 12.5, margin: '6px 0 0', lineHeight: 1.55, color: colors.muted }}>{idea.benefit}</p>
      ) : null}

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 12 }}>
        <Num label="A day buys" value={`${n.reachPerDay.toLocaleString('en-PK')} people`} />
        <Num label={n.resultLabel} value={`about ${n.resultsPerDay.toLocaleString('en-PK')} a day`} />
        <Num
          label="Each one"
          value={
            n.campaignCostPerResult
              ? `${money(n.costPerResult, n.currency)} · this campaign pays ${money(n.campaignCostPerResult, n.currency)}`
              : money(n.costPerResult, n.currency)
          }
        />
      </div>
      <p style={{ fontSize: 11, color: colors.muted, margin: '8px 0 0' }}>
        At {money(n.dailyBudget, n.currency)} a day, by {n.basis === 'own' ? 'this account’s own figures' : 'what Pakistan typically pays'}.
        What an idea actually earns depends on the creative.
      </p>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
        {draftable ? (
          <Button variant="secondary" onClick={() => void makeIt()} disabled={busy || made}>
            {made ? 'Being drawn' : busy ? 'Drawing it…' : 'Make this ad'}
          </Button>
        ) : (
          <span style={{ fontSize: 11.5, color: colors.muted }}>Build this one on the X campaign card above.</span>
        )}
        <span style={{ fontSize: 11.5, color: idea.competitors.running ? colors.warn : colors.muted }}>
          {idea.competitors.seen === 0
            ? 'No competitor ads on file — nothing is claimed either way.'
            : idea.competitors.running
              ? `${idea.competitors.examples.join(', ') || 'A competitor'} already runs this angle.`
              : `None of the ${idea.competitors.seen} competitor ads on file run this angle.`}
        </span>
      </div>
    </div>
  );
}

function Pill({ text }: { text: string }) {
  return (
    <span
      style={{
        fontSize: 11,
        fontWeight: 700,
        padding: '2px 8px',
        borderRadius: 999,
        border: `1px solid ${colors.border}`,
        color: colors.muted,
      }}
    >
      {text}
    </span>
  );
}

function Num({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div style={{ fontSize: 10.5, fontWeight: 800, color: colors.muted, textTransform: 'uppercase' }}>{label}</div>
      <div style={{ fontSize: 12.5, fontWeight: 700, marginTop: 2 }}>{value}</div>
    </div>
  );
}
