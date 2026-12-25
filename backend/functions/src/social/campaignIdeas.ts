/**
 * Ten ads this campaign should be running and is not.
 *
 * The ads desk already plans campaigns and reads them afterwards. What it never
 * did was look at one that is live and say what *else* it could be saying — the
 * angle it has not tried, the audience it is not talking to, the offer nobody
 * in its market is advertising. That is this file.
 *
 * Nothing here is a guess dressed as a number:
 *
 * - **What the campaign is already doing** comes from its own document: its
 *   plan, its targeting, its week and its verdict as the sync judged it. An
 *   idea that repeats what it already runs is the one thing the owner cannot
 *   use, so the model is shown all of it and told so.
 * - **What the competition runs** comes from the ads actually on file
 *   (`competitorAds`, pasted by the owner or fetched from the Ad Library) and
 *   is matched here, in code, against each idea's own words. With no ads on
 *   file the answer is "we have not read any", never "nobody does this".
 * - **What it could pay** is arithmetic over the campaign's own daily budget
 *   and the yardstick in `adsExpert.ts` — this account's own medians once it
 *   has them, Pakistan's typical figures until then. The model writes why an
 *   idea might work; it never writes the figures.
 *
 * An idea is not a note: each one carries the brief that makes it, so "Make
 * this ad" goes straight to `adminDraftAd` and comes back as a real draft the
 * owner approves.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import { z } from 'zod';

import { requireAuth } from '../lib/guards';
import { rateLimit } from '../lib/ratelimit';
import { adsConfig, adsPerson, adsSystem, benchmarksNow, type AdsConfig } from './ads';
import {
  AD_OBJECTIVES,
  META_OBJECTIVE,
  money,
  type AdMetrics,
  type AdObjective,
  type Benchmarks,
  type Verdict,
} from './adsExpert';
import { byStrength, competitorAdsRef, type CompetitorAd } from './competitorAds';
import { brandName } from './crew';
import { activeEngine, generateJson, modelReady } from './engine';
import { getSocialSettings } from './settings';
import { deskCall, sdb } from './workspace';

/** How many the owner asked for, and the only number this feature promises. */
export const IDEA_COUNT = 10;

/** Ideas older than this are stale: the campaign's own numbers have moved on. */
export const IDEAS_FRESH_MS = 7 * 86_400_000;

export type IdeaFormat = 'image' | 'video' | 'carousel';
const FORMATS: IdeaFormat[] = ['image', 'video', 'carousel'];

/** What this idea would buy at the campaign's own budget, by the yardstick. All arithmetic, no model. */
export interface IdeaNumbers {
  currency: string;
  dailyBudget: number;
  /** People a day at the yardstick CPM. */
  reachPerDay: number;
  /** The objective's own result a day — link clicks, people reached, engagements. */
  resultsPerDay: number;
  /** What one of those costs by the yardstick. */
  costPerResult: number;
  /** What this campaign actually pays for one today, or null before it has a week. */
  campaignCostPerResult: number | null;
  /** What `resultLabel` the figures are counting. */
  resultLabel: string;
  /** Where the yardstick came from. */
  basis: Benchmarks['source'];
}

/** Whether the competition is already doing this, out of the ads we have actually read. */
export interface IdeaCompetitors {
  /** Competitor ads on file whose own words carry this idea's angle. */
  running: number;
  /** Up to two of them, named, so the owner can check the claim. */
  examples: string[];
  /** How many competitor ads were on file at all. 0 means we cannot say either way. */
  seen: number;
}

export interface CampaignIdea {
  n: number;
  title: string;
  hook: string;
  angle: string;
  format: IdeaFormat;
  audience: string;
  /** Why this campaign is not already saying it. */
  why: string;
  /** What it could do for the business, in the owner's terms. */
  benefit: string;
  /** Ready for `adminDraftAd`: the campaign this came from, the angle, the audience and the offer. */
  brief: string;
  competitors: IdeaCompetitors;
  numbers: IdeaNumbers;
}

/** `adCampaignIdeas/{campaignId}` — the ideas for one campaign, as last worked out. */
export interface CampaignIdeasDoc {
  atMs: number;
  campaignId: string;
  campaignName: string;
  engine: string;
  /** Competitor ads on file when these were written. */
  seenCompetitorAds: number;
  ideas: CampaignIdea[];
}

export const ideasRef = (campaignId: string) => sdb.doc(`adCampaignIdeas/${campaignId}`);

/** The campaign as the sync left it — everything an idea has to be different from. */
interface CampaignRead {
  id: string;
  name?: string;
  objectiveKind?: AdObjective;
  status?: string;
  effectiveStatus?: string;
  dailyBudget?: number | null;
  week?: AdMetrics;
  lifetime?: AdMetrics;
  verdict?: Verdict | null;
  targeting?: { cities?: string[]; interests?: string[] };
  plan?: { hook?: string; lines?: string[]; audience?: string; primaryText?: string; headline?: string; format?: string };
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * What a day of this campaign's budget buys an idea, by the yardstick.
 *
 * The result a campaign is paid for depends on its objective — traffic buys
 * link clicks, awareness buys people, engagement buys engagements — so the
 * price per result comes from the band that objective is actually bid in.
 * Pure.
 */
export function ideaNumbers(params: {
  objective: AdObjective;
  dailyBudget: number;
  bench: Benchmarks;
  currency: string;
  week?: AdMetrics;
}): IdeaNumbers {
  const { bench, dailyBudget } = params;
  const reachPerDay = bench.cpm.typical > 0 ? Math.round((dailyBudget / bench.cpm.typical) * 1000) : 0;
  const per =
    params.objective === 'traffic'
      ? bench.cpc.typical
      : params.objective === 'engagement'
        ? bench.cpe.typical
        : bench.cpm.typical / 1000;
  const resultsPerDay = per > 0 ? Math.round(dailyBudget / per) : 0;
  // A week with no results priced nothing: null says "we do not know yet" rather than Rs 0.
  const actual = params.week && params.week.results > 0 ? round(params.week.costPerResult) : null;
  return {
    currency: params.currency,
    dailyBudget,
    reachPerDay,
    resultsPerDay,
    costPerResult: round(per),
    campaignCostPerResult: actual,
    resultLabel: META_OBJECTIVE[params.objective].resultLabel,
    basis: bench.source,
  };
}

/** Words that say nothing about an angle, so a shared "the" never counts as a match. */
const STOP = new Set([
  'the', 'and', 'for', 'with', 'you', 'your', 'our', 'from', 'that', 'this', 'what', 'who', 'why', 'how', 'all',
  'new', 'now', 'get', 'off', 'per', 'are', 'not', 'but', 'has', 'have', 'can', 'will', 'more', 'best', 'free',
  'buy', 'sale', 'shop', 'today', 'only', 'just', 'one', 'two', 'ad', 'ads', 'price', 'offer', 'social', 'proof',
]);

const words = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));

/**
 * Whether the competition already runs this angle, judged only on ads we have
 * actually read.
 *
 * The test is deliberately blunt: two or more of the idea's own meaningful
 * words appearing in one competitor ad's angle, hook or lesson. An angle is a
 * short phrase, so one shared word is a coincidence and two is a pattern. Pure
 * — and over `ads` alone, which is why `seen` travels with the answer: nobody
 * can say what the competition is *not* doing, only what the ads on file show.
 */
export function competitorsRunning(idea: { angle: string; hook: string }, ads: CompetitorAd[]): IdeaCompetitors {
  const mine = new Set(words(`${idea.angle} ${idea.hook}`));
  const hits = ads.filter((a) => {
    const theirs = new Set(words(`${a.angle} ${a.hook} ${a.lesson} ${a.offer}`));
    let shared = 0;
    for (const w of mine) if (theirs.has(w) && ++shared >= 2) return true;
    return false;
  });
  return {
    running: hits.length,
    examples: [...new Set(hits.map((a) => a.competitor))].slice(0, 2),
    seen: ads.length,
  };
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * The model's answer as ideas, or as few as it actually gave. Pure.
 *
 * An idea with no hook is not an idea, so it is dropped rather than padded out
 * with an invented one: nine real ideas beat ten with a blank in the middle.
 */
export function normaliseIdeas(
  raw: unknown,
  make: (idea: { angle: string; hook: string }) => IdeaCompetitors,
  numbers: IdeaNumbers,
  campaignName: string,
): CampaignIdea[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: CampaignIdea[] = [];
  for (const item of list) {
    const r = (item ?? {}) as Record<string, unknown>;
    const hook = str(r.hook, 160);
    if (!hook) continue;
    const angle = str(r.angle, 90);
    const format = FORMATS.includes(r.format as IdeaFormat) ? (r.format as IdeaFormat) : 'image';
    const audience = str(r.audience, 200);
    const title = str(r.title, 90) || hook.slice(0, 60);
    const idea: CampaignIdea = {
      n: out.length + 1,
      title,
      hook,
      angle,
      format,
      audience,
      why: str(r.why, 400),
      benefit: str(r.benefit, 400),
      brief:
        str(r.brief, 900) ||
        `A ${format} ad for ${campaignName}. Hook: "${hook}". Angle: ${angle || 'as written'}. Who it talks to: ${
          audience || 'the same people as the campaign'
        }.`,
      competitors: make({ angle, hook }),
      numbers,
    };
    out.push(idea);
    if (out.length === IDEA_COUNT) break;
  }
  return out;
}

/** What the campaign is already doing, in the words the model has to read before it may suggest anything. */
function campaignBlock(c: CampaignRead, cfg: AdsConfig): string {
  const m = (n: number) => money(n, cfg.currency);
  const week = c.week;
  const lines = [
    `THE CAMPAIGN AS IT RUNS TODAY — every idea must be something this is NOT already doing:`,
    `- Name: ${c.name ?? c.id}`,
    `- What it is paid for: ${c.objectiveKind ?? 'unknown'} (${
      c.objectiveKind ? META_OBJECTIVE[c.objectiveKind].resultLabel : 'unknown'
    })`,
    `- State: ${c.effectiveStatus ?? c.status ?? 'unknown'}${
      c.dailyBudget ? `, ${m(c.dailyBudget)} a day` : ', no daily budget on the campaign'
    }`,
    c.targeting?.cities?.length ? `- Where: ${c.targeting.cities.join(', ')}` : '',
    c.targeting?.interests?.length ? `- Interests it buys: ${c.targeting.interests.join(', ')}` : '',
    c.plan?.hook ? `- The hook it already uses: "${c.plan.hook}"` : '',
    c.plan?.lines?.length ? `- The lines already on the creative: ${c.plan.lines.map((l) => `"${l}"`).join(', ')}` : '',
    c.plan?.audience ? `- Who the plan says it talks to: ${c.plan.audience}` : '',
    c.plan?.primaryText ? `- Its primary text: "${c.plan.primaryText.slice(0, 300)}"` : '',
    week
      ? `- Last week: ${m(week.spend)} spent, ${week.impressions.toLocaleString('en-US')} impressions, ${
          week.results
        } results at ${m(week.costPerResult)} each, CTR ${week.ctr.toFixed(2)}%, CPC ${m(week.cpc)}, frequency ${week.frequency.toFixed(
          1,
        )}`
      : '- No week of figures yet.',
    c.verdict ? `- How the desk reads it: ${c.verdict.grade} — ${c.verdict.headline}` : '',
    c.verdict?.reasons?.length ? `- Why: ${c.verdict.reasons.join('; ')}` : '',
  ];
  return lines.filter(Boolean).join('\n');
}

/** The rest of the account, so an idea is not a campaign the owner is already running next door. */
async function otherCampaignsBlock(exceptId: string): Promise<string> {
  const snap = await sdb.collection('socialAds').limit(30).get();
  const rows = snap.docs
    .filter((d) => d.id !== exceptId)
    .map((d) => d.data() as CampaignRead)
    .slice(0, 10)
    .map((c) => `- ${c.name ?? 'unnamed'} (${c.objectiveKind ?? '?'})${c.plan?.hook ? `: "${c.plan.hook}"` : ''}`);
  return rows.length
    ? `THE ACCOUNT'S OTHER CAMPAIGNS — do not suggest one of these again:\n${rows.join('\n')}`
    : '';
}

/** The competition's ads as the owner's own file holds them, strongest first. */
function competitorBlock(ads: CompetitorAd[]): string {
  if (!ads.length) {
    return `WE HAVE READ NO COMPETITOR ADS for this business. Say nothing about what the competition does or does not run.`;
  }
  return `COMPETITOR ADS ON FILE — ${ads.length} of them, strongest first. These are the only ads we have read, so an angle missing from this list is one we have not seen, not one nobody runs:\n${ads
    .map(
      (a) =>
        `- ${a.competitor}: hook "${a.hook}"${a.angle ? `, angle ${a.angle}` : ''}${
          a.daysRunning !== null ? `, running ${a.daysRunning} days` : ''
        }${a.offer ? `, offer: ${a.offer}` : ''}`,
    )
    .join('\n')}`;
}

const SHAPE = `{
  "ideas": [
    {
      "title": "a short name for the idea, under 8 words",
      "hook": "the opening words of the ad itself, 3–9 words, the thing that stops the scroll",
      "angle": "the angle in a short phrase — price, fear of missing out, social proof, convenience, a worry answered, a season",
      "format": "image | video | carousel",
      "audience": "who this one talks to, and how they differ from who the campaign talks to now",
      "why": "two sentences: why this campaign is not already saying it, tied to its own figures or its own creative",
      "benefit": "two sentences in the owner's terms: what this could do for the business, and what would have to be true for it to work",
      "brief": "4–6 sentences a media buyer could run from with no further questions: the offer, the hook, who sees it, what the creative shows, and what the ad asks for"
    }
  ]
}`;

/** The job, written once: what makes an idea worth the owner's time. */
const TASK = `The owner is looking at one campaign that is already running. Give them ${IDEA_COUNT} ADS THIS CAMPAIGN SHOULD BE RUNNING AND IS NOT.

The bar for each idea:
- It must be different from what this campaign already runs and from every other campaign in the account. A reworded hook is not an idea.
- It must be runnable on this budget, in this market, this week — not a brand campaign that needs a film crew.
- Prefer an angle the competition is not already running, where the ads on file tell you what they run. Where we have read no competitor ads, do not claim anything about them.
- Say plainly what would have to be true for it to pay. An idea whose honest answer is "this only works if they can deliver in a day" is more useful than one that promises.
- Never a number of your own: no CPM, no reach, no cost per click, no percentage uplift. The figures are worked out from the account's own budget and yardstick after you answer, and a figure you invent would contradict them.
- Meta's policy holds: never assert a personal attribute, no income claims, no before/after, nothing sensational, no competitor named in the ad itself.

Reply with ONE JSON object and nothing else.`;

/** Work out ten ideas for one campaign. Throws when there is no model to think with. */
async function thinkUpIdeas(campaign: CampaignRead): Promise<CampaignIdeasDoc> {
  if (!modelReady()) {
    throw new HttpsError(
      'failed-precondition',
      'Campaign ideas need the desk’s writing model, and none is configured. Add a model key in Set up, then ask again.',
    );
  }
  const [cfg, settings] = await Promise.all([adsConfig(), getSocialSettings()]);
  const bench = await benchmarksNow(cfg);
  if (!bench) {
    throw new HttpsError(
      'failed-precondition',
      `There is no cost yardstick for ${cfg.currency} yet, so what an idea could buy cannot be worked out. Run a campaign or two first.`,
    );
  }
  const snap = await competitorAdsRef().orderBy('atMs', 'desc').limit(60).get();
  const ads = snap.docs.map((d) => d.data() as CompetitorAd).sort(byStrength);

  const objective = campaign.objectiveKind ?? 'traffic';
  // A campaign with its budget at ad-set level reads null here; the owner's own
  // limit is the honest stand-in. With neither there is no money to reason
  // about, and an idea priced at nothing would be a made-up number.
  const dailyBudget = campaign.dailyBudget || cfg.dailyCap;
  if (!dailyBudget) {
    throw new HttpsError(
      'failed-precondition',
      'Set the daily limit on this page first — what an idea could buy is worked out from what a day of this campaign costs.',
    );
  }
  const numbers = ideaNumbers({
    objective: AD_OBJECTIVES.includes(objective) ? objective : 'traffic',
    dailyBudget,
    bench,
    currency: cfg.currency,
    week: campaign.week,
  });

  const prompt = [
    campaignBlock(campaign, cfg),
    await otherCampaignsBlock(campaign.id),
    competitorBlock(ads.slice(0, 12)),
    `WHAT THINGS COST HERE (${bench.source === 'own' ? 'this account’s own medians' : 'typical for Pakistan'}), in ${
      cfg.currency
    }: CPM ${bench.cpm.low}–${bench.cpm.high}, CPC ${bench.cpc.low}–${bench.cpc.high}, link CTR ${bench.ctr.low}–${
      bench.ctr.high
    }%. Ads send people to ${cfg.link || 'the brand’s own site'}.`,
    TASK,
    `Answer in this shape:\n${SHAPE}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const { data } = await generateJson<{ ideas?: unknown }>({
    model: settings.textModel,
    system: [adsSystem(await adsPerson(), settings), `You are looking at ONE of ${brandName()}'s live campaigns.`].join('\n\n'),
    what: 'Campaign ideas',
    prompt,
  });

  const ideas = normaliseIdeas(data.ideas, (idea) => competitorsRunning(idea, ads), numbers, campaign.name ?? campaign.id);
  if (!ideas.length) {
    throw new HttpsError('unavailable', 'The expert answered with nothing usable. Try again in a minute.');
  }
  return {
    atMs: Date.now(),
    campaignId: campaign.id,
    campaignName: campaign.name ?? campaign.id,
    engine: activeEngine(),
    seenCompetitorAds: ads.length,
    ideas,
  };
}

/**
 * Ten ideas for one campaign: the ones already worked out, or a fresh set.
 *
 * Kept rather than re-asked: a model call a page view would cost the owner
 * money for an answer that has not changed. `refresh` asks for a new set, and
 * anything older than a week is replaced on its own, because the campaign's own
 * figures have moved by then.
 */
export const adsCampaignIdeas = deskCall('ads', { asks: 0.03, timeoutSeconds: 300, memory: '1GiB' }, async (req) => {
  const parsed = z
    .object({ campaignId: z.string().trim().regex(/^[\w.-]{1,120}$/), refresh: z.boolean().optional() })
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Which campaign? Open one and ask again.');
  const { campaignId, refresh } = parsed.data;

  const snap = await sdb.doc(`socialAds/${campaignId}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'That campaign is not in this account.');
  const campaign = { ...(snap.data() as CampaignRead), id: campaignId };

  const kept = (await ideasRef(campaignId).get()).data() as CampaignIdeasDoc | undefined;
  if (kept?.ideas?.length && !refresh && Date.now() - kept.atMs < IDEAS_FRESH_MS) {
    return { ok: true, fresh: false, ideas: kept };
  }

  // The model call is the cost, so the limit is on asking for a new set.
  await rateLimit(requireAuth(req).uid, 'campaignIdeas', 20, 3600);
  try {
    const made = await thinkUpIdeas(campaign);
    await ideasRef(campaignId).set(made);
    return { ok: true, fresh: true, ideas: made };
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    logger.warn('ads: campaign ideas failed', { campaignId, error: (e as Error).message });
    throw new HttpsError('unavailable', `The ideas could not be worked out: ${(e as Error).message}`);
  }
});
