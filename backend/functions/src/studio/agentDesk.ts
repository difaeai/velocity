/**
 * Vexa's own desk, for her browser agent: what is on it now, and the work she can start there.
 *
 * It is the desk the phone app and the console show, read from the same documents, so a reel asked for in the browser
 * is on the phone a moment later. Nothing is done here: a task comes out as one of the desk's own callables, which the
 * extension calls as the signed-in person, with every check it already carries. Whether a task waits for the person's
 * yes is written beside it here, and never left to the model.
 */
import { z } from 'zod';

import { adsConfig, type AdDraftDoc, type AdsConfig } from '../social/ads';
import { AD_OBJECTIVES, peopleOf } from '../social/adsExpert';
import { isAhead } from '../social/pipeline';
import type { ProductHuntDoc } from '../social/productHunt';
import type { StoreDoc } from '../social/store';
import { FORMATS, PLATFORMS, WORKING_STATUSES, type SocialAccount, type SocialComment, type SocialPost } from '../social/types';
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
  comments: SocialComment[];
  ads: Campaign[];
  drafts: AdDraftDoc[];
  /** Where the ads are paid from, and the most they may spend. */
  adAccount: Pick<AdsConfig, 'adAccountId' | 'currency' | 'dailyCap' | 'maxDays' | 'goals'>;
  store: StoreDoc | null;
  /** This week's newest product hunt. */
  hunt: ProductHuntDoc | null;
}

export async function readDesk(): Promise<Desk> {
  const newest = async <T>(path: string, by: string, n: number) =>
    (await sdb.collection(path).orderBy(by, 'desc').limit(n).get()).docs.map((d) => ({ ...d.data(), id: d.id }) as T);
  const [accounts, posts, comments, ads, drafts, adAccount, store, [hunt]] = await Promise.all([
    sdb.collection('socialAccounts').get(),
    newest<SocialPost>('socialPosts', 'date', 25),
    newest<SocialComment>('socialComments', 'createdAtMs', 15),
    sdb.collection('socialAds').limit(15).get(),
    newest<AdDraftDoc>('adDrafts', 'atMs', 4),
    adsConfig(),
    sdb.doc('system/store').get(),
    newest<ProductHuntDoc>('productHunts', 'atMs', 1),
  ]);
  // What waits for the person first, as the phone app lists it.
  const rank = (p: SocialPost) => (p.status === 'awaiting_approval' ? 0 : p.status === 'published' ? 2 : 1);
  return {
    accounts: accounts.docs.map((d) => d.data() as SocialAccount).filter((a) => a.status !== 'disconnected'),
    posts: posts.sort((a, b) => rank(a) - rank(b)).slice(0, 12),
    comments: comments.filter((c) => c.status !== 'replied' && c.status !== 'ignored').slice(0, 8),
    ads: ads.docs.map((d) => ({ ...d.data(), id: d.id }) as Campaign).filter((c) => c.status !== 'ARCHIVED').slice(0, 8),
    drafts,
    adAccount,
    store: (store.data() as StoreDoc | undefined) ?? null,
    // An older one is read on its own page: every request would pay for carrying it along.
    hunt: hunt && hunt.atMs > Date.now() - 7 * 86_400_000 ? hunt : null,
  };
}

const short = (s: unknown, max = 120) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const titleOf = (p: SocialPost) => short(p.script?.hook || p.caption || p.angle, 90) || p.format;
/** Booked for later: approving it now does not send it now. */
const later = (p: SocialPost) => (p.publishAtMs ? p.publishAtMs > Date.now() : isAhead(p.date));
const live = (c: Campaign) => (c.effectiveStatus ?? c.status) === 'ACTIVE';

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

/** The desk in a few lines, with or without its comments. The numbers are what a task points at. Pure. */
export function deskText(d: Desk, comments = true): string {
  const status = (p: SocialPost) =>
    p.status === 'awaiting_approval' ? 'ready, waits for their yes'
    : p.status === 'ready' ? (later(p) ? 'approved, goes out on its day' : 'approved, going out')
    : p.status === 'failed' ? `failed: ${short(p.error, 80)}`
    : WORKING_STATUSES.includes(p.status) ? 'being made' : p.status.replace('_', ' ');
  const list = (title: string, rows: string[]) => `${title}: ${rows.length ? `\n${rows.map((r, i) => `${i + 1}. ${r}`).join('\n')}` : 'none'}`;
  const sales = d.store?.sales;
  const { adAccountId, currency, dailyCap, maxDays, goals } = d.adAccount;
  const lacking = Object.entries(goals ?? {}).flatMap(([goal, missing]) => (missing ? [`\n- ${goal}: ${missing}`] : []));
  return [
    `ACCOUNTS: ${d.accounts.map((a) => `${a.platform} (${short(a.displayName, 40)}${a.status === 'error' ? ', needs connecting again' : ''})`).join(', ') || 'none connected'}`,
    list(d.posts.some((p) => p.status === 'awaiting_approval') ? 'POSTS' : 'POSTS (none waits for their yes)', d.posts.map((p) => `${p.format}, ${p.date}, ${status(p)}: "${titleOf(p)}" for ${p.targets?.join(', ')}`)),
    ...(comments ? [list('COMMENTS', d.comments.map((c) => `${short(c.authorName, 40)} on ${c.platform}: "${short(c.text, 200)}"${c.draftReply ? `; the team suggests "${short(c.draftReply, 160)}"` : ''}`))] : []),
    `AD ACCOUNT: ${adAccountId && dailyCap ? `connected; all ads together may spend ${dailyCap} ${currency} a day, one ad runs ${maxDays} days at most${lacking.length ? `. Goals that cannot run yet, and what they have to do first:${lacking.join('')}` : ''}` : 'not ready: no ad can be made until they connect it and set the most it may spend a day at https://velocityrides.app/dashboard/social/ads'}`,
    list('ADS', d.ads.map((c) => `"${short(c.name, 60)}", ${live(c) ? 'running' : 'paused'}, ${c.dailyBudget ?? 'no'} ${currency} a day, this week ${Math.round(c.week?.spend ?? 0)} ${currency} spent, ${c.week?.results ?? 0} results${c.verdict?.headline ? `; ${short(c.verdict.headline, 100)}` : ''}`)),
    list('AD DRAFTS', d.drafts.map((a) => `"${short(a.plan.headline, 80)}", for ${a.plan.objective}, shown to ${peopleOf(a.plan.audience)}, ${a.budget} ${a.currency} a day for ${a.plan.days} days; it says: "${short(a.plan.primaryText, 200)}"${a.plan.objective === 'leads' ? `; its form asks for the name, the phone number${(a.plan.ask ?? []).map((q) => `, "${q}"`).join('')}` : ''}${a.budgetNote ? `; ${short(a.budgetNote, 240)}` : ''}`)),
    d.store
      ? `STORE: ${d.store.url}${sales ? `, this week ${sales.week.orders} orders worth ${Math.round(sales.week.revenue)} ${sales.currency}, 30 days ${sales.month.orders} orders worth ${Math.round(sales.month.revenue)} ${sales.currency}` : ''}`
      : 'STORE: none connected',
    d.hunt ? huntText(d.hunt) : 'PRODUCT HUNT: none this week',
  ].join('\n');
}

const n = z.coerce.number().int().min(1).max(99);
const perDay = z.coerce.number().positive().max(10_000_000);
const on = z.array(z.enum(PLATFORMS)).min(1).optional();
const desk = z.literal('desk');
/** A task as the model writes it: `n` is a number from `deskText`. */
export const deskTask = z.discriminatedUnion('task', [
  z.object({ do: desk, task: z.literal('make'), kind: z.enum(FORMATS), text: z.string().trim().min(3).max(1500), on }),
  z.object({ do: desk, task: z.literal('change'), n, text: z.string().trim().min(3).max(2000) }),
  z.object({ do: desk, task: z.literal('publish'), n, on }),
  z.object({ do: desk, task: z.literal('turn_down'), n }),
  z.object({ do: desk, task: z.literal('reply'), n, text: z.string().trim().min(1).max(500) }),
  z.object({ do: desk, task: z.literal('ad'), text: z.string().trim().min(5).max(2000), goal: z.enum(AD_OBJECTIVES).optional().catch(undefined), perDay: perDay.optional(), days: z.coerce.number().int().min(1).max(30).optional() }),
  z.object({ do: desk, task: z.literal('change_ad'), n, text: z.string().trim().min(3).max(600), perDay: perDay.optional(), days: z.coerce.number().int().min(1).max(30).optional() }),
  z.object({ do: desk, task: z.literal('start_ad'), n }),
  z.object({ do: desk, task: z.literal('pause_ad'), n }),
  z.object({ do: desk, task: z.literal('resume_ad'), n }),
  z.object({ do: desk, task: z.literal('end_ad'), n }),
  z.object({ do: desk, task: z.literal('budget'), n, perDay }),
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
}

/** Turn a task into the callable that does it. Pure. */
export function deskCallFor(t: z.infer<typeof deskTask>, d: Desk): DeskCall {
  const go = (call: string, data: DeskCall['data'], name: string, ask = false, words = ''): DeskCall => ({ do: 'desk', call, data, name, words, ask });
  const no = (why: string) => go('', {}, why);
  switch (t.task) {
    case 'make':
      return go(
        'adminGenerateSocialPost',
        // Held for their yes even on a desk that publishes by itself. `replace` only ever writes over a failed piece.
        { format: t.kind, brief: t.text, replace: true, publishWhenDone: false, ...(t.on ? { targets: t.on } : {}) },
        `Make a ${t.kind}: "${short(t.text, 200)}"`,
      );
    case 'change':
    case 'publish':
    case 'turn_down': {
      const p = d.posts[t.n - 1];
      if (!p) return no(`There is no post ${t.n} on the desk`);
      if (WORKING_STATUSES.includes(p.status)) return no(`"${titleOf(p)}" is still being made`);
      if (p.status === 'published') return no(`"${titleOf(p)}" is already posted`);
      if (t.task === 'publish' && !t.on && p.status === 'ready' && later(p)) return no(`"${titleOf(p)}" is approved already and goes out on ${p.date}`);
      if (t.task === 'change') {
        return go('adminRequestSocialChanges', { postId: p.id, feedback: t.text, scope: ['script', 'caption'] }, `Change the ${p.format} "${titleOf(p)}": ${short(t.text, 200)}`);
      }
      if (t.task === 'turn_down') return go('adminReviewSocialPost', { postId: p.id, approve: false }, `Turn down the ${p.format} "${titleOf(p)}"`);
      const targets = t.on ?? p.targets;
      return go(
        'adminReviewSocialPost',
        { postId: p.id, approve: true, publishNow: true, targets },
        later(p) ? `Approve this ${p.format} for ${p.date} on ${targets.join(', ')}` : `Post this ${p.format} now on ${targets.join(', ')}`,
        true,
        p.caption || titleOf(p),
      );
    }
    case 'reply': {
      const c = d.comments[t.n - 1];
      if (!c) return no(`There is no comment ${t.n} on the desk`);
      return go('adminReplySocialComment', { platform: c.platform, commentId: c.commentId, text: t.text }, `Reply to ${short(c.authorName, 40)} on ${c.platform}`, true, t.text);
    }
    case 'ad':
      return go('adminDraftAd', { brief: t.text, goal: t.goal, dailyBudget: t.perDay, days: t.days }, `Plan an ad: "${short(t.text, 200)}"`);
    case 'change_ad':
    case 'start_ad': {
      const a = d.drafts[t.n - 1];
      if (!a) return no(`There is no ad draft ${t.n} on the desk`);
      if (t.task === 'change_ad') {
        return go(
          'adminDraftAd',
          { brief: a.brief, note: t.text, dailyBudget: t.perDay ?? a.budget, days: t.days ?? a.plan.days, network: a.network, replaces: a.id },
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
    case 'refresh':
      return go({ comments: 'adminSyncSocialComments', ads: 'adminSyncAds', store: 'storeSyncNow' }[t.what], {}, `Fetch the newest ${t.what === 'store' ? 'orders' : t.what}`);
    case 'connect_store':
      // Asked, because it opens that address: a page could talk her into one of its own.
      return go('storeStartConnect', { url: t.url }, `Connect the store ${t.url}`, true);
    case 'hunt':
      return go('productHuntSearch', { ask: t.text, country: t.country }, `Hunt for products to sell: "${short(t.text, 200)}"`);
  }
}
