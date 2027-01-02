/**
 * Vexa's own desk, for her browser agent: what is on it now, and the work she can start there.
 *
 * It is the desk the phone app and the console show, read from the same documents, so a reel asked for in the browser
 * is on the phone a moment later. Nothing is done here: a task comes out as one of the desk's own callables, which the
 * extension calls as the signed-in person, with every check it already carries. Whether a task waits for the person's
 * yes is written beside it here, and never left to the model.
 */
import { z } from 'zod';

import { dayKey, inWords } from '../analytics';
import { getSales, mailboxPassword, SALES_LEADS, type LeadDoc } from '../sales';
import { adsConfig, type AdDraftDoc, type AdsConfig, type DummyCampaign } from '../social/ads';
import { AD_OBJECTIVES, peopleOf } from '../social/adsExpert';
import type { BoosterHit } from '../social/booster';
import type { CampaignIdeasDoc } from '../social/campaignIdeas';
import { latestPageRead, type PageRead, type RankedPost } from '../social/insights';
import { captionFor } from '../social/manager';
import { goesOutAtMs, isAhead, refusals } from '../social/pipeline';
import type { ProductHuntDoc } from '../social/productHunt';
import { youtubeLink } from '../social/reference';
import { getSocialSettings } from '../social/settings';
import type { StoreDoc } from '../social/store';
import { FORMATS, PLATFORMS, WORKING_STATUSES, type Platform, type SocialAccount, type SocialComment, type SocialPost, type SocialSettings } from '../social/types';
import type { ViralStudy } from '../social/viralStudy';
import { sdb } from '../social/workspace';

/** `socialAds/{id}`, the fields a sentence about a campaign needs. */
type Campaign = {
  id: string;
  name?: string;
  status?: string;
  effectiveStatus?: string;
  dailyBudget?: number | null;
  week?: { spend?: number; results?: number };
  verdict?: { headline?: string } | null;
};

export interface Desk {
  accounts: Pick<SocialAccount, 'platform' | 'displayName' | 'status'>[];
  posts: SocialPost[];
  measured: PageRead | null;
  comments: SocialComment[];
  ads: Campaign[];
  drafts: AdDraftDoc[];
  /** Where the ads are paid from, and the most they may spend. */
  adAccount: Pick<AdsConfig, 'adAccountId' | 'currency' | 'dailyCap' | 'maxDays' | 'goals'>;
  store: StoreDoc | null;
  /** What they taught the team ("Make me Learn" in the phone app), and how far it works by itself. */
  team: Pick<SocialSettings, 'crewInstructions' | 'enabled' | 'runHour' | 'autoPublish' | 'dailyStory' | 'engagementEnabled' | 'autoReply'>;
  /** Emails to buyers that wait for their yes: a first one, or the answer to somebody who wrote back. */
  leads: (LeadDoc & { id: string })[];
  /** `ready`: there is a mailbox to send them from. `direct`: they chose once that emails go out without a yes. */
  mail: { ready: boolean; direct: boolean };
  /** This week's newest of each. */
  hunt: ProductHuntDoc | null;
  learned: ViralStudy | null;
  test: DummyCampaign | null;
  ideas: CampaignIdeasDoc | null;
  people: { ask: string; hits: BoosterHit[]; atMs: number } | null;
}

export async function readDesk(): Promise<Desk> {
  const newest = async <T>(path: string, by: string, n: number) =>
    (await sdb.collection(path).orderBy(by, 'desc').limit(n).get()).docs.map((d) => ({ ...d.data(), id: d.id }) as T);
  // An older one is read on its own page: every request would pay for carrying it along.
  const thisWeek = async <T extends { atMs: number }>(path: string) => {
    const [doc] = await newest<T>(path, 'atMs', 1);
    return doc && doc.atMs > Date.now() - 7 * 86_400_000 ? doc : null;
  };
  const [accounts, posts, comments, ads, drafts, adAccount, store, team, leads, sales, password, hunt, learned, test, ideas, people, measured] = await Promise.all([
    sdb.collection('socialAccounts').get(),
    newest<SocialPost>('socialPosts', 'date', 25),
    newest<SocialComment>('socialComments', 'createdAtMs', 15),
    sdb.collection('socialAds').limit(15).get(),
    newest<AdDraftDoc>('adDrafts', 'atMs', 4),
    adsConfig(),
    sdb.doc('system/store').get(),
    getSocialSettings(),
    sdb.collection(SALES_LEADS).where('status', 'in', ['drafted', 'replied']).limit(30).get(),
    getSales(),
    mailboxPassword().catch(() => null),
    thisWeek<ProductHuntDoc>('productHunts'),
    thisWeek<ViralStudy>('viralReels'),
    thisWeek<DummyCampaign>('researchTests'),
    thisWeek<CampaignIdeasDoc>('adCampaignIdeas'),
    thisWeek<NonNullable<Desk['people']>>('boosterSearches'),
    latestPageRead(),
  ]);
  // What waits for the person first, as the phone app lists it.
  const rank = (p: SocialPost) => (p.status === 'awaiting_approval' ? 0 : p.status === 'published' ? 2 : 1);
  return {
    accounts: accounts.docs.map((d) => d.data() as SocialAccount).filter((a) => a.status !== 'disconnected'),
    posts: posts.sort((a, b) => rank(a) - rank(b)).slice(0, 12),
    measured,
    comments: comments.filter((c) => c.status !== 'replied' && c.status !== 'ignored').slice(0, 8),
    ads: ads.docs.map((d) => ({ ...d.data(), id: d.id }) as Campaign).filter((c) => c.status !== 'ARCHIVED').slice(0, 8),
    drafts,
    adAccount,
    store: (store.data() as StoreDoc | undefined) ?? null,
    team,
    // Who wrote back comes first.
    leads: leads.docs
      .map((d) => ({ ...(d.data() as LeadDoc), id: d.id }))
      .filter((l) => l.email && emailOf(l) && !l.answeredAtMs)
      .sort((a, b) => Number(b.status === 'replied') - Number(a.status === 'replied'))
      .slice(0, 5),
    mail: { ready: sales.mode === 'mailbox' && Boolean(sales.smtp && password), direct: sales.sendMode === 'direct' },
    hunt,
    learned,
    test,
    ideas,
    people,
  };
}

/** The email that waits: the answer to who wrote back, or the first one. */
const emailOf = (l: LeadDoc) => (l.status === 'replied' ? l.replyDraft : l.draft);
/** Their rules, one a line. */
const rulesOf = (d: Desk) => d.team.crewInstructions.split('\n').map((r) => r.trim()).filter(Boolean);
const RULES_MAX = 4000;

const list = (title: string, rows: string[]) => `${title}: ${rows.length ? `\n${rows.map((r, i) => `${i + 1}. ${r}`).join('\n')}` : 'none'}`;
const short = (s: unknown, max = 120) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const titleOf = (p: SocialPost) => short(p.script?.hook || p.caption || p.angle, 90) || p.format;
/** What will stand under it on each of these networks, said once where they get the same. */
const wordsOn = (p: SocialPost, targets: Platform[]) => {
  const words = targets.map((t) => captionFor(t, p.caption ?? '', p.captions));
  return new Set(words).size < 2 ? (words[0] ?? '') : targets.map((t, i) => `${t}: ${words[i]}`).join('\n\n');
};
/** Booked for later: approving it now does not send it now. */
const later = (p: SocialPost) => (p.publishAtMs ? p.publishAtMs > Date.now() : isAhead(p.date));
const live = (c: Campaign) => (c.effectiveStatus ?? c.status) === 'ACTIVE';
/** Every new comment gets its answer in public as soon as it is read. A new customer starts that way. */
const answers = (d: Desk) => d.team.engagementEnabled && d.team.autoReply;

/** A hunt as somebody deciding what to sell needs it: only what a page said, and what nobody could find out. */
function huntText(h: ProductHuntDoc): string {
  const rows = h.products.slice(0, 5).map((p, i) => {
    const { retail, cost, rating, reviews } = p.signals;
    const from = p.vendors.find((v) => v.supply) ?? p.vendors[0];
    return [
      `${i + 1}. "${short(p.name, 80)}"`,
      retail === null ? 'selling price not found' : `sells for ${retail} ${h.currency}`,
      cost === null ? 'wholesale price not found' : `costs a seller ${cost} ${h.currency}`,
      ...(reviews === null ? [] : [`${rating} stars from ${reviews} ratings`]),
      `score ${p.score.score} on ${p.score.known} of 4 checks`,
      ...(from ? [`buy from ${short(from.name, 50)}${from.city ? ` in ${short(from.city, 30)}` : ''}: ${from.url}`] : []),
      ...(p.risks[0] ? [`risk: ${short(p.risks[0], 100)}`] : []),
    ].join(', ');
  });
  return `PRODUCT HUNT of ${new Date(h.atMs + 5 * 3_600_000).toISOString().slice(0, 10)}, ${short(h.ask || h.category, 100)}, in ${h.country}:\n${rows.join('\n')}`;
}

/** What came of work she started, a paragraph each and nothing for what was not done this week. */
function found({ learned, test, ideas, people }: Desk): string[] {
  const r = learned?.read;
  const f = test?.forecast;
  return [
    r ? `LEARNED from the video ${learned.url}: ${short(r.summary, 160)}. It opens with: ${short(r.hook, 200)}. It holds them because: ${short(r.whyItWorks[0], 160)}. Your team's own version: ${short(r.ourVersion, 300)}` : '',
    test
      ? `AD TEST of "${short(test.brief, 100)}", on made-up people, with nothing spent: ${test.pretest ? `${Math.round(test.pretest.score * 100)}% would act on it, verdict ${test.pretest.verdict}${test.pretest.objections.length ? `, what holds them back: ${short(test.pretest.objections.join('; '), 240)}` : ''}` : 'nobody could be asked this time'}${f ? `; ${f.spend} ${test.currency} would buy about ${f.results.join(' to ')} ${f.label}` : ''}`
      : '',
    ideas ? list(`AD IDEAS for "${short(ideas.campaignName, 60)}"`, ideas.ideas.slice(0, 5).map((i) => `${short(i.title, 60)}: "${short(i.hook, 100)}", ${i.format}, for ${short(i.audience, 60)}`)) : '',
    people
      ? list(`PEOPLE for "${short(people.ask, 100)}"`, people.hits.slice(0, 4).map(({ person: p, warmth, opener }) => `${short(p.name, 50)}${p.title ? `, ${short(p.title, 50)}` : ''}${p.company ? ` at ${short(p.company, 50)}` : ''}, ${warmth === 'yours' ? 'they know them' : 'a stranger'}: ${p.url}${opener ? `; first message: "${short(opener, 200)}"` : ''}`))
      : '',
  ].filter(Boolean);
}

/** Without a number: those are what a task points at, and these posts are on Instagram, not in the list above. */
const howItDid = (p: RankedPost) => `\n- "${short(p.hook, 80)}", posted ${dayKey(p.postedAtMs)}: reached ${p.reach}, sent on ${p.sends} times, saved ${p.saves} times, ${p.likes ?? 'unknown'} likes, ${p.comments} comments`;
/**
 * Asked for the best post of the week without these, she named one that nobody had measured (27 Dec 2026). Given only the
 * best, she named one of those as the weakest (2 Jan 2027).
 */
const measuredText = (m: PageRead | null) =>
  m?.best.length
    ? `HOW POSTS DID on Instagram, best first of the last ${m.sampled}, read ${m.date}; one usually reaches ${m.medianReach} people:${m.best.slice(0, 5).map(howItDid).join('')}\nTHE WEAKEST of those ${m.sampled}, weakest first:${m.worst.slice(0, 3).map(howItDid).join('')}`
    : 'HOW POSTS DID: not known. "Read it now" at https://velocityrides.app/dashboard/social/performance measures them, once Instagram is connected and three posts are out';

/** The desk in a few lines, with or without its comments. The numbers are what a task points at. Pure. */
export function deskText(d: Desk, comments = true): string {
  const status = (p: SocialPost) =>
    p.status === 'awaiting_approval' ? 'ready, waits for their yes'
    : p.status === 'ready' ? (later(p) ? `approved, goes out ${inWords(goesOutAtMs(p, d.team.runHour))}` : 'approved, going out')
    : p.status === 'failed' ? `failed: ${short(refusals(p.results) || p.error, 240)}`
    : p.status === 'partial' ? `posted, but not everywhere: ${short(refusals(p.results), 240)}`
    : WORKING_STATUSES.includes(p.status) ? 'being made' : p.status.replace('_', ' ');
  const sales = d.store?.sales;
  const { adAccountId, currency, dailyCap, maxDays, goals } = d.adAccount;
  const lacking = Object.entries(goals ?? {}).flatMap(([goal, missing]) => (missing ? [`\n- ${goal}: ${missing}`] : []));
  return [
    `ACCOUNTS: ${d.accounts.map((a) => `${a.platform} (${short(a.displayName, 40)}${a.status === 'error' ? ', needs connecting again' : ''})`).join(', ') || 'none connected'}`,
    list(d.posts.some((p) => p.status === 'awaiting_approval') ? 'POSTS' : 'POSTS (none waits for their yes)', d.posts.map((p) => `${p.format}, ${p.date}, ${status(p)}: "${titleOf(p)}" for ${p.targets?.join(', ')}`)),
    measuredText(d.measured),
    ...(comments ? [list('COMMENTS', d.comments.map((c) => `${short(c.authorName, 40)} on ${c.platform}: "${short(c.text, 200)}"${c.draftReply ? `; the team suggests "${short(c.draftReply, 160)}"` : ''}`))] : []),
    `AD ACCOUNT: ${adAccountId && dailyCap ? `connected; all ads together may spend ${dailyCap} ${currency} a day, one ad runs ${maxDays} days at most${lacking.length ? `. Goals that cannot run yet, and what they have to do first:${lacking.join('')}` : ''}` : 'not ready: no ad can be made until they connect it and set the most it may spend a day at https://velocityrides.app/dashboard/social/ads'}`,
    list('ADS', d.ads.map((c) => `"${short(c.name, 60)}", ${live(c) ? 'running' : 'paused'}, ${c.dailyBudget ?? 'no'} ${currency} a day, this week ${Math.round(c.week?.spend ?? 0)} ${currency} spent, ${c.week?.results ?? 0} results${c.verdict?.headline ? `; ${short(c.verdict.headline, 100)}` : ''}`)),
    list('AD DRAFTS', d.drafts.map((a) => `"${short(a.plan.headline, 80)}", for ${a.plan.objective}, shown to ${peopleOf(a.plan.audience)}, ${a.budget} ${a.currency} a day for ${a.plan.days} days; it says: "${short(a.plan.primaryText, 200)}"${a.plan.objective === 'leads' ? `; its form asks for the name, the phone number${(a.plan.ask ?? []).map((q) => `, "${q}"`).join('')}` : ''}${a.budgetNote ? `; ${short(a.budgetNote, 240)}` : ''}`)),
    d.store
      ? `STORE: ${d.store.url}${sales ? `, this week ${sales.week.orders} orders worth ${Math.round(sales.week.revenue)} ${sales.currency}, 30 days ${sales.month.orders} orders worth ${Math.round(sales.month.revenue)} ${sales.currency}` : ''}`
      : 'STORE: none connected',
    list('RULES for the team', rulesOf(d).slice(0, 15).map((r) => short(r, 160))),
    `THE TEAM ${d.team.enabled ? `makes new posts every day${d.team.dailyStory ? ', with a story every day' : ''}` : 'makes posts only when asked'}; what it made ${d.team.autoPublish ? 'goes out without asking them' : 'waits for their yes'}; it answers comments ${answers(d) ? 'without asking them' : 'only on their yes'}`,
    list(
      `EMAILS TO BUYERS that wait for their yes${d.mail.ready ? '' : ' (no mailbox is connected: none can be sent before they do that at https://velocityrides.app/dashboard/social/sales)'}`,
      d.leads.map((l) => `${short(l.name, 60)}${l.status === 'replied' ? ` wrote back "${short(l.reply?.text, 160)}"; the answer` : ''}: "${short(emailOf(l)?.subject, 80)}", ${short(emailOf(l)?.body, 160)}`),
    ),
    d.hunt ? huntText(d.hunt) : 'PRODUCT HUNT: none this week',
    ...found(d),
  ].join('\n');
}

/**
 * What they pay for an ad is no price. Live on 27 Dec 2026 a budget of 500 a day came back in the brief as "commutes starting at
 * Rs 500 a day", and the ad would have promised that to customers. Pure.
 * shortcut: goods that really cost the same sum a day lose their price here; the owner can put it back in the draft.
 */
export const withoutBudget = (text: string, perDay?: number): string =>
  perDay
    ? text
        .replace(
          new RegExp(
            `[,;]?\\s*(?:(?:starting|beginning|from|at|for|only|just|of|with|a|daily|budget)\\s+)*(?:(?:Rs\\.?|PKR|\\$)\\s*)?(?<![\\d.,])${String(perDay).replace(/\B(?=(\d{3})+$)/g, ',?')}\\s*(?:(?:Rs\\.?|PKR|rupees?)\\s*)?(?:(?:(?:a|per|each|every)\\s+|/\\s*)day|daily|roz(?:ana)?)\\b`,
            'gi',
          ),
          '',
        )
        .trim()
    : text;

const n = z.coerce.number().int().min(1).max(99);
const perDay = z.coerce.number().positive().max(10_000_000);
const days = z.coerce.number().int().min(1).max(30);
/** The address of a video, or "page" for the one they have open. */
const video = z.string().trim().max(2000).optional();
const on = z.array(z.enum(PLATFORMS)).min(1).optional();
const desk = z.literal('desk');
/** A task as the model writes it: `n` is a number from `deskText`. */
export const deskTask = z.discriminatedUnion('task', [
  z.object({ do: desk, task: z.literal('make'), kind: z.enum(FORMATS), text: z.string().trim().min(3).max(1500), like: video, on }),
  z.object({ do: desk, task: z.literal('change'), n, text: z.string().trim().min(3).max(2000), part: z.literal('caption').optional().catch(undefined) }),
  z.object({ do: desk, task: z.literal('publish'), n, on }),
  z.object({ do: desk, task: z.literal('turn_down'), n }),
  z.object({ do: desk, task: z.literal('delete'), n }),
  z.object({ do: desk, task: z.literal('reply'), n, text: z.string().trim().min(1).max(500) }),
  z.object({ do: desk, task: z.literal('ad'), text: z.string().trim().min(5).max(2000), goal: z.enum(AD_OBJECTIVES).optional().catch(undefined), perDay: perDay.optional(), days: days.optional() }),
  z.object({ do: desk, task: z.literal('change_ad'), n, text: z.string().trim().min(3).max(600), perDay: perDay.optional(), days: days.optional() }),
  z.object({ do: desk, task: z.literal('start_ad'), n }),
  z.object({ do: desk, task: z.literal('pause_ad'), n }),
  z.object({ do: desk, task: z.literal('resume_ad'), n }),
  z.object({ do: desk, task: z.literal('end_ad'), n }),
  z.object({ do: desk, task: z.literal('budget'), n, perDay }),
  z.object({ do: desk, task: z.literal('test_ad'), text: z.string().trim().min(10).max(2000), perDay: perDay.optional(), days: days.optional() }),
  z.object({ do: desk, task: z.literal('ad_ideas'), n }),
  z.object({ do: desk, task: z.literal('learn'), url: video }),
  z.object({ do: desk, task: z.literal('rule'), text: z.string().trim().min(3).max(500) }),
  z.object({ do: desk, task: z.literal('drop_rule'), n }),
  z.object({ do: desk, task: z.literal('switch'), what: z.enum(['daily_work', 'post_without_asking', 'daily_story']), on: z.boolean() }),
  z.object({ do: desk, task: z.literal('leads'), kind: z.string().trim().min(2).max(80), city: z.string().trim().min(2).max(80) }),
  z.object({ do: desk, task: z.literal('send_lead'), n }),
  z.object({ do: desk, task: z.literal('skip_lead'), n }),
  z.object({ do: desk, task: z.literal('people'), text: z.string().trim().min(8).max(600) }),
  z.object({ do: desk, task: z.literal('refresh'), what: z.enum(['comments', 'ads', 'store']) }),
  z.object({ do: desk, task: z.literal('connect_store'), url: z.string().trim().min(4).max(300) }),
  z.object({ do: desk, task: z.literal('hunt'), text: z.string().trim().min(3).max(400), country: z.string().trim().min(2).max(60).optional() }),
]);

export interface DeskCall {
  do: 'desk';
  /** The desk callable and its data. '' when it cannot be done, and `name` says why. */
  call: string;
  data: Record<string, unknown>;
  /** What it is, for the card on the screen and for her memory of this request. */
  name: string;
  /** The words that go out with it. */
  words: string;
  /** Goes out in public or spends money: the extension makes the call only on the person's yes. */
  ask: boolean;
  /** The video that belongs to it is not on YouTube: the extension plays it there and adds a copy (`takeCopy`). 'page' is the one open now. */
  watch?: string;
}

/**
 * What the server refuses for now (`reference` and own videos in pipeline.ts, BOOSTS_LIVE_POSTS in ads.ts), told to her beside
 * the sentence that asks for it and no other: higher up in her instructions the live model passed over it 6 times of 6, and
 * beside every sentence it turned ordinary work down. All of `asked` has to be there.
 */
const CLOSED: { asked: RegExp[]; told: string }[] = [
  {
    asked: [
      // The address of a video, in the sentence or open on the screen. To learn from it first and then make one is open.
      /^(?!.*(seekh|learn|سیکھ)).*(youtube\.com\/(watch|shorts)|youtu\.be\/|tiktok\.com\/|instagram\.com\/\S*\b(p|reels?|tv)\/|facebook\.com\/\S*(watch|video|reel|share|posts)|fb\.watch\/|\b(x|twitter)\.com\/\S+\/status\/)/is,
      /\b(bana|banw|bna|make|create|copy|clone|recreate|want|need|chah?iye)|بنا|بنو|کاپی|چاہی/i,
      /\b([jw]?(ai|e|a)s[aei]|ta?r(ah|ha|h)|like (this|that|these|it|the)|same|similar|copy|clone|recreate)\b|[جوا]یس[یاے]|طرح|کاپی/i,
    ],
    told: "A reel or post made like somebody else's video is closed for now. When they want that, say so first, then ask whether your team should learn from that video or make one of their own idea. ",
  },
  {
    asked: [
      /\b(boost|promot)(e|ing)? ((this|that|my|our|the|meri|apni)\b[^.,:!?\n]{0,25}\b(post|reel|video|story)\b|(this|it)(?=$|[.,!?]| (with|for|on|now|please|https?:)))|\b(post|reel|video|story|is|isay|usay)( ko)? (boost|promote)|(پوسٹ|ریل|ویڈیو|وڈیو|اس|اسے)( کو)? (بوسٹ|پروموٹ)/i,
    ],
    told: 'Boosting a post that is already out on Instagram or Facebook is closed for now. When they want that, say so first, then offer a new ad with the same message. ',
  },
  {
    asked: [
      /video|reel|clip|ویڈیو|وڈیو|ریل|کلپ/i,
      /\bup ?load|\b(my own|own) (video|reel|clip)|\b(video|reel|clip)s? (on|from|in) my (phone|mobile|computer|laptop|gallery)|\b(apni|khud|khud ki) (ban|bn|shoot|record)\w*( k[ie])?( h\w+| gay\w+)? (video|reel|clip)|\b(phone|mobile|computer|laptop|gallery) (se|mein|me|main|par|pe)\b.*\b(laga|lga|post|da+l|share)|اپ ?لوڈ|(اپنی|خود) (بنائی|بنی)( ہوئی)? (ویڈیو|وڈیو|ریل)|(موبائل|فون|کمپیوٹر|لیپ ٹاپ|گیلری) (سے|میں|پر).*(لگا|پوسٹ|ڈال|شیئر)/is,
    ],
    told: 'Posting a finished video file of theirs is closed for now. When they want that, say so first, then offer this: they add it to My media, and your team cuts it into a reel. ',
  },
];
export const closedFor = (said: string) => CLOSED.filter((c) => c.asked.every((re) => re.test(said))).map((c) => c.told).join('');

/** Turn a task into the callable that does it. `here` is the address of the page they have open. Pure. */
export function deskCallFor(t: z.infer<typeof deskTask>, d: Desk, here = ''): DeskCall {
  const go = (call: string, data: DeskCall['data'], name: string, ask = false, words = ''): DeskCall => ({
    do: 'desk',
    call,
    // What nobody said is left out: on its way an empty value turns into a null, and the desk's functions refuse those.
    data: Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)),
    name,
    words,
    ask,
  });
  const no = (why: string) => go('', {}, why);
  /** `watch` is empty for YouTube, where our team can watch it by itself. */
  const video = (raw: string): { url: string; watch: { watch?: string }; youtube: boolean } | null => {
    const at = (raw === 'page' ? here : /^\w+:\/\//.test(raw) ? raw : `https://${raw}`).trim();
    const youtube = youtubeLink(at);
    if (youtube) return { url: youtube, watch: {}, youtube: true };
    if (!/^https?:\/\/[^/\s]+\.[^\s]+$/i.test(at)) return null;
    return { url: at.slice(0, 500), watch: { watch: raw === 'page' ? 'page' : at }, youtube: false };
  };
  const NO_VIDEO = 'There is no video at that address. Ask them for its link, or to open it';
  switch (t.task) {
    case 'make':
      // The safety check cannot clear a whole video of somebody else's, so `adminGenerateSocialPost` refuses every `reference`.
      if (t.like) return no('Making a piece like a given video is closed for now. Offer to learn from that video, or to make one of their own');
      return go(
        'adminGenerateSocialPost',
        // Held for their yes even on a desk that publishes by itself. `replace` only ever writes over a failed piece.
        { format: t.kind, brief: t.text, replace: true, publishWhenDone: false, ...(t.on ? { targets: t.on } : {}) },
        `Make a ${t.kind}: "${short(t.text, 200)}"`,
      );
    case 'change':
    case 'publish':
    case 'delete':
    case 'turn_down': {
      const p = d.posts[t.n - 1];
      if (!p) return no(`There is no post ${t.n} on the desk`);
      if (WORKING_STATUSES.includes(p.status)) return no(`"${titleOf(p)}" is still being made`);
      // Only its place on the desk goes: what is out on a network stays there.
      if (t.task === 'delete') return go('adminDeleteSocialPost', { postId: p.id }, `Delete the ${p.format} "${titleOf(p)}" from the desk${p.status === 'published' ? ' (it stays up where it was posted)' : ''}`, true);
      if (p.status === 'published') return no(`"${titleOf(p)}" is already posted`);
      if (t.task === 'publish' && !t.on && p.status === 'ready' && later(p)) return no(`"${titleOf(p)}" is approved already and goes out on ${p.date}`);
      if (t.task === 'change') {
        // A video of their own was not written by the team: only its text can change.
        const part = t.part ?? (p.script || p.status === 'failed' ? 'script' : 'caption');
        return go('adminRequestSocialChanges', { postId: p.id, feedback: t.text, scope: [part] }, `Change the ${part === 'caption' ? 'text under the ' : ''}${p.format} "${titleOf(p)}": ${short(t.text, 200)}`);
      }
      if (t.task === 'turn_down') return go('adminReviewSocialPost', { postId: p.id, approve: false }, `Turn down the ${p.format} "${titleOf(p)}"`);
      const targets = t.on ?? p.targets;
      // It goes on waiting for them, where sending it off now would only make a failed piece of it.
      if (!d.accounts.some((a) => targets.includes(a.platform))) return no(`${targets.join(' and ')} not connected yet, so it cannot be posted. They connect it at https://velocityrides.app/dashboard/social/accounts`);
      return go(
        'adminReviewSocialPost',
        { postId: p.id, approve: true, publishNow: true, targets },
        later(p) ? `Approve this ${p.format} for ${p.date} on ${targets.join(', ')}` : `Post this ${p.format} now on ${targets.join(', ')}`,
        true,
        wordsOn(p, targets) || titleOf(p),
      );
    }
    case 'reply': {
      const c = d.comments[t.n - 1];
      if (!c) return no(`There is no comment ${t.n} on the desk`);
      return go('adminReplySocialComment', { platform: c.platform, commentId: c.commentId, text: t.text }, `Reply to ${short(c.authorName, 40)} on ${c.platform}`, true, t.text);
    }
    case 'ad':
      return go('adminDraftAd', { brief: withoutBudget(t.text, t.perDay), goal: t.goal, dailyBudget: t.perDay, days: t.days }, `Plan an ad: "${short(withoutBudget(t.text, t.perDay), 200)}"`);
    case 'change_ad':
    case 'start_ad': {
      const a = d.drafts[t.n - 1];
      if (!a) return no(`There is no ad draft ${t.n} on the desk`);
      if (t.task === 'change_ad') {
        return go(
          'adminDraftAd',
          { brief: a.brief, note: withoutBudget(t.text, t.perDay) || 'Only the money changes.', dailyBudget: t.perDay ?? a.budget, days: t.days ?? a.plan.days, network: a.network, replaces: a.id },
          `Change the ad "${short(a.plan.headline, 80)}": ${short(t.text, 200)}`,
        );
      }
      return go(
        'adminCreateAd',
        { brief: a.brief, plan: a.plan, source: { kind: 'draft', draftId: a.id }, network: a.network, launch: true },
        `Start this ad for ${a.budget} ${a.currency} a day, ${a.plan.days} days`,
        true,
        [a.plan.headline, a.plan.primaryText].filter(Boolean).join('\n'),
      );
    }
    case 'pause_ad':
    case 'resume_ad':
    case 'end_ad':
    case 'budget': {
      const c = d.ads[t.n - 1];
      if (!c) return no(`There is no ad ${t.n} on the desk`);
      const ad = `the ad "${short(c.name, 60)}"`;
      const act = (action: string, name: string, ask: boolean, more = {}) => go('adminAdAction', { campaignId: c.id, action, ...more }, name, ask);
      if (t.task === 'pause_ad') return act('pause', `Pause ${ad}`, false);
      if (t.task === 'resume_ad') return act('resume', `Run ${ad} again${c.dailyBudget ? ` for ${c.dailyBudget} ${d.adAccount.currency} a day` : ''}`, true);
      if (t.task === 'end_ad') return act('end', `End ${ad} for good`, true);
      return act('budget', `Give ${ad} ${t.perDay} ${d.adAccount.currency} a day`, true, { dailyBudget: t.perDay });
    }
    case 'test_ad':
      return go('researchDummyCampaign', { brief: withoutBudget(t.text, t.perDay), dailyBudget: t.perDay, days: t.days }, `Try out the ad "${short(withoutBudget(t.text, t.perDay), 200)}", with nothing spent`);
    case 'ad_ideas': {
      const c = d.ads[t.n - 1];
      if (!c) return no(`There is no ad ${t.n} on the desk`);
      return go('adsCampaignIdeas', { campaignId: c.id }, `Think up new ideas for the ad "${short(c.name, 60)}"`);
    }
    case 'learn': {
      if (!t.url) return go('researchStudyViral', {}, 'Watch the most-seen short videos of this market and learn from them');
      const from = video(t.url);
      return from ? { ...go('researchStudyViral', { links: [from.url] }, `Watch the video ${short(from.url, 100)} and learn from it`), ...from.watch } : no(NO_VIDEO);
    }
    // Every piece from now on is made by it, and a page could talk her into one: they see its words first.
    case 'rule': {
      const rule = t.text.replace(/\s+/g, ' ');
      const crewInstructions = `${d.team.crewInstructions.trim()}\n${rule}`.trim();
      if (crewInstructions.length > RULES_MAX) return no('There is no room for another rule: one has to go first');
      return go('adminUpdateSocialSettings', { crewInstructions }, 'Keep this rule for the team', true, rule);
    }
    case 'drop_rule': {
      const gone = rulesOf(d)[t.n - 1];
      if (!gone) return no(`There is no rule ${t.n} on the desk`);
      let i = 0;
      const crewInstructions = d.team.crewInstructions.split('\n').filter((r) => !r.trim() || ++i !== t.n).join('\n');
      return go('adminUpdateSocialSettings', { crewInstructions }, 'Delete this rule of the team', true, gone);
    }
    case 'switch': {
      const [field, on, off] = {
        daily_work: ['enabled', 'Let the team make new posts every day', 'Make posts only when asked'],
        post_without_asking: ['autoPublish', 'Let the team post everything without asking first', 'Ask before every post again'],
        daily_story: ['dailyStory', 'Make a story every day', 'Make no daily story'],
      }[t.what];
      return go('adminUpdateSocialSettings', { [field]: t.on }, t.on ? on : off, t.on);
    }
    case 'leads':
      return d.mail.ready && d.mail.direct
        ? go('salesFindLeads', { kind: t.kind, city: t.city }, `Find ${t.kind} in ${t.city} that could buy, and send an email to each`, true)
        : go('salesFindLeads', { kind: t.kind, city: t.city }, `Find ${t.kind} in ${t.city} that could buy, and prepare an email to each`);
    case 'send_lead':
    case 'skip_lead': {
      const l = d.leads[t.n - 1];
      if (!l) return no(`There is no email ${t.n} on the desk`);
      if (t.task === 'skip_lead') return go('salesLeadAction', { leadId: l.id, action: 'skip' }, `Do not write to ${short(l.name, 60)}`);
      if (!d.mail.ready) return no('No mailbox is connected, so nothing can be sent. They connect it at https://velocityrides.app/dashboard/social/sales');
      const { subject = '', body = '' } = emailOf(l) ?? {};
      return go('salesLeadAction', { leadId: l.id, action: l.status === 'replied' ? 'sendReply' : 'send' }, `Send this email to ${short(l.name, 60)}, ${l.email}`, true, `${subject}\n\n${body}`);
    }
    case 'people':
      return go('boosterSearch', { ask: t.text }, `Find the people who can help with "${short(t.text, 200)}"`);
    case 'refresh':
      if (t.what === 'comments' && !d.team.engagementEnabled) return no('Reading comments is switched off. They switch it on at https://velocityrides.app/dashboard/social/automation');
      if (t.what === 'comments' && answers(d)) return go('adminSyncSocialComments', {}, 'Fetch the newest comments and answer them', true);
      return go({ comments: 'adminSyncSocialComments', ads: 'adminSyncAds', store: 'storeSyncNow' }[t.what], {}, `Fetch the newest ${t.what === 'store' ? 'orders' : t.what}`);
    case 'connect_store':
      // Asked, because it opens that address: a page could talk her into one of its own.
      return go('storeStartConnect', { url: t.url }, `Connect the store ${t.url}`, true);
    case 'hunt':
      return go('productHuntSearch', { ask: t.text, country: t.country }, `Hunt for products to sell: "${short(t.text, 200)}"`);
  }
}
