/**
 * The ads desk — Meta campaigns planned, made, launched, measured and steered
 * from the console, by the social media manager.
 *
 * Until this the ads expert wrote a brief and a human took it into Ads
 * Manager. Now a person says what they want ("drivers in Lahore, this week")
 * and the desk does the rest: the plan, the picture or the reel, the campaign
 * at Meta, and every few hours afterwards a reading of how it is doing against
 * what a click should cost in Pakistan — pausing what wastes money and putting
 * more behind what works, if the owner chose to let it.
 *
 * **The owner sees the ad before any network does.** A creative the desk draws
 * itself is drawn, tested and stored as a draft (`adDrafts`, `draftCampaign`),
 * and nothing is created at Meta, YouTube or TikTok until they have looked at
 * it and pressed Approve — at which point the campaign is made with *that*
 * creative, not a freshly drawn one. Before this, the campaign was created
 * paused and the owner first met their own ad after it had been filed, with no
 * answer available but "end it". A piece they already published, boosted as it
 * is, skips the draft: they have seen it.
 *
 * Money is the reason this file is careful:
 *
 * - **Nothing spends without a limit.** `dailyCap` is set by the owner and is
 *   the most the desk's campaigns may spend in a day, together. No limit, no
 *   campaign. Every campaign also ends: `maxDays` at most, so the worst case
 *   is the limit times the days, never an open tap.
 * - **The owner chooses once how much rope it has.** `mode` is asked the first
 *   time the Ads page opens: `ask` makes every new campaign wait paused for an
 *   Approve and every recommendation wait for an Apply; `direct` launches and
 *   applies them — still inside the limit. `mode` governs what happens *after*
 *   Approve; it never lets a creative the owner has not seen reach a network.
 * - **Numbers that spend money are decided in code** (`adsExpert.ts`), never
 *   by the model. The model writes copy and argues strategy.
 * - **Campaigns made elsewhere are read and judged, never auto-steered.** The
 *   desk only acts on its own (`managed`) without a person pressing a button.
 *
 * The Marketing API takes a USER token, not a Page token. It is captured by the
 * same Facebook sign-in as Instagram, started from the Ads page with the ads
 * scopes added (see `meta.ts`), and lasts about sixty days.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions';
import { z } from 'zod';

import { dateRange, dayKey, inWords, statsFor } from '../analytics';
import { db, FieldValue } from '../lib/firebase';
import { requireAuth } from '../lib/guards';
import { rateLimit } from '../lib/ratelimit';
import { currentWorkspace, deskCall, forEachWorkspace, isHouse, sdb, workspaceBrand, wsPath } from './workspace';
import {
  AD_GOALS,
  AD_OBJECTIVES,
  META_OBJECTIVE,
  applyAnswer,
  blended,
  buttonFor,
  clampBudget,
  daysNote,
  diagnose,
  explainPlan,
  forecast,
  fromMinor,
  learningBudget,
  localPlan,
  marketBenchmarks,
  MAX_REFRESHES,
  metricsFrom,
  minDailyFor,
  missingAnswers,
  money,
  normalisePlan,
  ownBenchmarks,
  peopleOf,
  REFRESH_EVERY_MS,
  resultActionFor,
  resultBand,
  toMinor,
  type AdMetrics,
  type AdObjective,
  type AdPlanSpec,
  type Benchmarks,
  type Blended,
  type InsightRow,
  type Verdict,
} from './adsExpert';
import {
  peopleLabel,
  placementLabel,
  readCost,
  slicesFrom,
  withoutPlatform,
  worstRanking,
  type BreakdownRow,
  type CostRead,
  type RankingRow,
} from './adsCost';
import { NO_LINK, SETUP_GOALS, formQuestions, goalSetup, type GoalSetup, type MetaRead } from './adsGoals';
import { downloadAsset, refreshAssetUrl, refreshAssetUrls, storeFile, type StoredFile } from './assets';
import { competitorAdsBlock } from './competitorAds';
import { brandBlock, brandName, briefBlock, hardRules, learnedBlock, marketName, researchBlock, standingInstructions, wordmark } from './crew';
import { activeTeam, employeeIntro } from './employees';
import { activeEngine, generateJson, modelReady } from './engine';
import { personas, planningResearch, topObjections, verdictFor, type AudienceTest, type Persona } from './market';
import { AD_NUMBERS } from './playbook';
import { renderChecked, underlay } from './footage';
import { stockQuery } from './stockSearch';
import { latestPageRead } from './insights';
import { pictureFor } from './picture';
import { planReel } from './reel';
import { googleAdsSpend } from './googleAds';
import { loadCredentials } from './accounts';
import { publishTo, youtubeProcessed } from './platforms';
import { createOnTikTok, createOnYouTube, setVideoAdStatus, syncVideoCampaigns, tiktokAdsSpend, type VideoNetwork } from './videoAds';
import { linkedinAdAccounts, promoteOnLinkedIn, setLinkedinAdStatus, type LinkedInAdsLink } from './linkedinAds';
import { pinterestAdAccounts, promoteOnPinterest, setPinterestAdStatus, type PinterestAdsLink } from './pinterestAds';
import { X_ADS_SECRET, promoteOnX, setXAdStatus, xAdAccounts, type XAdsLink } from './xAds';
import { getSocialSettings } from './settings';
import { planRef, type MonthPlan } from './strategy';
import { open, tokenVaultReady, type SealedSecret } from './secrets';
import { UTM_TAGS, storeSales, withStoreSales } from './store';
import { assertTextSafe, inspectImage, inspectVideo, SAFETY_POLICY_VERSION } from './safety';
import { accentFor, planStill, renderStill } from './still';
import { postMedia, type Employee, type MediaAsset, type SocialPost } from './types';

const REGION = 'asia-south1';
const GRAPH = 'https://graph.facebook.com/v24.0';
const CONFIG_PATH = 'system/socialAds';
const SECRET_PATH = 'system/socialAds/secret/credentials';
const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.velocityridzpk.app';

const campaignRef = (id: string) => sdb.doc(`socialAds/${id}`);

export interface AdsConfig {
  adAccountId: string | null;
  accountName: string | null;
  currency: string;
  pageId: string | null;
  instagramId: string | null;
  tokenExpiresAtMs: number | null;
  /** Asked once, on the Ads page. Null until somebody answers. */
  mode: 'ask' | 'direct' | null;
  /** The most the desk's own campaigns may spend in a day, together. */
  dailyCap: number;
  /** No campaign the desk makes runs longer than this. */
  maxDays: number;
  /** Where the ads send people. */
  link: string;
  /**
   * What one sale or lead is worth to the owner, in the account's currency.
   * Prices the conversions Meta counts but cannot value (a lead form, a WhatsApp
   * chat), which is what makes ROAS possible without a pixel. 0 = not said.
   */
  valuePerConversion: number;
  /** The privacy policy a lead form links to. Left out, it is looked for on the website. */
  privacyUrl?: string;
  /** What each goal still needs at Meta, null when it can run; a goal Meta could not be asked about is left out (`goalsNow`). */
  goals?: Partial<Record<(typeof SETUP_GOALS)[number], string | null>>;
  lastSyncAtMs: number | null;
  lastSyncStatus: string | null;
  review: { atMs: number; summary: string; moves: string[]; engine: string } | null;
  /** When the expert last proposed a campaign of its own (`proposeIfIdle`). */
  lastProposalAtMs?: number | null;
}

const DEFAULTS: AdsConfig = {
  adAccountId: null,
  accountName: null,
  currency: 'PKR',
  pageId: null,
  instagramId: null,
  tokenExpiresAtMs: null,
  mode: null,
  dailyCap: 0,
  maxDays: 14,
  link: PLAY_URL,
  valuePerConversion: 0,
  lastSyncAtMs: null,
  lastSyncStatus: null,
  review: null,
};

export async function adsConfig(): Promise<AdsConfig> {
  const snap = await sdb.doc(CONFIG_PATH).get();
  // A customer's ads go to their own site, never to Velocity's app listing.
  const site = workspaceBrand()?.website?.trim() ?? '';
  const link = isHouse() ? PLAY_URL : site ? (/^https?:\/\//i.test(site) ? site : `https://${site}`) : '';
  return { ...DEFAULTS, link, ...((snap.data() as Partial<AdsConfig> | undefined) ?? {}) };
}

async function adsToken(): Promise<string> {
  if (!tokenVaultReady()) throw new HttpsError('failed-precondition', 'SOCIAL_TOKEN_KEY is not configured.');
  const snap = await sdb.doc(SECRET_PATH).get();
  const sealed = snap.data()?.token as SealedSecret | undefined;
  if (!sealed) {
    throw new HttpsError('failed-precondition', 'No ad account is connected yet. Connect one on Connected accounts.');
  }
  return open(sealed);
}

/** The connected ad account and its token for reading spend (the cost page), or null when none is connected. */
export async function adsAccess(): Promise<{ adAccountId: string; token: string } | null> {
  try {
    const { cfg, token } = await ready();
    return { adAccountId: cfg.adAccountId!, token };
  } catch {
    return null;
  }
}

/** Connected and ready to spend: an account, a token, a limit. */
async function ready(): Promise<{ cfg: AdsConfig; token: string }> {
  const cfg = await adsConfig();
  if (!cfg.adAccountId) {
    throw new HttpsError('failed-precondition', 'No ad account is connected yet. Connect one on Connected accounts.');
  }
  return { cfg, token: await adsToken() };
}

// ── talking to Meta ─────────────────────────────────────────────────────────

class AdsError extends Error {
  constructor(
    message: string,
    readonly expired = false,
  ) {
    super(message);
  }
}

/**
 * One Marketing API call. Meta's own sentence is what reaches the console —
 * `error_user_msg` when it wrote one for humans — because "Your ad account has
 * no payment method" is fixable and "request failed" is not.
 */
async function graph<T>(
  token: string,
  path: string,
  init?: { form?: Record<string, string | number>; method?: 'POST' | 'DELETE' },
): Promise<T> {
  const url = new URL(`${GRAPH}/${path}`);
  let options: RequestInit = {};
  if (init?.form) {
    const body = new URLSearchParams({ access_token: token });
    for (const [k, v] of Object.entries(init.form)) body.set(k, String(v));
    options = { method: init.method ?? 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } };
  } else {
    url.searchParams.set('access_token', token);
    if (init?.method) options.method = init.method;
  }

  let res: Response;
  try {
    res = await fetch(url, options);
  } catch (e) {
    throw new AdsError(`Facebook could not be reached: ${(e as Error).message}`);
  }
  const body = (await res.json().catch(() => ({}))) as {
    error?: { message?: string; error_user_msg?: string; code?: number };
  } & T;
  if (body?.error) {
    const e = body.error;
    throw new AdsError(e.error_user_msg || e.message || `Facebook returned HTTP ${res.status}.`, e.code === 190);
  }
  if (!res.ok) throw new AdsError(`Facebook returned HTTP ${res.status}.`);
  return body;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** City names to Meta's location keys. A name Meta does not know is dropped. */
async function cityKeys(token: string, cities: string[]): Promise<{ key: string; name: string }[]> {
  const out: { key: string; name: string }[] = [];
  for (const city of cities) {
    const res = await graph<{ data?: { key: string; name: string; type: string }[] }>(
      token,
      `search?type=adgeolocation&location_types=${encodeURIComponent('["city"]')}&country_code=PK&limit=1&q=${encodeURIComponent(city)}`,
    ).catch(() => ({ data: [] }));
    const hit = res.data?.[0];
    if (hit?.key) out.push({ key: hit.key, name: hit.name });
  }
  return out;
}

/** Interest names to Meta's interest ids. Same rule: unknown means dropped. */
async function interestIds(token: string, names: string[]): Promise<{ id: string; name: string }[]> {
  const out: { id: string; name: string }[] = [];
  for (const name of names) {
    const res = await graph<{ data?: { id: string; name: string }[] }>(
      token,
      `search?type=adinterest&limit=1&q=${encodeURIComponent(name)}`,
    ).catch(() => ({ data: [] }));
    const hit = res.data?.[0];
    if (hit?.id) out.push({ id: hit.id, name: hit.name });
  }
  return out;
}

async function uploadImage(token: string, cfg: AdsConfig, bytes: Buffer): Promise<string> {
  const res = await graph<{ images?: Record<string, { hash: string }> }>(token, `${cfg.adAccountId}/adimages`, {
    form: { bytes: bytes.toString('base64') },
  });
  const hash = Object.values(res.images ?? {})[0]?.hash;
  if (!hash) throw new AdsError('Facebook took the picture but did not say where it put it.');
  return hash;
}

/** Hand Meta a video by URL and wait until it can be used in an ad. */
async function uploadVideo(token: string, cfg: AdsConfig, fileUrl: string): Promise<string> {
  const { id } = await graph<{ id: string }>(token, `${cfg.adAccountId}/advideos`, { form: { file_url: fileUrl } });
  const deadline = Date.now() + 5 * 60_000;
  for (;;) {
    const v = await graph<{ status?: { video_status?: string } }>(token, `${id}?fields=status`);
    if (v.status?.video_status === 'ready') return id;
    if (v.status?.video_status === 'error') throw new AdsError('Facebook could not process the video.');
    if (Date.now() > deadline) throw new AdsError('Facebook is still processing the video after five minutes.');
    await sleep(5000);
  }
}

// ── the creative ────────────────────────────────────────────────────────────

const sourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('make') }),
  z.object({ kind: z.literal('post'), postId: z.string().min(1).max(64) }),
  z.object({ kind: z.literal('boost'), mediaId: z.string().regex(/^\d{5,40}$/) }),
  // The creative the owner has already looked at and approved (`adDrafts`). It is
  // re-used rather than re-drawn, because a picture chosen from stock at approve
  // time would not be the picture they said yes to.
  z.object({ kind: z.literal('draft'), draftId: z.string().min(1).max(64) }),
]);
type CreativeSource = z.infer<typeof sourceSchema>;

interface BuiltCreative {
  /** What goes in `creative` on the ad. */
  spec: Record<string, unknown>;
  video: boolean;
  /** A picture of it for the console, in our own bucket. */
  previewUrl: string | null;
}

/** A reel of the plan's words over real footage, with its cover: the same as the organic reels. */
async function renderAdReel(plan: AdPlanSpec, stamp: string, dir: string, accent: ReturnType<typeof accentFor>): Promise<{ video: StoredFile; still: Buffer }> {
  const scene = plan.picture?.trim() || `${plan.headline}. ${plan.lines.join('. ')}`;
  const reel = planReel({
    format: 'reel',
    // An ad is brand too: it gets the caption look the owner pinned for the desk.
    captionStyle: (await getSocialSettings()).captionStyle,
    script: {
      hook: plan.lines[0],
      hookVariants: [],
      frames: plan.lines.slice(1).map((overlay) => ({ scene: overlay, overlay })),
      voiceover: '',
      cta: plan.headline,
      rationale: '',
      viralHook: '',
    },
  });
  // Real footage, a track and a voice under the words — the same as the organic reels.
  const under = await underlay({
    postId: `ad-${stamp}`,
    scenes: reel.beats.map((b) => b.scene),
    orientation: 'portrait',
    footage: true,
    voiceover: [plan.lines.join('. '), plan.headline].join('. '),
  });
  const pic = await pictureFor({ scene, query: stockQuery(scene), aspect: '9:16', layout: 'top', out: path.join(dir, 'picture.jpg') });
  try {
    // Not passed is not stopped here: whoever uses the film looks at it again, and says so.
    const { bytes } = await renderChecked(reel, {
      wordmark: wordmark(),
      localClips: under.clips,
      localImages: pic ? [pic.path] : [],
      music: under.music,
      voice: under.voice,
    });
    const video = await storeFile({ path: wsPath(`socialAds/${stamp}/video.mp4`), bytes, contentType: 'video/mp4' });
    const still = await renderStill(planStill({ headline: plan.lines[0], body: plan.headline, aspect: '9:16', layout: 'top' }), {
      wordmark: wordmark(),
      photo: pic?.path,
      stock: pic?.source === 'stock',
      accent,
    });
    return { video, still };
  } finally {
    await under.cleanup();
  }
}

/**
 * The creative the plan asks for, drawn into our own bucket: a typographic card
 * over a real photograph, or a twenty-second kinetic reel over real footage with
 * a track and a voice under it — the same two renderers the organic desk uses.
 *
 * It sits on its own, apart from `buildCreative`, because the owner now sees the
 * creative before Meta does (`draftCampaign`) and the two must draw the same
 * thing. Nothing here talks to any network.
 */
async function makeCreativeMedia(plan: AdPlanSpec, stamp: string): Promise<{ still: Buffer; video: StoredFile | null }> {
  const accent = accentFor(isHouse() ? null : currentWorkspace());
  const dir = await mkdtemp(path.join(tmpdir(), 'velocity-ad-'));
  try {
    if (plan.format === 'video') {
      const made = await renderAdReel(plan, stamp, dir, accent);
      return { still: made.still, video: made.video };
    }
    // What the photograph shows: the expert's own idea, else the ad's words as a scene.
    const scene = plan.picture?.trim() || `${plan.headline}. ${plan.lines.join('. ')}`;
    const body = plan.lines.slice(1).join(' ') || (plan.headline !== plan.lines[0] ? plan.headline : null);
    const pic = await pictureFor({ scene, query: stockQuery(scene), aspect: '4:5', out: path.join(dir, 'picture.jpg') });
    const still = await renderStill(planStill({ headline: plan.lines[0], body, aspect: '4:5', layout: 'bottom' }), {
      wordmark: wordmark(),
      photo: pic?.path,
      stock: pic?.source === 'stock',
      accent,
    });
    return { still, video: null };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ── what the goal needs ─────────────────────────────────────────────────────

/** Reads Meta as the connected ad account. The token is fetched once, on the first read: a goal that asks Meta nothing needs none. */
function metaReader(): MetaRead {
  let token: Promise<string> | undefined;
  return async <T>(path: string) => graph<T>(await (token ??= adsToken()), path);
}

/** What this plan's goal needs, checked before anything is drawn or created. Throws with what the owner has to do. */
async function goalAt(network: 'meta' | VideoNetwork, cfg: AdsConfig, objective: AdObjective): Promise<GoalSetup> {
  const setup =
    network === 'meta'
      ? await goalSetup(objective, metaReader(), cfg).catch((e: Error) => {
          if (e instanceof HttpsError) throw e;
          throw new HttpsError('failed-precondition', `Facebook would not say whether this goal can run: ${e.message}`);
        })
      : cfg.link
        ? {}
        : { missing: NO_LINK };
  if (setup.missing) throw new HttpsError('failed-precondition', setup.missing);
  return setup;
}

/** What the campaign is counted and priced as: an app that reports no installs is bought by taps. */
const countedAs = (plan: AdPlanSpec, setup: GoalSetup): AdObjective => (setup.counted === false ? 'traffic' : plan.objective);

/** Which goals this account can run today, kept on the config for whoever talks one through with the owner. */
async function goalsNow(cfg: AdsConfig): Promise<NonNullable<AdsConfig['goals']>> {
  if (!cfg.adAccountId || !cfg.pageId) return {};
  const read = metaReader();
  const found = await Promise.all(
    SETUP_GOALS.map(async (goal) => ({ goal, setup: await goalSetup(goal, read, cfg).catch(() => null) })),
  );
  const goals = Object.fromEntries(found.flatMap(({ goal, setup }) => (setup ? [[goal, setup.missing ?? null]] : [])));
  await sdb
    .doc(CONFIG_PATH)
    .update({ goals })
    .catch((e: Error) => logger.warn('ads: could not keep what the goals need', { error: e.message }));
  return goals;
}

/** The lead form the ad opens, made as the Page. Meta keeps it and what people write in it. */
async function makeLeadForm(cfg: AdsConfig, plan: AdPlanSpec, setup: GoalSetup, stamp: string): Promise<string> {
  const form = await graph<{ id: string }>(setup.pageToken!, `${cfg.pageId}/leadgen_forms`, {
    form: {
      name: `${plan.name} ${stamp}`,
      questions: JSON.stringify(formQuestions(plan.ask ?? [])),
      privacy_policy: JSON.stringify({ url: setup.privacyUrl, link_text: 'Privacy policy' }),
      follow_up_action_url: cfg.link || setup.privacyUrl!,
    },
  });
  return form.id;
}

/** Where a tap on the ad leads, when it is not the owner's website. */
interface AdTarget {
  leadFormId?: string | null;
  storeUrl?: string | null;
}

/**
 * Make the ad's creative and register it with Meta.
 *
 * Three ways in: the desk draws a new one from the plan (a typographic card or
 * a kinetic reel — the same renderers the organic desk uses), a piece the desk
 * already made is reused, or a post already live on Instagram is boosted as it
 * is. Boosting a proven organic winner is usually the cheapest result there is.
 */
async function buildCreative(
  token: string,
  cfg: AdsConfig,
  plan: AdPlanSpec,
  source: CreativeSource,
  stamp: string,
  target: AdTarget,
): Promise<BuiltCreative> {
  await assertTextSafe(JSON.stringify(plan), 'generated advertising creative');
  // A chat, a form and a store listing open inside Meta or the store; the owner's website plays no part, and nor do its tags.
  const elsewhere: Partial<Record<AdObjective, { link: string; [more: string]: string }>> = {
    messages: { app_destination: 'WHATSAPP', link: 'https://api.whatsapp.com/send' },
    leads: { link: 'https://fb.me/', lead_gen_form_id: target.leadFormId ?? '' },
    installs: { link: target.storeUrl ?? '' },
  };
  const value = elsewhere[plan.objective] ?? { link: cfg.link };
  const { link } = value;
  const cta = { type: plan.cta, value };
  // Tagged so the owner's store can tell which campaign sent each order (store.ts).
  const tags: Record<string, string> = elsewhere[plan.objective] ? {} : { url_tags: UTM_TAGS };
  const identity = { page_id: cfg.pageId, ...(cfg.instagramId ? { instagram_user_id: cfg.instagramId } : {}) };

  if (source.kind === 'boost') {
    const res = await graph<{ id: string }>(token, `${cfg.adAccountId}/adcreatives`, {
      form: {
        name: plan.name,
        object_id: cfg.pageId ?? '',
        ...(cfg.instagramId ? { instagram_user_id: cfg.instagramId } : {}),
        source_instagram_media_id: source.mediaId,
        ...(plan.objective === 'awareness' || plan.objective === 'engagement' ? {} : { call_to_action: JSON.stringify(cta), ...tags }),
      },
    });
    return { spec: { creative_id: res.id }, video: false, previewUrl: null };
  }

  // The picture: drawn here, re-used from a creative the owner approved, or
  // taken from a piece the desk already made.
  let still: Buffer;
  let videoUrl: string | null = null;
  let videoBytes: Buffer | null = null;

  if (source.kind === 'draft') {
    const draft = await loadDraft(source.draftId);
    const [picture, video] = await Promise.all([refreshAssetUrl(draft.still), draft.video ? refreshAssetUrl(draft.video) : null]);
    still = await downloadAsset(picture);
    videoUrl = video?.url ?? null;
    videoBytes = video ? await downloadAsset(video) : null;
  } else if (source.kind === 'post') {
    const post = (await sdb.doc(`socialPosts/${source.postId}`).get()).data() as SocialPost | undefined;
    if (!post) throw new HttpsError('not-found', 'No such piece.');
    if (
      post.safety?.status !== 'approved' ||
      post.safety.policyVersion !== SAFETY_POLICY_VERSION ||
      !post.safety.fingerprint
    ) {
      throw new HttpsError('failed-precondition', 'That post needs a current content-safety review before it can be used in an ad.');
    }
    await assertTextSafe(JSON.stringify({ caption: post.caption, script: post.script, hashtags: post.hashtags }), 'source social post');
    const media = await refreshAssetUrls(postMedia(post));
    const video = media.find((m) => m.kind === 'video' && m.url);
    // A reel's cover is its picture; a still piece's first slide is.
    const image = media.find((m) => m.kind === 'image') ?? (post.cover?.storagePath ? post.cover : undefined);
    if (!video && !image) throw new HttpsError('failed-precondition', 'That piece has no picture or video yet.');
    videoUrl = video?.url ?? null;
    still = image
      ? await downloadAsset(image)
      : await renderStill(planStill({ headline: post.script?.hook || plan.lines[0], aspect: '9:16', layout: 'top' }), {
          wordmark: wordmark(),
          accent: accentFor(isHouse() ? null : currentWorkspace()),
        });
    videoBytes = video ? await downloadAsset(video) : null;
  } else {
    const made = await makeCreativeMedia(plan, stamp);
    still = made.still;
    videoUrl = made.video?.url ?? null;
    videoBytes = made.video ? await downloadAsset(asAsset(made.video, 'video')) : null;
  }

  if (videoUrl) {
    if (!videoBytes) throw new HttpsError('unavailable', 'Vexa could not retrieve a video for its safety check. Try again.');
    await inspectVideo(videoBytes);
  }
  await inspectImage(still);
  const preview = await storeFile({ path: wsPath(`socialAds/${stamp}/preview.jpg`), bytes: still, contentType: 'image/jpeg' });
  const imageHash = await uploadImage(token, cfg, still);

  const story = videoUrl
    ? {
        ...identity,
        video_data: {
          video_id: await uploadVideo(token, cfg, videoUrl),
          image_hash: imageHash,
          message: plan.primaryText,
          title: plan.headline,
          call_to_action: cta,
        },
      }
    : {
        ...identity,
        link_data: {
          link,
          message: plan.primaryText,
          name: plan.headline,
          image_hash: imageHash,
          call_to_action: cta,
        },
      };

  const res = await graph<{ id: string }>(token, `${cfg.adAccountId}/adcreatives`, {
    form: { name: plan.name, object_story_spec: JSON.stringify(story), ...tags },
  });
  return { spec: { creative_id: res.id }, video: Boolean(videoUrl), previewUrl: preview.url };
}

// ── making a campaign ───────────────────────────────────────────────────────

/** What the desk's own running campaigns already spend a day. */
async function committedDaily(exceptId?: string): Promise<number> {
  const snap = await sdb.collection('socialAds').where('managed', '==', true).get();
  const now = Date.now();
  return snap.docs
    .filter((d) => d.id !== exceptId)
    .map((d) => d.data() as { status?: string; xActivationPending?: boolean; dailyBudget?: number; endMs?: number | null })
    // One that has run its days spends nothing, whatever its switch says.
    .filter((c) => (c.status === 'ACTIVE' || c.xActivationPending) && !(c.endMs && c.endMs < now))
    .reduce((sum, c) => sum + (c.dailyBudget ?? 0), 0);
}

/** The yardstick: our own medians once there are some, Pakistan's until then. */
export async function benchmarksNow(cfg: AdsConfig): Promise<Benchmarks | null> {
  const snap = await sdb.collection('socialAds').limit(100).get();
  const history = snap.docs.map((d) => (d.data() as { lifetime?: AdMetrics }).lifetime).filter(Boolean) as AdMetrics[];
  // The built-in yardstick is Pakistan's; elsewhere there is none until the account has its own.
  return ownBenchmarks(history, /pakistan/i.test(marketName()) ? marketBenchmarks(cfg.currency) : null);
}

/** Whoever manages social runs the ads, and signs the plan. */
export async function adsPerson(): Promise<Employee | null> {
  const team = await activeTeam();
  return team.find((e) => e.role === 'social-manager') ?? team.find((e) => e.role === 'youtube-ads-expert') ?? null;
}

/** What a media buyer knows that the rest of the desk does not. */
const ADS_CRAFT = `HOW PAID SOCIAL WORKS ON META IN 2026 — your craft:
- The creative IS the targeting now. Broad audiences with a strong creative beat narrow interest stacks; add interests only when the brief names a clear niche.
- The first three words of the primary text and the first second of a video decide everything. 125 characters show before "more". Headline 40 characters or fewer.
- One clear action. The picture must make sense with the sound off, on a phone, in a second.
- Looks native, not polished: real streets, real people, plain words, in the language the audience actually speaks.
- Meta policy: never assert a personal attribute ("Are you unemployed?", "Struggling with money?"), no income claims, no fake buttons, no before/after, nothing sensational.
- Structure: one campaign, one ad set, one ad, budget at campaign level. A test runs 7–14 days and is not edited in its first 48 hours.`;

/** Market notes for Pakistan: the house always, a customer only when that is where they sell. */
const PAKISTAN_ADS = `- Pakistan: CPMs are among the cheapest in the world; Instagram skews young and urban, Facebook broader and older; evenings to midnight are the busy hours; Karachi, Lahore and Islamabad are the most contested auctions. Urdu/English as people actually speak works.`;

export function adsSystem(person: Employee | null, settings: Awaited<ReturnType<typeof getSocialSettings>>): string {
  const job = `run ${brandName()}'s paid social on Meta: you plan the campaigns, write the ads, decide the audience, and read the numbers afterwards — CPM, CTR, CPC, frequency, cost per result, cost per order and ROAS.`;
  return [
    person ? `${employeeIntro(person)}\n\nYou also ${job}` : `You ${job}`,
    brandBlock(),
    briefBlock(settings, 'social-manager'),
    hardRules(),
    /pakistan/i.test(marketName()) ? `${ADS_CRAFT}\n${PAKISTAN_ADS}` : ADS_CRAFT,
    AD_NUMBERS,
    learnedBlock(settings),
    standingInstructions(settings),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** The expert's plan for a brief: the model's when there is one, ours when not. */
async function planAd(params: {
  brief: string;
  cfg: AdsConfig;
  bench: Benchmarks | null;
  requestedBudget?: number;
  requestedDays?: number;
  /** What the owner chose the campaign for. */
  goal?: AdObjective;
  /** Agreed with the owner: used as it is (clamped), not planned again. */
  agreed?: Record<string, unknown>;
  source: CreativeSource;
}): Promise<{ plan: AdPlanSpec; engine: string }> {
  const { cfg, bench } = params;
  const fallback = localPlan({
    brief: params.brief,
    bench,
    maxDays: cfg.maxDays,
    requestedBudget: params.requestedBudget,
    requestedDays: params.requestedDays,
    goal: params.goal,
  });
  if (params.agreed) return { plan: normalisePlan(params.agreed, fallback, cfg.maxDays), engine: 'designed with the owner' };
  if (!modelReady()) return { plan: fallback, engine: 'local' };

  const settings = await getSocialSettings();
  const prompt = [
    `THE BRIEF, in the team lead's words:\n${params.brief}`,
    params.requestedBudget ? `They pay ${money(params.requestedBudget, cfg.currency)} a day for this advertising. It is not a price: it never appears in the ad.` : '',
    params.requestedDays ? `The ad runs ${params.requestedDays} days.` : '',
    params.goal ? `They chose the objective: ${params.goal}. Everything else serves it.` : '',
    params.source.kind === 'boost'
      ? 'The creative is an Instagram post that is already live — write the plan around boosting it; lines are unused.'
      : params.source.kind === 'post'
        ? 'The creative is a piece the desk already made — write the copy to go with it.'
        : 'The desk will draw the creative from your lines: lines[0] is the big hook on the picture, 2–8 words; up to three more short lines follow (or become the beats of a 20-second text reel if format is "video").',
    await planContext(cfg, bench),
    `Decide the campaign and answer with ONE JSON object:\n${planShape(cfg.currency)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const { data } = await generateJson<Record<string, unknown>>({
      model: settings.textModel,
      system: adsSystem(await adsPerson(), settings),
      prompt,
      what: 'The ad plan',
    });
    return { plan: normalisePlan(params.goal ? { ...data, objective: params.goal } : data, fallback, cfg.maxDays), engine: activeEngine() };
  } catch (e) {
    logger.warn('ads: the model plan failed, using the local one', { error: (e as Error).message });
    return { plan: fallback, engine: 'local' };
  }
}

// ── the test audience ───────────────────────────────────────────────────────

/** What a simulated panel made of an ad, before Meta saw it. */
export interface AdPretest {
  verdict: AudienceTest['verdict'];
  /** Share of the panel that would act, maybes counted half; 0–1. */
  score: number;
  objections: string[];
  /** The score before the one rewrite, when the rewrite won. */
  firstScore: number | null;
  rewritten: boolean;
  /** The simulated people who saw the version that went ahead. Absent on tests made before 2026-11-01. */
  panel?: Persona[];
}

const AD_TEST_TASK = `Test this ad on a panel before it spends anything. Build 10 realistic people from its audience (the cities, ages, genders and interests below), at least three of them sceptics, because most people scroll past most ads. Show each one the ad exactly as it would appear in their feed — the words on the picture, the text above it, the headline and the button — and let them react honestly, in character: would they stop, would they tap and do what it asks, what is in the way. A reaction may be in English, Urdu or Roman Urdu, as that person would think it.

Reply with ONE JSON object and nothing else:
{ "panel": [{ "name": "a first name", "who": "age, place, situation", "reaction": "one or two sentences in their own voice", "wouldBuy": "yes" | "maybe" | "no", "objection": "the one thing in the way, or empty", "wouldShare": true | false }], "rewrite": { "lines": ["the hook on the picture, 2-8 words"], "primaryText": "...", "headline": "..." } }
The rewrite answers the panel's biggest objection and promises nothing the ad did not.`;

const cut = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** One panel run on an ad. Null with no model: the local engine cannot play people. */
async function panelOn(plan: AdPlanSpec): Promise<{ panel: Persona[]; rewrite: Partial<AdPlanSpec> } | null> {
  if (!modelReady()) return null;
  const settings = await getSocialSettings();
  const a = plan.audience;
  const { data } = await generateJson<Record<string, unknown>>({
    model: settings.textModel,
    what: 'The ad test audience',
    system: [`You test ${brandName()}'s ads on a simulated audience before a rupee is spent.`, brandBlock(), AD_TEST_TASK].join('\n\n'),
    prompt: [
      `AUDIENCE: ${a.cities.join(', ') || marketName()}; ages ${a.ageMin}-${a.ageMax}; ${a.genders}; interests: ${a.interests.join(', ') || 'broad'}.`,
      `THE AD — on the picture: ${plan.lines.join(' / ') || '(a piece the desk already made)'}\nText above it: ${plan.primaryText}\nHeadline: ${plan.headline}\nButton: ${plan.cta}`,
    ].join('\n\n'),
  });
  const r = (data.rewrite ?? {}) as Record<string, unknown>;
  const lines = Array.isArray(r.lines) ? r.lines.map((l) => cut(l, 60)).filter(Boolean).slice(0, 4) : [];
  return {
    panel: personas(data.panel),
    rewrite: {
      ...(lines.length ? { lines } : {}),
      ...(cut(r.primaryText, 500) ? { primaryText: cut(r.primaryText, 500) } : {}),
      ...(cut(r.headline, 60) ? { headline: cut(r.headline, 60) } : {}),
    },
  };
}

/**
 * The ad meets a test audience before Meta does — free of ad spend, a model
 * playing ten people from its own audience — and a weak result gets one rewrite
 * against its main objection and a retest; the better version is the one that
 * goes to Meta. A simulation, so it advises: only an unconvinced panel holds an
 * automatic launch for the owner's Approve. The verdict is code's, not the model's.
 */
export async function pretestAd(plan: AdPlanSpec): Promise<AdPretest | null> {
  const first = await panelOn(plan).catch(() => null);
  if (!first?.panel.length) return null;
  const a = verdictFor(first.panel);
  const firstResult: AdPretest = {
    ...a,
    objections: topObjections(first.panel),
    firstScore: null,
    rewritten: false,
    panel: first.panel,
  };
  if (a.verdict === 'go' || !Object.keys(first.rewrite).length) return firstResult;

  const was = { lines: plan.lines, primaryText: plan.primaryText, headline: plan.headline };
  Object.assign(plan, first.rewrite);
  const second = await panelOn(plan).catch(() => null);
  const b = second?.panel.length ? verdictFor(second.panel) : null;
  if (!b || b.score <= a.score) {
    Object.assign(plan, was);
    return firstResult;
  }
  return { ...b, objections: topObjections(second!.panel), firstScore: a.score, rewritten: true, panel: second!.panel };
}

// ── the Research Assistant's dummy campaigns ────────────────────────────────

/**
 * `researchTests/{id}` — a campaign run on a simulated audience instead of
 * Meta: planned like a real one, met by the test panel, and priced at what the
 * yardstick says the money would buy. Nothing is made at Meta and nothing is
 * spent. `owner` runs were asked for on the Research page; `manager` runs are
 * the dummy every real campaign gets before Meta sees it.
 */
export interface DummyCampaign {
  atMs: number;
  by: 'owner' | 'manager';
  brief: string;
  plan: AdPlanSpec;
  pretest: AdPretest | null;
  forecast: ReturnType<typeof forecast> | null;
  currency: string;
  engine: string;
  /** The real campaign it became. */
  campaignId: string | null;
}

export const dummiesRef = () => sdb.collection('researchTests');

/** Everything a real campaign gets before Meta, and nothing after: the Research Assistant's dummy run. */
export async function dummyCampaign(params: { brief: string; dailyBudget?: number; days?: number }): Promise<string> {
  const cfg = await adsConfig();
  const bench = await benchmarksNow(cfg);
  const { plan, engine } = await planAd({
    brief: params.brief,
    cfg,
    bench,
    requestedBudget: params.dailyBudget,
    requestedDays: params.days,
    source: { kind: 'make' },
  });
  // A dummy spends nothing, so no limit holds it — only Meta's floor, so the figures describe a campaign that could run.
  plan.dailyBudget = Math.max(params.dailyBudget ?? plan.dailyBudget, minDailyFor(cfg.currency));
  if (params.days) plan.days = params.days;
  const pretest = await pretestAd(plan);
  const ref = await dummiesRef().add({
    atMs: Date.now(),
    by: 'owner',
    brief: params.brief,
    plan,
    pretest,
    forecast: bench ? forecast({ objective: plan.objective, dailyBudget: plan.dailyBudget, days: plan.days, bench }) : null,
    currency: cfg.currency,
    engine,
    campaignId: null,
  } satisfies DummyCampaign);
  return ref.id;
}

/** What the owner's latest dummies found, as the Social Media Manager reads them before planning a real campaign. */
async function dummiesBlock(): Promise<string> {
  // Ordered on one field and filtered here: an equality on `by` as well would need a composite index.
  const snap = await dummiesRef().orderBy('atMs', 'desc').limit(15).get();
  const tests = snap.docs
    .map((d) => d.data() as DummyCampaign)
    .filter((t) => t.by === 'owner' && t.pretest)
    .slice(0, 5);
  if (!tests.length) return '';
  return `WHAT THE RESEARCH ASSISTANT'S DUMMY CAMPAIGNS FOUND — simulated panels, nothing spent. Build on what scored best and answer the doubts:\n${tests
    .map(
      (t) =>
        `- "${t.plan.name}" (${t.plan.objective}; ${t.plan.audience.cities.join(', ') || 'the whole market'}): panel ` +
        `${Math.round(t.pretest!.score * 100)}%, ${t.pretest!.verdict}; hook "${t.plan.lines[0] ?? t.plan.headline}"` +
        (t.pretest!.objections.length ? `; doubts: ${t.pretest!.objections.join('; ')}` : ''),
    )
    .join('\n')}`;
}

/** The plan as JSON, the one shape both planning and designing answer in. */
const planShape = (currency: string) => `{
  "name": "short campaign name",
  "objective": ${AD_OBJECTIVES.map((o) => `"${o}"`).join(' | ')},
  "audience": { "cities": ["Lahore", ...] (empty for the whole market), "ageMin": 18, "ageMax": 45, "genders": "all" | "men" | "women", "interests": ["only if clearly needed", ...] },
  "dailyBudget": number in ${currency} — enough to leave learning, inside the limit,
  "days": number,
  "format": "image" | "video",
  "primaryText": "the ad text, the first line carries it",
  "headline": "40 characters or fewer",
  "cta": "LEARN_MORE" | "SHOP_NOW" | "DOWNLOAD" | "SIGN_UP" | "APPLY_NOW" | "GET_QUOTE" | "BOOK_TRAVEL" | "GET_OFFER" — ignored for messages and installs, which have their own button; for leads one of SIGN_UP, GET_QUOTE, APPLY_NOW, LEARN_MORE,
  "ask": ["only for leads: what the form asks beyond the name and phone number, which it always asks; at most 3 short questions, none is best"],
  "lines": ["hook", "line", "line"],
  "picture": "the photograph behind the words: who or what, where, the light — a real scene in this market, no text in it",
  "why": "3–5 sentences: why this objective, this audience, this budget, and the CPC/CTR it should hit"
}`;

/** What the planner weighs besides the brief: the money, the yardstick, our own history and the market. */
async function planContext(cfg: AdsConfig, bench: Benchmarks | null): Promise<string> {
  const past = (await sdb.collection('socialAds').limit(30).get()).docs
    .map((d) => d.data() as { name?: string; objectiveKind?: string; lifetime?: AdMetrics; verdict?: Verdict })
    .filter((c) => c.lifetime && c.lifetime.spend > 0)
    .slice(0, 8)
    .map(
      (c) =>
        `- ${c.name} (${c.objectiveKind}): spent ${money(c.lifetime!.spend, cfg.currency)}, ${c.lifetime!.results} results, ` +
        `CTR ${c.lifetime!.ctr.toFixed(2)}%, CPC ${money(c.lifetime!.cpc, cfg.currency)}` +
        (c.lifetime!.conversions ? `, ${c.lifetime!.conversions} conversions` : '') +
        (c.lifetime!.roas != null ? `, ROAS ${c.lifetime!.roas.toFixed(2)}` : '') +
        ` — ${c.verdict?.headline ?? ''}`,
    );

  const [committed, goals] = await Promise.all([committedDaily(), goalsNow(cfg)]);
  const yard = bench
    ? `What things cost here (${bench.source === 'own' ? 'this account’s own medians' : 'typical for Pakistan'}), in ${cfg.currency}: ` +
      `CPM ${bench.cpm.low}–${bench.cpm.high}, CPC ${bench.cpc.low}–${bench.cpc.high}, link CTR ${bench.ctr.low}–${bench.ctr.high}%, ` +
      `cost per engagement ${bench.cpe.low}–${bench.cpe.high}. Learning needs about ` +
      AD_OBJECTIVES.map((o) => `${money(learningBudget(o, bench), cfg.currency)}/day for ${o}`).join(', ') +
      '.'
    : 'No cost yardstick for this currency.';

  return [
    `MONEY: account currency ${cfg.currency}. The owner's daily limit for all campaigns together is ${money(cfg.dailyCap, cfg.currency)}; ` +
      `${money(committed, cfg.currency)} of it is already running. Minimum ${money(minDailyFor(cfg.currency), cfg.currency)} a day. ` +
      `At most ${cfg.maxDays} days. Ads send people to ${cfg.link || 'no website: none is set, so choose messages'}; a messages ad opens a WhatsApp chat with the number linked to their Facebook Page.`,
    `THE OBJECTIVES: ${AD_GOALS}`,
    Object.keys(goals).length
      ? `WHAT THIS ACCOUNT CAN RUN TODAY, read from Meta just now. Plan only for a goal that is ready, or for traffic, awareness or engagement; when the owner wants one that is not, tell them what is missing:\n${Object.entries(
          goals,
        )
          .map(([goal, missing]) => `- ${goal}: ${missing ? `NOT READY. ${missing}` : 'ready'}`)
          .join('\n')}`
      : '',
    yard,
    past.length ? `HOW OUR OWN CAMPAIGNS DID — evidence, weigh it above the yardstick:\n${past.join('\n')}` : '',
    // The Research Assistant hands its free tests, and the competition's longest-running ads, to the manager here.
    await dummiesBlock(),
    await competitorAdsBlock(),
    // The market and the competition, so the angle is one nobody else is already running.
    researchBlock(await planningResearch()),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * "Design it with me": the expert reads the conversation and the plan so far,
 * says in plain words what it would run and why, asks what would sharpen it,
 * and hands back the updated plan. Nothing reaches Meta and nothing is spent —
 * creating it is a separate call that still holds the budget to the limit.
 */
async function designAd(params: {
  chat: { from: 'you' | 'expert'; text: string }[];
  draft: Record<string, unknown> | null;
  cfg: AdsConfig;
  bench: Benchmarks | null;
}): Promise<{ reply: string; questions: string[]; plan: AdPlanSpec; engine: string; note: string | null }> {
  const { cfg, bench, chat } = params;
  const asked = chat
    .filter((m) => m.from === 'you')
    .map((m) => m.text)
    .join('\n');
  const committed = await committedDaily();
  // The money as it would actually run — held to the limit and Meta's minimum — before anything is said about it.
  const fit = (p: AdPlanSpec): { plan: AdPlanSpec; note: string | null } => {
    const f = clampBudget({ requested: p.dailyBudget, cap: cfg.dailyCap, committed, minDaily: minDailyFor(cfg.currency), currency: cfg.currency });
    return { plan: f.budget ? { ...p, dailyBudget: f.budget } : p, note: f.note };
  };
  const base = localPlan({ brief: asked, bench, maxDays: cfg.maxDays });
  const latest = chat[chat.length - 1].text;
  const draft = fit(applyAnswer(params.draft ? normalisePlan(params.draft, base, cfg.maxDays) : base, latest, cfg.maxDays));
  const local = () => ({
    reply: explainPlan(draft.plan, cfg.currency),
    questions: missingAnswers(draft.plan, asked),
    plan: draft.plan,
    note: draft.note,
    engine: 'local',
  });
  if (!modelReady()) return local();

  const settings = await getSocialSettings();
  try {
    const { data } = await generateJson<{ reply?: unknown; questions?: unknown; plan?: Record<string, unknown> }>({
      model: settings.textModel,
      system: adsSystem(await adsPerson(), settings),
      what: 'The campaign design',
      live: true,
      prompt: [
        // "Run it until Sunday" is a number of days only for somebody who knows what day it is.
        `TODAY: ${inWords(Date.now())}, Pakistan time.`,
        `THE CONVERSATION SO FAR, oldest first:\n${chat.map((m) => `${m.from === 'you' ? 'OWNER' : 'YOU'}: ${m.text}`).join('\n')}`,
        params.draft ? `THE PLAN SO FAR:\n${JSON.stringify(draft.plan)}` : '',
        await planContext(cfg, bench),
        `You are designing this campaign WITH the owner, who is not an ads expert. Answer with ONE JSON object:
{
  "reply": "4–7 plain sentences with no jargon (explain any number you use — CPC is what one tap costs): what you understood they want, the campaign you recommend and why — the goal, who sees it, the money and what it should buy, and, when you know what the competition runs, what this ad does differently. If their latest message asks a question, answer it first.",
  "questions": ["at most 3 short questions whose answers would change the plan, what they want out of it first; none when nothing important is missing"],
  "plan": ${planShape(cfg.currency)}
}
Change only what their latest message asks for or what your answer requires; keep the rest of the plan as it was.`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    });
    const { plan, note } = fit(normalisePlan(data.plan ?? {}, draft.plan, cfg.maxDays));
    const reply = typeof data.reply === 'string' ? data.reply.trim().slice(0, 1600) : '';
    const questions = Array.isArray(data.questions)
      ? data.questions.filter((q): q is string => typeof q === 'string' && q.trim().length > 0).slice(0, 3).map((q) => q.trim().slice(0, 200))
      : [];
    return { reply: reply || explainPlan(plan, cfg.currency), questions, plan, note, engine: activeEngine() };
  } catch (e) {
    logger.warn('ads: the campaign design failed, using the local one', { error: (e as Error).message });
    return local();
  }
}

/** Campaign → ad set → creative → ad, and the campaign removed again if any step fails. */
async function createAtMeta(params: {
  token: string;
  cfg: AdsConfig;
  plan: AdPlanSpec;
  budget: number;
  source: CreativeSource;
  launch: boolean;
  stamp: string;
  setup: GoalSetup;
}): Promise<{ campaignId: string; adsetId: string; adId: string; video: boolean; previewUrl: string | null; cities: string[]; interests: string[]; target?: AdTarget }> {
  const { token, cfg, plan, setup } = params;
  const meta = META_OBJECTIVE[plan.objective];

  const campaign = await graph<{ id: string }>(token, `${cfg.adAccountId}/campaigns`, {
    form: {
      name: plan.name,
      objective: meta.objective,
      status: 'PAUSED',
      special_ad_categories: '[]',
      daily_budget: toMinor(params.budget, cfg.currency),
      bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    },
  });

  try {
    const [cities, interests] = await Promise.all([
      cityKeys(token, plan.audience.cities),
      interestIds(token, plan.audience.interests),
    ]);
    const target: AdTarget =
      plan.objective === 'leads'
        ? { leadFormId: await makeLeadForm(cfg, plan, setup, params.stamp) }
        : plan.objective === 'installs'
          ? { storeUrl: setup.storeUrl }
          : {};
    const creative = await buildCreative(token, cfg, plan, params.source, params.stamp, target);

    const targeting = {
      // Only the phones the app installs on.
      ...(plan.objective === 'installs' ? { user_os: ['Android'], device_platforms: ['mobile'] } : {}),
      geo_locations: cities.length
        ? { cities: cities.map((c) => ({ key: c.key, radius: 20, distance_unit: 'kilometer' })) }
        : { countries: ['PK'] },
      age_min: plan.audience.ageMin,
      age_max: plan.audience.ageMax,
      ...(plan.audience.genders !== 'all' ? { genders: [plan.audience.genders === 'men' ? 1 : 2] } : {}),
      ...(interests.length ? { flexible_spec: [{ interests }] } : {}),
      // Our ages and cities are meant: do not let Meta widen them on its own.
      targeting_automation: { advantage_audience: 0 },
    };

    // A video bought for engagement is optimised for people who watch it.
    const engagementVideo = plan.objective === 'engagement' && creative.video;
    const start = new Date(Date.now() + 5 * 60_000);
    const end = new Date(start.getTime() + params.plan.days * 86_400_000);
    const adset = await graph<{ id: string }>(token, `${cfg.adAccountId}/adsets`, {
      form: {
        name: `${plan.name} — audience`,
        campaign_id: campaign.id,
        optimization_goal: engagementVideo ? 'THRUPLAY' : setup.counted === false ? 'LINK_CLICKS' : meta.optimization,
        billing_event: 'IMPRESSIONS',
        ...(meta.destination ? { destination_type: engagementVideo ? 'ON_VIDEO' : meta.destination } : {}),
        ...(setup.promoted ? { promoted_object: JSON.stringify(setup.promoted) } : {}),
        targeting: JSON.stringify(targeting),
        start_time: start.toISOString(),
        end_time: end.toISOString(),
        status: 'ACTIVE',
      },
    });

    const ad = await graph<{ id: string }>(token, `${cfg.adAccountId}/ads`, {
      form: { name: plan.name, adset_id: adset.id, creative: JSON.stringify(creative.spec), status: 'ACTIVE' },
    });

    // Everything below the campaign is live; the campaign is the one switch.
    if (params.launch) await graph(token, campaign.id, { form: { status: 'ACTIVE' } });

    return {
      campaignId: campaign.id,
      adsetId: adset.id,
      adId: ad.id,
      video: creative.video,
      previewUrl: creative.previewUrl,
      cities: cities.map((c) => c.name),
      interests: interests.map((i) => i.name),
      target,
    };
  } catch (e) {
    // A half-built campaign is clutter at best and a surprise at worst.
    await graph(token, campaign.id, { form: { status: 'DELETED' } }).catch(() => undefined);
    throw e;
  }
}

/**
 * The same plan and limit as Meta's, on YouTube or TikTok: render the reel, put
 * it where that network needs it, and make the campaign. A new reel unless the
 * owner has already approved one (`made`), in which case that is the reel —
 * approving a video and then uploading a different one would make the approval
 * meaningless.
 */
async function createVideoCampaign(params: {
  network: VideoNetwork;
  cfg: AdsConfig;
  plan: AdPlanSpec;
  budget: number;
  launch: boolean;
  stamp: string;
  made?: { video: StoredFile; still: Buffer };
}) {
  const { network, cfg, plan, stamp } = params;
  const accent = accentFor(isHouse() ? null : currentWorkspace());
  const dir = await mkdtemp(path.join(tmpdir(), 'velocity-ad-'));
  try {
    const { video, still } = params.made ?? (await renderAdReel(plan, stamp, dir, accent));
    await assertTextSafe(JSON.stringify(plan), 'generated video advertising creative');
    await inspectVideo(await downloadAsset(asAsset(video, 'video')));
    await inspectImage(still);
    const preview = await storeFile({ path: wsPath(`socialAds/${stamp}/preview.jpg`), bytes: still, contentType: 'image/jpeg' });
    // Square, with the brand's name on it: what both networks show as who the ad is from.
    const { default: sharp } = await import('sharp');
    const card = await renderStill(planStill({ headline: brandName(), aspect: '4:5', layout: 'top' }), { accent });
    const badge = await sharp(card).extract({ left: 0, top: 0, width: 1080, height: 1080 }).resize(512, 512).jpeg().toBuffer();
    const input = {
      plan,
      budget: params.budget,
      currency: cfg.currency,
      link: cfg.link,
      brand: brandName(),
      market: marketName(),
      launch: params.launch,
      stamp,
      endMs: Date.now() + plan.days * 86_400_000,
    };

    let campaignId: string;
    if (network === 'youtube') {
      const channel = await loadCredentials('youtube');
      if (!channel) throw new HttpsError('failed-precondition', 'Connect your YouTube channel first: the ad has to be a video on it.');
      const media = [{ kind: 'video', provider: 'desk', model: null, jobId: null, storagePath: video.path, url: video.url, slide: 0 }] as unknown as MediaAsset[];
      const uploaded = await publishTo('youtube', channel, { format: 'reel', media, caption: plan.primaryText, title: plan.headline, tags: [], privacy: 'unlisted' });
      await youtubeProcessed(channel, uploaded.id);
      campaignId = await createOnYouTube({ ...input, youtubeId: uploaded.id, logo: badge });
    } else {
      const avatar = await storeFile({ path: wsPath(`socialAds/${stamp}/avatar.jpg`), bytes: badge, contentType: 'image/jpeg' });
      campaignId = await createOnTikTok({ ...input, videoUrl: video.url, coverUrl: preview.url, avatarUrl: avatar.url });
    }
    return { campaignId, adsetId: '', adId: '', video: true, previewUrl: preview.url, cities: plan.audience.cities, interests: [] as string[] };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ── a fresh creative for a tired campaign ───────────────────────────────────

/** What the desk keeps on a campaign it made, beyond what Meta reports. */
interface CampaignDoc {
  managed?: boolean;
  xAccountId?: string;
  safetyPolicyVersion?: number;
  status?: string;
  name?: string;
  objectiveKind?: AdObjective;
  video?: boolean;
  dailyBudget?: number | null;
  lastScaledMs?: number | null;
  endMs?: number | null;
  verdict?: Verdict | null;
  adsetId?: string;
  adId?: string;
  /** The ad a fresh creative replaces, paused once the new one is approved. */
  retireAdId?: string | null;
  plan?: AdPlanSpec;
  previewUrl?: string | null;
  /** What the ad opens, for its next creative. */
  leadFormId?: string | null;
  storeUrl?: string | null;
  refreshes?: number;
  lastRefreshMs?: number | null;
  /** Why its views cost what they do this week, and where its money buys least (`adsCost.ts`). */
  cost?: CostRead | null;
  /** When the expert last stopped a platform for it: a targeting change restarts learning, so once a week at most. */
  trimmedAtMs?: number | null;
}

/** How long after one platform cut the expert waits before it may make another. */
const TRIM_EVERY_MS = 7 * 86_400_000;

/** One campaign as the sync judged it, for the account review. */
interface Judged {
  name: string;
  objective: AdObjective;
  verdict: Verdict;
  week: AdMetrics;
  managed: boolean;
  cost: CostRead | null;
}

/** The waste, as one line: what was stopped (or should be) and why. */
function wasteDetail(w: NonNullable<CostRead['waste']>, currency: string): string {
  return `stopped showing on ${w.label}: ${money(w.weekSpend, currency)} there last week bought ${
    w.timesDearer === null ? 'nothing' : `results at ${w.timesDearer}× the campaign's price`
  }, about ${money(w.saveWeek, currency)} a week better spent elsewhere`;
}

/**
 * Stop showing an ad set on one platform: its targeting read back from Meta,
 * the platform taken out, and the rest left exactly as it was. Returns false
 * when the cut would leave nothing worth running (see `withoutPlatform`).
 */
async function trimPlatform(token: string, adsetId: string, platform: string): Promise<boolean> {
  const { targeting } = await graph<{ targeting?: Record<string, unknown> }>(token, `${adsetId}?fields=targeting`);
  const next = withoutPlatform(targeting ?? {}, platform);
  if (!next) return false;
  await graph(token, adsetId, { form: { targeting: JSON.stringify(next) } });
  return true;
}

/**
 * The expert's rewrite of a worn-out creative: a different hook, opening line
 * and picture for the same offer and the same people — the targeting and the
 * money are not what wore out, so they are held to the old plan. Null without a
 * model, or when it only says the same thing again: re-rendering the same words
 * changes nothing.
 */
async function rewriteCreative(plan: AdPlanSpec, verdict: Verdict, cfg: AdsConfig): Promise<AdPlanSpec | null> {
  if (!modelReady()) return null;
  const settings = await getSocialSettings();
  try {
    const { data } = await generateJson<Record<string, unknown>>({
      model: settings.textModel,
      system: adsSystem(await adsPerson(), settings),
      what: 'The fresh creative',
      prompt: [
        `This campaign's creative has worn out: ${verdict.headline} ${verdict.reasons.join(' ')}`,
        `What it says now — hook on the picture: "${plan.lines[0] ?? ''}"; ad text: "${plan.primaryText.slice(0, 300)}"; headline: "${plan.headline}".`,
        researchBlock(await planningResearch()),
        'Write a new version for the same offer and the same people: a different hook, a different first line, a different picture idea. Answer with ONE JSON object: { "primaryText": "the ad text, the first line carries it", "headline": "40 characters or fewer", "lines": ["hook", "line", "line"], "why": "one or two sentences: what changed and why it should stop thumbs again" }',
      ]
        .filter(Boolean)
        .join('\n\n'),
    });
    const next = normalisePlan(
      { ...data, name: plan.name, objective: plan.objective, audience: plan.audience, dailyBudget: plan.dailyBudget, days: plan.days, format: plan.format, cta: plan.cta },
      plan,
      cfg.maxDays,
    );
    return next.lines[0] && next.lines[0] !== plan.lines[0] ? next : null;
  } catch (e) {
    logger.warn('ads: the creative rewrite failed', { error: (e as Error).message });
    return null;
  }
}

/**
 * Put a fresh creative into a campaign: a new ad in the same ad set, beside
 * the old one. The old ad is paused by the next reading once Meta has approved
 * the new one, so the campaign never sits dark through a review. Returns the
 * line for the log, or null when there was nothing better to say.
 */
async function refreshCreative(
  token: string,
  cfg: AdsConfig,
  campaignId: string,
  doc: CampaignDoc,
  verdict: Verdict,
): Promise<string | null> {
  if (!doc.adsetId || !doc.plan) return null;
  const plan = await rewriteCreative(doc.plan, verdict, cfg);
  if (!plan) return null;
  const version = (doc.refreshes ?? 0) + 2;
  const creative = await buildCreative(token, cfg, plan, { kind: 'make' }, `${Date.now()}`, doc);
  const ad = await graph<{ id: string }>(token, `${cfg.adAccountId}/ads`, {
    form: { name: `${plan.name} — v${version}`, adset_id: doc.adsetId, creative: JSON.stringify(creative.spec), status: 'ACTIVE' },
  });
  await campaignRef(campaignId).set(
    {
      plan,
      adId: ad.id,
      retireAdId: doc.adId ?? null,
      previewUrl: creative.previewUrl ?? doc.previewUrl ?? null,
      refreshes: version - 1,
      lastRefreshMs: Date.now(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return `new creative v${version}: "${plan.lines[0]}"`;
}

// ── reading and steering ────────────────────────────────────────────────────

const OBJECTIVE_KIND: Record<string, AdObjective> = {
  OUTCOME_TRAFFIC: 'traffic',
  LINK_CLICKS: 'traffic',
  OUTCOME_AWARENESS: 'awareness',
  REACH: 'awareness',
  BRAND_AWARENESS: 'awareness',
  OUTCOME_ENGAGEMENT: 'engagement',
  POST_ENGAGEMENT: 'engagement',
  VIDEO_VIEWS: 'engagement',
  // Not OUTCOME_SALES: Meta files catalogue, chat and call campaigns under it too, and those report no website sale.
  OUTCOME_LEADS: 'leads',
  LEAD_GENERATION: 'leads',
  OUTCOME_APP_PROMOTION: 'installs',
  APP_INSTALLS: 'installs',
};

interface CampaignRow {
  id: string;
  name: string;
  objective: string;
  status: string;
  effective_status: string;
  daily_budget?: string;
  created_time?: string;
  stop_time?: string;
}

/** Read every campaign in the account, judge it, and steer the desk's own. */
async function syncAds(): Promise<string> {
  const { cfg, token } = await ready();
  const bench = await benchmarksNow(cfg);
  const now = Date.now();
  const act = cfg.adAccountId!;

  const insightFields =
    'campaign_id,spend,impressions,reach,frequency,inline_link_clicks,actions,action_values,video_thruplay_watched_actions';
  const [campaigns, lifetime, week, series, ads, accountWeek] = await Promise.all([
    graph<{ data: CampaignRow[] }>(
      token,
      `${act}/campaigns?fields=id,name,objective,status,effective_status,daily_budget,created_time,stop_time&limit=100`,
    ),
    graph<{ data: (InsightRow & { campaign_id: string })[] }>(
      token,
      `${act}/insights?level=campaign&date_preset=maximum&limit=200&fields=${insightFields}`,
    ),
    graph<{ data: (InsightRow & { campaign_id: string })[] }>(
      token,
      `${act}/insights?level=campaign&date_preset=last_7d&limit=200&fields=${insightFields}`,
    ),
    graph<{ data: (InsightRow & { date_start: string })[] }>(
      token,
      `${act}/insights?level=account&date_preset=last_14d&time_increment=1&fields=spend,impressions,reach,inline_link_clicks`,
    ),
    graph<{
      data: { id: string; campaign_id: string; effective_status: string; ad_review_feedback?: { global?: Record<string, string> } }[];
    }>(token, `${act}/ads?fields=id,campaign_id,effective_status,ad_review_feedback&limit=200`),
    // The week for the whole account, asked for at account level: people reached
    // by two campaigns are one person, and summing campaign reach would count
    // them twice and make "seen per person" look healthier than it is.
    graph<{ data?: InsightRow[] }>(
      token,
      `${act}/insights?level=account&date_preset=last_7d&fields=spend,impressions,reach,inline_link_clicks,actions,action_values`,
    ),
  ]);

  // Why it costs what it does: the same week cut by placement, by age and gender and by region, and every ad's
  // rankings. Extra reads, so one Meta refuses never stops the sync — the campaign is judged without it.
  const cutFields = 'campaign_id,spend,impressions,reach,inline_link_clicks,actions,video_thruplay_watched_actions';
  const extra = <R>(what: string, path: string) =>
    graph<{ data?: R[] }>(token, path).then(
      (r) => r.data ?? [],
      (e: Error) => {
        logger.warn('ads: a breakdown read failed', { what, error: e.message });
        return [] as R[];
      },
    );
  const [byPlacement, byPeople, byRegion, rankings] = await Promise.all([
    extra<BreakdownRow>('placement', `${act}/insights?level=campaign&date_preset=last_7d&limit=500&breakdowns=publisher_platform,platform_position&fields=${cutFields}`),
    extra<BreakdownRow>('people', `${act}/insights?level=campaign&date_preset=last_7d&limit=500&breakdowns=age,gender&fields=${cutFields}`),
    extra<BreakdownRow>('region', `${act}/insights?level=campaign&date_preset=last_7d&limit=500&breakdowns=region&fields=${cutFields}`),
    extra<RankingRow>(
      'rankings',
      `${act}/insights?level=ad&date_preset=last_7d&limit=500&fields=campaign_id,impressions,quality_ranking,engagement_rate_ranking,conversion_rate_ranking`,
    ),
  ]);

  const byId = <R extends { campaign_id: string }>(rows: R[]) => new Map(rows.map((r) => [r.campaign_id, r]));
  const life = byId(lifetime.data ?? []);
  const recent = byId(week.data ?? []);
  // The owner's own store, when connected: the orders each campaign really brought (store.ts).
  const store = await storeSales().catch(() => null);

  let committed = await committedDaily();
  const actions: string[] = [];
  const judged: Judged[] = [];

  for (const c of campaigns.data ?? []) {
    const ref = campaignRef(c.id);
    const mine = (await ref.get()).data() as CampaignDoc | undefined;
    const managed = mine?.managed === true;
    const objective = (managed ? mine?.objectiveKind : undefined) ?? OBJECTIVE_KIND[c.objective] ?? 'traffic';
    const resultAction = resultActionFor(c.objective, mine?.video, objective);
    const lifetimeM = metricsFrom(life.get(c.id) ?? {}, resultAction, cfg.valuePerConversion);
    const metaWeek = metricsFrom(recent.get(c.id) ?? {}, resultAction, cfg.valuePerConversion);
    const weekM = store ? withStoreSales(metaWeek, store.byCampaign[c.id], store.currency, cfg.currency) : metaWeek;
    const dailyBudget = c.daily_budget ? fromMinor(Number(c.daily_budget), cfg.currency) : null;
    const endMs = c.stop_time ? Date.parse(c.stop_time) : (mine?.endMs ?? null);
    const active = c.effective_status === 'ACTIVE' && !(endMs && endMs < now);

    const verdict = diagnose({
      objective,
      // The last week is what the campaign is doing now; a young one only has its lifetime.
      m: weekM.impressions >= 1000 ? weekM : lifetimeM,
      bench,
      currency: cfg.currency,
      active,
      dailyBudget,
      ageHours: c.created_time ? (now - Date.parse(c.created_time)) / 3600_000 : 999,
      lastScaledMs: mine?.lastScaledMs ?? null,
      nowMs: now,
      valuePerConversion: cfg.valuePerConversion,
    });

    const of = <R extends { campaign_id?: string }>(rows: R[]) => rows.filter((r) => r.campaign_id === c.id);
    const placed = of(byPlacement);
    const cost: CostRead | null =
      weekM.impressions >= 1000
        ? readCost({
            atMs: now,
            week: weekM,
            band: bench?.cpm ?? null,
            currency: cfg.currency,
            placements: slicesFrom(
              placed,
              (r) => `${r.publisher_platform}/${r.platform_position}`,
              (r) => placementLabel(r.publisher_platform ?? '', r.platform_position),
              resultAction,
            ),
            platforms: slicesFrom(placed, (r) => r.publisher_platform ?? '', (r) => placementLabel(r.publisher_platform ?? ''), resultAction),
            people: slicesFrom(of(byPeople), (r) => `${r.gender}/${r.age}`, (r) => peopleLabel(r.gender ?? '', r.age ?? ''), resultAction),
            regions: slicesFrom(of(byRegion), (r) => r.region ?? '', (r) => r.region ?? '', resultAction),
            quality: worstRanking(of(rankings), 'quality_ranking'),
            engagement: worstRanking(of(rankings), 'engagement_rate_ranking'),
            conversion: worstRanking(of(rankings), 'conversion_rate_ranking'),
          })
        : null;

    const rejected = (ads.data ?? []).filter((a) => a.campaign_id === c.id && a.effective_status === 'DISAPPROVED');
    const inReview = (ads.data ?? []).some((a) => a.campaign_id === c.id && a.effective_status === 'PENDING_REVIEW');
    const update: Record<string, unknown> = {
      id: c.id,
      name: c.name,
      objective: c.objective,
      objectiveKind: objective,
      status: c.status,
      effectiveStatus: c.effective_status,
      managed,
      dailyBudget,
      endMs,
      lifetime: lifetimeM,
      week: weekM,
      // Where its conversions came from when Meta saw none: the store's own orders.
      salesFrom: weekM === metaWeek ? null : 'store',
      verdict,
      cost,
      review: inReview
        ? 'In Meta review'
        : rejected.length
          ? `Rejected by Meta: ${rejected
              .flatMap((a) => Object.values(a.ad_review_feedback?.global ?? {}))
              .join(' ')
              .slice(0, 400) || 'no reason given'}`
          : null,
      syncedAtMs: now,
      updatedAt: FieldValue.serverTimestamp(),
    };

    // A refreshed campaign's old creative steps aside once Meta has approved the
    // new one — finishing a change already made, so it does not wait on the mode.
    if (mine?.retireAdId) {
      const takenOver = (ads.data ?? []).some(
        (a) => a.campaign_id === c.id && a.id !== mine.retireAdId && a.effective_status === 'ACTIVE',
      );
      if (takenOver) {
        await graph(token, mine.retireAdId, { form: { status: 'PAUSED' } }).catch(() => undefined);
        update.retireAdId = null;
      }
    }

    // What the desk did on its own this pass, recorded together so one record never overwrites another.
    const auto: { atMs: number; kind: string; detail: string }[] = [];
    // The desk steers only what it made, and only when the owner said it may.
    if (managed && cfg.mode === 'direct' && active) {
      if (verdict.action.kind === 'pause') {
        await graph(token, c.id, { form: { status: 'PAUSED' } });
        update.status = 'PAUSED';
        committed -= dailyBudget ?? 0;
        actions.push(`Paused "${c.name}" — ${verdict.headline}`);
        auto.push({ atMs: now, kind: 'pause', detail: verdict.action.why });
      } else if (verdict.action.kind === 'scale' && dailyBudget) {
        const { budget } = clampBudget({
          requested: verdict.action.to,
          cap: cfg.dailyCap,
          committed: committed - dailyBudget,
          minDaily: minDailyFor(cfg.currency),
          currency: cfg.currency,
        });
        if (budget && budget > dailyBudget) {
          await graph(token, c.id, { form: { daily_budget: toMinor(budget, cfg.currency) } });
          committed += budget - dailyBudget;
          update.dailyBudget = budget;
          update.lastScaledMs = now;
          actions.push(`Raised "${c.name}" to ${money(budget, cfg.currency)} a day — ${verdict.headline}`);
          auto.push({ atMs: now, kind: 'scale', detail: `${money(dailyBudget, cfg.currency)} → ${money(budget, cfg.currency)} a day` });
        }
      } else if (
        verdict.action.kind === 'refresh' &&
        !mine?.retireAdId &&
        (mine?.refreshes ?? 0) < MAX_REFRESHES &&
        now - (mine?.lastRefreshMs ?? 0) >= REFRESH_EVERY_MS
      ) {
        // Improving it, not just judging it: a worn-out creative gets a new one.
        const did = await refreshCreative(token, cfg, c.id, mine ?? {}, verdict).catch((e) => {
          logger.warn('ads: could not refresh a creative', { campaign: c.id, error: (e as Error).message });
          return null;
        });
        if (did) {
          actions.push(`Refreshed "${c.name}" — ${did}.`);
          auto.push({ atMs: now, kind: 'refresh', detail: did });
        }
      }

      // Where its money buys least: a platform buying results at twice the price or more is stopped,
      // once a week at most, because a targeting change restarts Meta's learning.
      const waste = cost?.waste;
      if (waste && mine?.adsetId && update.status !== 'PAUSED' && now - (mine.trimmedAtMs ?? 0) >= TRIM_EVERY_MS) {
        const did = await trimPlatform(token, mine.adsetId, waste.platform).catch((e: Error) => {
          logger.warn('ads: could not stop a platform', { campaign: c.id, platform: waste.platform, error: e.message });
          return false;
        });
        if (did) {
          update.trimmedAtMs = now;
          const detail = wasteDetail(waste, cfg.currency);
          actions.push(`"${c.name}": ${detail}.`);
          auto.push({ atMs: now, kind: 'trim', detail });
        }
      }
    }
    if (auto.length) update.autoActions = FieldValue.arrayUnion(...auto);

    await ref.set(update, { merge: true });
    judged.push({ name: c.name, objective, verdict, week: weekM, managed, cost });
  }

  // The account at a glance, for the console's chart and tiles.
  const daily = (series.data ?? []).map((r) => {
    const m = metricsFrom(r, 'link_click');
    return { date: r.date_start, spend: m.spend, impressions: m.impressions, linkClicks: m.linkClicks };
  });
  const totals = metricsFrom(accountWeek.data?.[0] ?? {}, 'link_click', cfg.valuePerConversion);

  // Our own rides over the same week as Meta's last_7d: the seven days before today.
  // Only Velocity's desk has rides to count; a customer's orders are not ours to see.
  const rides = !isHouse()
    ? null
    : await statsFor(dateRange(8, now).slice(0, 7), now).catch((e) => {
        logger.warn('ads: could not read our own rides for cost per order', { error: (e as Error).message });
        return null;
      });
  // Blended means every ad rupee: Google's and TikTok's spend over the same seven days, when connected.
  const google = rides ? await googleAdsSpend(cfg.currency) : null;
  const tiktok = rides ? await tiktokAdsSpend(cfg.currency) : null;
  const returns = rides
    ? blended({
        spend: totals.spend + (google ?? 0) + (tiktok ?? 0),
        currency: cfg.currency,
        orders: rides.reduce((n, d) => n + d.tripsCompleted, 0),
        commission: rides.reduce((n, d) => n + d.commission, 0),
      })
    : null;

  const status = `${judged.filter((j) => j.verdict.grade !== 'idle').length} running of ${judged.length}.${
    actions.length ? ` ${actions.join(' ')}` : ''
  }`;
  const patch: Record<string, unknown> = {
    account: { daily, week: totals, committed, bench, blended: returns },
    lastSyncAtMs: now,
    lastSyncStatus: status.slice(0, 600),
  };

  await goalsNow(cfg);
  // Not waiting to be asked: with nothing of the desk's running, it proposes something.
  const proposed = await proposeIfIdle(cfg, now);
  if (proposed) patch.lastSyncStatus = `${status} ${proposed}`.slice(0, 600);

  // The expert's read of the whole account, once a day.
  if (!cfg.review || now - cfg.review.atMs > 20 * 3600_000) {
    patch.review = await reviewAccount(cfg, judged, totals, returns);
  }
  await sdb.doc(CONFIG_PATH).set(patch, { merge: true });
  return status;
}

/**
 * Money behind a post that is already live. Closed until such a post can go through the safety check again:
 * `launchCampaign` refuses it, so the expert does not propose it either. The website's `TAKES_UNSCREENED` opens with this.
 */
const BOOSTS_LIVE_POSTS: boolean = false;

/** How long the expert waits after one proposal before it makes another. */
const PROPOSE_EVERY_MS = 7 * 86_400_000;

/**
 * The expert does not wait to be asked. When none of the desk's own campaigns
 * is running, waiting for an Approve, or already drawn and waiting to be looked
 * at, it proposes one — at most once a week, and in one of two ways:
 *
 *  - **Boosting our best recent Instagram post** — the cheapest result there is,
 *    because it already proved it lands with nobody paying for it. This one may
 *    be created: it is the owner's own published post, so they have seen the
 *    creative. `ask` mode still creates it paused for an Approve; `direct`
 *    launches it inside the daily limit, which is what that mode is for.
 *  - **A campaign the desk draws itself**, from the month plan, when there is no
 *    post worth boosting. This one is only ever a draft (`adDrafts`). The owner
 *    has never seen it, and a creative that writes itself at three in the
 *    morning and files itself at Meta under their brand name is the thing this
 *    desk is not allowed to do.
 *
 * Every rupee still goes through `clampBudget` either way.
 */
async function proposeIfIdle(cfg: AdsConfig, now: number): Promise<string | null> {
  if (!cfg.pageId || !cfg.mode || cfg.dailyCap <= 0 || !cfg.link) return null;
  if (now - (cfg.lastProposalAtMs ?? 0) < PROPOSE_EVERY_MS) return null;
  const ours = (await sdb.collection('socialAds').where('managed', '==', true).get()).docs.map(
    (d) => d.data() as CampaignDoc & { status?: string; approval?: string },
  );
  if (ours.some((c) => (c.status === 'ACTIVE' && !(c.endMs && c.endMs < now)) || c.approval === 'pending')) return null;
  // A proposal the owner has not looked at yet is a proposal. Without this the
  // expert would draw a fresh one every three hours and bury them in drafts.
  if (!(await sdb.collection('adDrafts').limit(1).get()).empty) return null;

  const read = BOOSTS_LIVE_POSTS ? await latestPageRead().catch(() => null) : null;
  const best = (read?.best ?? []).find(
    // Instagram media ids are all digits; that is also the only kind Meta boosts as a post.
    (p) => /^\d{5,40}$/.test(p.mediaId) && p.multiple >= 1.5 && now - p.postedAtMs < 30 * 86_400_000,
  );
  const idea = best ? null : (((await planRef(dayKey(now).slice(0, 7)).get()).data() as MonthPlan | undefined)?.ads?.[0] ?? null);
  if (!best && !idea) return null;

  // Before trying, so one that fails is not retried — and its model calls paid for — every three hours.
  await sdb.doc(CONFIG_PATH).set({ lastProposalAtMs: now }, { merge: true });
  const goal = isHouse() ? 'install the app and book a ride' : 'become customers';
  const brief = best
    ? `Boost our best recent Instagram post — on its own it reached ${best.multiple}x our usual audience: "${best.hook.slice(0, 160)}". Put money behind it to reach new people in ${marketName()} who would ${goal}.`
    : `${idea} (from this month's plan)`;
  try {
    // Boosting a post the owner published is a campaign the desk may make: they
    // have seen that creative, and `mode` decides whether it waits paused.
    // Anything the desk would *draw itself* is a draft, because the owner has
    // never seen it and should not meet it for the first time at Meta.
    if (best) {
      const made = await launchCampaign({
        brief,
        by: 'meta-ad-expert',
        days: Math.min(7, cfg.maxDays),
        source: { kind: 'boost' as const, mediaId: best.mediaId },
      });
      return `Proposed "${made.plan.name}" (boosting our best post, ${best.multiple}x our normal) — ${
        made.launched ? `live at ${money(made.budget, cfg.currency)} a day` : 'waiting for your Approve'
      }.`;
    }
    const drafted = await draftCampaign({ brief, by: 'meta-ad-expert', days: Math.min(7, cfg.maxDays) });
    return `Drew a campaign from this month's plan — "${drafted.plan.name}", ${money(drafted.budget, cfg.currency)} a day. Nothing is at Meta: it is waiting for you to look at it on the Ads page.`;
  } catch (e) {
    logger.warn('ads: the expert could not propose a campaign', { error: (e as Error).message });
    return `Tried to propose a campaign but could not: ${(e as Error).message}`.slice(0, 300);
  }
}

/** A few sentences on the whole account: what is working, where the next rupee goes. */
async function reviewAccount(
  cfg: AdsConfig,
  judged: Judged[],
  totals: AdMetrics,
  returns: Blended | null,
): Promise<AdsConfig['review']> {
  const live = judged.filter((j) => j.verdict.grade !== 'idle');
  const business =
    returns && totals.spend > 0
      ? `Across the whole business that week (blended — every completed ride, not only ones the ads brought): ` +
        `${returns.orders.toLocaleString('en-PK')} rides and ${money(returns.commission, 'PKR')} commission, so ` +
        `${returns.orders ? money(returns.costPerOrder, cfg.currency) : 'no rides to count'} of ads per order and ` +
        `ROAS ${returns.roas === null ? 'n/a' : returns.roas.toFixed(2)} (commission ÷ spend; 1.0 is break-even).`
      : totals.conversions
        ? `What the ads bought that week, as Meta saw it: ${totals.conversions.toLocaleString('en-PK')} conversions at ` +
          `${money(totals.costPerConversion ?? 0, cfg.currency)} each` +
          (totals.roas != null ? `, ROAS ${totals.roas.toFixed(2)} (worth ÷ spend; 1.0 is break-even).` : '.')
        : '';
  const local = (): AdsConfig['review'] => ({
    atMs: Date.now(),
    summary: live.length
      ? `${live.length} campaign${live.length === 1 ? '' : 's'} running: ${['good', 'ok', 'bad', 'learning']
          .map((g) => `${live.filter((j) => j.verdict.grade === g).length} ${g === 'good' ? 'winning' : g === 'bad' ? 'underperforming' : g}`)
          .join(', ')}. ${money(totals.spend, cfg.currency)} spent this week. ${business}`.trim()
      : 'Nothing is running. The expert proposes a campaign on its own once a week — or tell it what you want an ad to do.',
    moves: [
      ...live.filter((j) => j.verdict.action.kind !== 'none').map((j) => `${j.name}: ${(j.verdict.action as { why: string }).why}`),
      ...live.filter((j) => j.cost?.waste).map((j) => `${j.name}: ${wasteDetail(j.cost!.waste!, cfg.currency).replace(/^stopped/, 'stop')}.`),
    ],
    engine: 'local',
  });
  if (!modelReady() || !live.length) return local();

  const settings = await getSocialSettings();
  const table = live
    .map(
      (j) =>
        `- ${j.name} (${j.objective}${j.managed ? ', made by the desk' : ''}): ${money(j.week.spend, cfg.currency)} this week, ` +
        `${j.week.results} results, CTR ${j.week.ctr.toFixed(2)}%, CPC ${money(j.week.cpc, cfg.currency)}, CPM ${money(j.week.cpm, cfg.currency)}, ` +
        `frequency ${j.week.frequency.toFixed(1)}` +
        (j.week.conversions ? `, ${j.week.conversions} conversions at ${money(j.week.costPerConversion ?? 0, cfg.currency)}` : '') +
        (j.week.roas != null ? `, ROAS ${j.week.roas.toFixed(2)}` : '') +
        ` — verdict: ${j.verdict.headline}` +
        (j.cost && j.cost.level !== 'unknown' ? ` CPM is ${j.cost.level}: ${j.cost.reasons.join(' ')}` : '') +
        (j.cost?.waste ? ` Waste: ${wasteDetail(j.cost.waste, cfg.currency).replace(/^stopped/, 'stop')}.` : ''),
    )
    .join('\n');
  try {
    const market = researchBlock(await planningResearch());
    const { data } = await generateJson<{ summary?: string; moves?: string[] }>({
      model: settings.textModel,
      system: adsSystem(await adsPerson(), settings),
      prompt: [
        `The paid account this week (${cfg.currency}; daily limit ${money(cfg.dailyCap, cfg.currency)}):\n${table}`,
        business,
        market ? `${market}\n\nRead the market and the competition before you suggest a move — an angle everyone else is already running is not one.` : '',
        `Write the morning note to the owner. Say which campaign is doing best and that it keeps running untouched. ONE JSON object: { "summary": "3–5 plain sentences: how it is going and where the next rupee should go", "moves": ["one concrete move", ...] (at most 4) }. Use only the numbers above.`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      what: 'The ads review',
    });
    return {
      atMs: Date.now(),
      summary: (data.summary ?? '').slice(0, 1200) || local()!.summary,
      moves: (data.moves ?? []).filter((m) => typeof m === 'string').slice(0, 4).map((m) => m.slice(0, 300)),
      engine: activeEngine(),
    };
  } catch (e) {
    logger.warn('ads: the review failed, using the local one', { error: (e as Error).message });
    return local();
  }
}

/** Run a sync and record a failure on the config rather than throwing it away. */
async function syncAndRecord(): Promise<string> {
  try {
    return await syncAds();
  } catch (e) {
    const message =
      e instanceof AdsError && e.expired
        ? 'The Facebook sign-in for ads has expired. Sign in again on Connected accounts — or paste a never-expiring System User token there.'
        : (e as Error).message;
    await sdb.doc(CONFIG_PATH).set({ lastSyncAtMs: Date.now(), lastSyncStatus: `Failed: ${message}`.slice(0, 600) }, { merge: true });
    throw e;
  }
}

// ── the schedule and the console ────────────────────────────────────────────

/**
 * Every three hours: read the numbers, judge them, steer what the desk may.
 * 2GiB and nine minutes because steering now includes drawing a fresh
 * creative — a picture, or a reel cut with ffmpeg — for a worn-out campaign.
 */
export const socialAdsSync = onSchedule(
  { schedule: 'every 3 hours', timeZone: 'Asia/Karachi', region: REGION, timeoutSeconds: 540, memory: '2GiB' },
  () =>
    forEachWorkspace('ads', async () => {
      const cfg = await adsConfig();
      await syncVideoCampaigns(cfg.currency);
      if (!cfg.adAccountId) return;
      await syncAndRecord().catch((e) => logger.error('ads: sync failed', { error: (e as Error).message }));
    }),
);

export const adminSyncAds = deskCall('ads', { timeoutSeconds: 540, memory: '2GiB' }, async () => {
  try {
    const cfg = await adsConfig();
    await syncVideoCampaigns(cfg.currency);
    if (!cfg.adAccountId) return { ok: true, status: 'Connected ad network reports refreshed.' };
    return { ok: true, status: await syncAndRecord() };
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('failed-precondition', (e as Error).message);
  }
});

export const adminSetAdsSettings = deskCall('ads', async (req) => {
  const ctx = requireAuth(req);
  const parsed = z
    .object({
      mode: z.enum(['ask', 'direct']).optional(),
      dailyCap: z.number().min(0).max(10_000_000).optional(),
      maxDays: z.number().int().min(1).max(30).optional(),
      link: z.string().url().startsWith('https://').max(500).optional(),
      valuePerConversion: z.number().min(0).max(100_000_000).optional(),
      privacyUrl: z.union([z.literal(''), z.string().url().startsWith('https://').max(500)]).optional(),
    })
    .safeParse(req.data ?? {});
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid ads settings.');
  await sdb.doc(CONFIG_PATH).set({ ...parsed.data, updatedBy: ctx.uid, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true, config: await adsConfig() };
});

/**
 * "Make an ad" — the brief in, a campaign at Meta out.
 *
 * Launched straight away when the owner chose `direct` (or ticked "launch" on
 * this one), otherwise created paused and waiting for Approve. Either way the
 * budget has already been held to the daily limit by the time Meta hears of it.
 */
export const adminCreateAd = deskCall('ads', { timeoutSeconds: 540, memory: '2GiB' }, async (req) => {
  const ctx = requireAuth(req);
  await rateLimit(ctx.uid, 'adsCreate', 10, 3600);
  const parsed = z
    .object({
      brief: z.string().trim().min(5).max(2000),
      dailyBudget: z.number().positive().max(10_000_000).optional(),
      days: z.number().int().min(1).max(30).optional(),
      source: sourceSchema.optional(),
      launch: z.boolean().optional(),
      network: z.enum(['meta', 'youtube', 'tiktok']).optional(),
      /** The plan the owner designed with the expert; every field is clamped again here. */
      plan: z.record(z.unknown()).optional(),
    })
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Say what the ad should do.');
  return { ok: true, ...(await launchCampaign({ ...parsed.data, by: ctx.uid })) };
});

/** Connect a customer's X Ads account and prepare campaigns within their desk's spending limits. */
export const adminXAds = deskCall('ads', { timeoutSeconds: 300 }, async (req) => {
  const ctx = requireAuth(req);
  const parsed = z
    .discriminatedUnion('action', [
      z.object({ action: z.literal('accounts') }),
      z.object({ action: z.literal('choose'), accountId: z.string().trim().min(3).max(40) }),
      z.object({ action: z.literal('forget') }),
      z.object({
        action: z.literal('promote'),
        // X's own post id, as the publish result gave it.
        tweetId: z.string().trim().regex(/^\d{5,25}$/).optional(),
        adText: z.string().trim().min(1).max(280).optional(),
        authorId: z.string().regex(/^\d{1,20}$/).optional(),
        market: z.string().trim().min(2).max(80).optional(),
        accountId: z.string().trim().min(1).max(40).optional(),
        requestId: z.string().uuid().optional(),
        name: z.string().trim().min(3).max(120),
        dailyBudget: z.number().positive().max(10_000_000).optional(),
        days: z.number().int().min(1).max(30).optional(),
      }),
    ])
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');
  const input = parsed.data;
  const cfg = await adsConfig();

  if (input.action === 'accounts') {
    await rateLimit(ctx.uid, 'xAdsAccounts', 20, 3600);
    return { accounts: await xAdAccounts() };
  }
  if (input.action === 'forget') {
    await db.batch().delete(sdb.doc(X_ADS_SECRET)).set(sdb.doc(CONFIG_PATH), { x: null, xAdsAuthorized: false }, { merge: true }).commit();
    return { ok: true, x: null };
  }
  if (input.action === 'choose') {
    const found = (await xAdAccounts()).find((a) => a.accountId === input.accountId);
    if (!found) throw new HttpsError('failed-precondition', 'Pick one of the ad accounts that X account reaches.');
    const x: XAdsLink = { ...found, connectedBy: ctx.uid, connectedAtMs: Date.now(), lastError: null };
    if (!found.currency) throw new HttpsError('failed-precondition', 'Add an active payment method to this account in X Ads, then try again.');
    await db.runTransaction(async (tx) => {
      const ref = sdb.doc(CONFIG_PATH);
      const current = await tx.get(ref);
      tx.set(ref, { x, ...(!current.get('currency') ? { currency: current.get('dailyCap') ? cfg.currency : x.currency } : {}) }, { merge: true });
    });
    return { ok: true, x };
  }

  if (!!input.tweetId === !!input.adText) throw new HttpsError('invalid-argument', 'Select one X post or enter the text for a new ad.');
  // The only ad text on these three networks the customer writes rather than
  // points at: a promoted post is already public on their own account.
  if (input.adText) await assertTextSafe(input.adText, 'ad text written by the customer');
  if (!cfg.mode) throw new HttpsError('failed-precondition', 'Choose an approval mode on the Ads page first.');
  const request = sdb.collection('socialXAdRequests').doc(input.requestId ?? randomUUID());
  const existing = async () => {
    const saved = (await request.get()).get('result');
    if (saved) return saved;
    throw new HttpsError('aborted', 'This X campaign is being prepared. Check the Ads page before trying again.');
  };
  const previous = await request.get();
  if (previous.exists && (previous.get('result') || previous.get('preparingUntil') > Date.now())) return existing();
  await rateLimit(ctx.uid, 'xAdsPromote', 10, 3600);
  const days = Math.min(input.days ?? 3, cfg.maxDays);
  const committed = await committedDaily();
  const asked = input.dailyBudget ?? minDailyFor(cfg.currency);
  const budget = Math.floor(Math.min(asked, cfg.dailyCap - committed) * 1_000_000) / 1_000_000;
  if (budget <= 0) throw new HttpsError('failed-precondition', 'Your daily limit has no room for this campaign.');
  const note = budget < asked ? `Budget limited to ${cfg.currency} ${budget} per day.` : null;
  const accountId = input.accountId ?? (await sdb.doc(CONFIG_PATH).get()).get('x.accountId');
  if (!accountId) throw new HttpsError('failed-precondition', 'Connect an X ad account first.');
  try {
    const preparing = { createdAt: FieldValue.serverTimestamp(), preparingUntil: Date.now() + 360_000 };
    if (previous.exists) {
      // A stopped preparation can only have left paused objects. A completed request always has a result.
      await request.update(preparing, { lastUpdateTime: previous.updateTime! });
    } else await request.create(preparing);
  } catch (e) {
    if ([6, 9].includes((e as { code?: number }).code ?? 0)) return existing();
    throw e;
  }
  const market = input.market ?? marketName();
  let created: Awaited<ReturnType<typeof promoteOnX>>;
  try {
    created = await promoteOnX({
      accountId, adText: input.adText, authorId: input.authorId,
      tweetId: input.tweetId,
      budget,
      currency: cfg.currency,
      days,
      name: input.name,
      market,
    });
  } catch (e) {
    await request.delete(); // All external writes so far are paused.
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('failed-precondition', `X refused the campaign: ${(e as Error).message}`);
  }

  const { docId, lineItemId, endMs, tweetId } = created;
  const result = { ok: true, id: docId, launched: false, note, dailyBudget: budget, days };
  const batch = db.batch();
  batch.set(campaignRef(docId),
    {
      id: docId.slice(2),
      network: 'x' as VideoNetwork,
      safetyPolicyVersion: SAFETY_POLICY_VERSION,
      name: input.name,
      objective: 'ENGAGEMENTS',
      objectiveKind: 'engagement' as AdObjective,
      status: 'PAUSED',
      effectiveStatus: 'PAUSED',
      managed: true,
      approval: 'pending',
      dailyBudget: budget,
      endMs, xAccountId: accountId, market,
      adsetId: lineItemId,
      adId: '',
      video: false,
      previewUrl: null,
      // The same word Meta's boost uses: the creative is a post that exists.
      source: { kind: 'boost', postId: tweetId },
      brief: `Promote the post ${tweetId} on X for ${days} day${days === 1 ? '' : 's'}.`,
      plan: null,
      targeting: { cities: [], interests: [] },
      forecast: null,
      targets: null,
      budgetNote: note,
      pretest: null,
      engine: 'the owner asked for it',
      plannedBy: 'Vexa',
      createdBy: ctx.uid,
      createdAtMs: Date.now(),
      lastScaledMs: null,
      verdict: null,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  batch.update(request, { result });
  await batch.commit();
  if (cfg.mode === 'direct') {
    try {
      await videoAdAction(docId, 'launch', ctx.uid, true);
    } catch (e) {
      result.note = `Check the campaign on the Ads page: ${(e as Error).message}`;
      await request.update({ result });
      return result;
    }
    result.launched = true;
    await request.update({ result });
  }
  return result;
});

/**
 * LinkedIn ads: pick the ad account, then put money behind a post that is
 * already up as the company Page.
 *
 * LinkedIn has no "make me an ad" path worth having — a sponsored update is a
 * post that exists — so there is no ad-text branch here, only a post URN that
 * the publish result already gave us. Everything LinkedIn creates is PAUSED and
 * the campaign lands with `approval: 'pending'`, so the owner's approval mode
 * decides whether anything starts, exactly as it does for Meta and X.
 */
export const adminLinkedinAds = deskCall('ads', { timeoutSeconds: 300 }, async (req) => {
  const ctx = requireAuth(req);
  const parsed = z
    .discriminatedUnion('action', [
      z.object({ action: z.literal('accounts') }),
      z.object({ action: z.literal('choose'), accountId: z.string().trim().min(3).max(40) }),
      z.object({ action: z.literal('forget') }),
      z.object({
        action: z.literal('promote'),
        // The URN the publish result gave, e.g. urn:li:share:7280…
        postUrn: z.string().trim().regex(/^urn:li:(share|ugcPost|activity):\d{5,30}$/),
        market: z.string().trim().min(2).max(80).optional(),
        accountId: z.string().trim().min(1).max(40).optional(),
        requestId: z.string().uuid().optional(),
        name: z.string().trim().min(3).max(120),
        dailyBudget: z.number().positive().max(10_000_000).optional(),
        days: z.number().int().min(1).max(30).optional(),
      }),
    ])
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');
  const input = parsed.data;
  const cfg = await adsConfig();

  if (input.action === 'accounts') {
    await rateLimit(ctx.uid, 'linkedinAdsAccounts', 20, 3600);
    return { accounts: await linkedinAdAccounts() };
  }
  if (input.action === 'forget') {
    await sdb.doc(CONFIG_PATH).set({ linkedin: null }, { merge: true });
    return { ok: true, linkedin: null };
  }
  if (input.action === 'choose') {
    const found = (await linkedinAdAccounts()).find((a) => a.accountId === input.accountId);
    if (!found) throw new HttpsError('failed-precondition', 'Pick one of the ad accounts that LinkedIn account reaches.');
    if (!found.currency) {
      throw new HttpsError('failed-precondition', 'Add a payment method to this account in LinkedIn Campaign Manager, then try again.');
    }
    const linkedin: LinkedInAdsLink = { ...found, connectedBy: ctx.uid, connectedAtMs: Date.now(), lastError: null };
    await sdb.doc(CONFIG_PATH).set({ linkedin }, { merge: true });
    return { ok: true, linkedin };
  }

  if (!cfg.mode) throw new HttpsError('failed-precondition', 'Choose an approval mode on the Ads page first.');
  const request = sdb.collection('socialLinkedinAdRequests').doc(input.requestId ?? randomUUID());
  const existing = async () => {
    const saved = (await request.get()).get('result');
    if (saved) return saved;
    throw new HttpsError('aborted', 'This LinkedIn campaign is being prepared. Check the Ads page before trying again.');
  };
  const previous = await request.get();
  if (previous.exists && (previous.get('result') || previous.get('preparingUntil') > Date.now())) return existing();
  await rateLimit(ctx.uid, 'linkedinAdsPromote', 10, 3600);
  const days = Math.min(input.days ?? 3, cfg.maxDays);
  const committed = await committedDaily();
  const asked = input.dailyBudget ?? minDailyFor(cfg.currency);
  const budget = Math.floor(Math.min(asked, cfg.dailyCap - committed) * 100) / 100;
  if (budget <= 0) throw new HttpsError('failed-precondition', 'Your daily limit has no room for this campaign.');
  const note = budget < asked ? `Budget limited to ${cfg.currency} ${budget} per day.` : null;
  const accountId = input.accountId ?? (await sdb.doc(CONFIG_PATH).get()).get('linkedin.accountId');
  if (!accountId) throw new HttpsError('failed-precondition', 'Connect a LinkedIn ad account first.');
  try {
    const preparing = { createdAt: FieldValue.serverTimestamp(), preparingUntil: Date.now() + 360_000 };
    if (previous.exists) await request.update(preparing, { lastUpdateTime: previous.updateTime! });
    else await request.create(preparing);
  } catch (e) {
    if ([6, 9].includes((e as { code?: number }).code ?? 0)) return existing();
    throw e;
  }
  const market = input.market ?? marketName();
  let created: Awaited<ReturnType<typeof promoteOnLinkedIn>>;
  try {
    created = await promoteOnLinkedIn({
      accountId, postUrn: input.postUrn, budget, currency: cfg.currency, days, name: input.name, market,
    });
  } catch (e) {
    await request.delete(); // Everything LinkedIn made so far is paused.
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('failed-precondition', `LinkedIn refused the campaign: ${(e as Error).message}`);
  }

  const { docId, groupId, endMs } = created;
  const result = { ok: true, id: docId, launched: false, note, dailyBudget: budget, days };
  const batch = db.batch();
  batch.set(
    campaignRef(docId),
    {
      id: docId.slice(3),
      network: 'linkedin',
      safetyPolicyVersion: SAFETY_POLICY_VERSION,
      name: input.name,
      objective: 'ENGAGEMENT',
      objectiveKind: 'engagement' as AdObjective,
      status: 'PAUSED',
      effectiveStatus: 'PAUSED',
      managed: true,
      approval: 'pending',
      dailyBudget: budget,
      endMs,
      linkedinAccountId: accountId,
      market,
      adsetId: groupId,
      adId: '',
      video: false,
      previewUrl: null,
      source: { kind: 'boost', postId: input.postUrn },
      brief: `Promote the post ${input.postUrn} on LinkedIn for ${days} day${days === 1 ? '' : 's'}.`,
      plan: null,
      targeting: { cities: [], interests: [] },
      forecast: null,
      targets: null,
      budgetNote: note,
      pretest: null,
      engine: 'the owner asked for it',
      plannedBy: 'Vexa',
      createdBy: ctx.uid,
      createdAtMs: Date.now(),
      lastScaledMs: null,
      verdict: null,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  batch.update(request, { result });
  await batch.commit();
  return result;
});

/**
 * Pinterest ads: pick the ad account, then put money behind a Pin that is
 * already up.
 *
 * The same shape as LinkedIn's, because the job is the same — a Promoted Pin is
 * a Pin that exists — so there is no ad-creative branch here, only a Pin id the
 * publish result already gave us. Everything Pinterest creates is PAUSED and
 * the campaign lands with `approval: 'pending'`, so the owner's approval mode
 * decides whether anything starts.
 */
export const adminPinterestAds = deskCall('ads', { timeoutSeconds: 300 }, async (req) => {
  const ctx = requireAuth(req);
  const parsed = z
    .discriminatedUnion('action', [
      z.object({ action: z.literal('accounts') }),
      z.object({ action: z.literal('choose'), accountId: z.string().trim().min(3).max(40) }),
      z.object({ action: z.literal('forget') }),
      z.object({
        action: z.literal('promote'),
        // A Pin id, which Pinterest writes as a long number.
        pinId: z.string().trim().regex(/^\d{5,30}$/),
        market: z.string().trim().min(2).max(80).optional(),
        accountId: z.string().trim().min(1).max(40).optional(),
        requestId: z.string().uuid().optional(),
        name: z.string().trim().min(3).max(120),
        dailyBudget: z.number().positive().max(10_000_000).optional(),
        days: z.number().int().min(1).max(30).optional(),
      }),
    ])
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');
  const input = parsed.data;
  const cfg = await adsConfig();

  if (input.action === 'accounts') {
    await rateLimit(ctx.uid, 'pinterestAdsAccounts', 20, 3600);
    return { accounts: await pinterestAdAccounts() };
  }
  if (input.action === 'forget') {
    await sdb.doc(CONFIG_PATH).set({ pinterest: null }, { merge: true });
    return { ok: true, pinterest: null };
  }
  if (input.action === 'choose') {
    const found = (await pinterestAdAccounts()).find((a) => a.accountId === input.accountId);
    if (!found) throw new HttpsError('failed-precondition', 'Pick one of the ad accounts that Pinterest account reaches.');
    if (!found.currency) {
      throw new HttpsError('failed-precondition', 'Add a payment method to this account in Pinterest Ads Manager, then try again.');
    }
    const pinterest: PinterestAdsLink = { ...found, connectedBy: ctx.uid, connectedAtMs: Date.now(), lastError: null };
    await sdb.doc(CONFIG_PATH).set({ pinterest }, { merge: true });
    return { ok: true, pinterest };
  }

  if (!cfg.mode) throw new HttpsError('failed-precondition', 'Choose an approval mode on the Ads page first.');
  const request = sdb.collection('socialPinterestAdRequests').doc(input.requestId ?? randomUUID());
  const existing = async () => {
    const saved = (await request.get()).get('result');
    if (saved) return saved;
    throw new HttpsError('aborted', 'This Pinterest campaign is being prepared. Check the Ads page before trying again.');
  };
  const previous = await request.get();
  if (previous.exists && (previous.get('result') || previous.get('preparingUntil') > Date.now())) return existing();
  await rateLimit(ctx.uid, 'pinterestAdsPromote', 10, 3600);
  const days = Math.min(input.days ?? 3, cfg.maxDays);
  const committed = await committedDaily();
  const asked = input.dailyBudget ?? minDailyFor(cfg.currency);
  const budget = Math.floor(Math.min(asked, cfg.dailyCap - committed) * 100) / 100;
  if (budget <= 0) throw new HttpsError('failed-precondition', 'Your daily limit has no room for this campaign.');
  const note = budget < asked ? `Budget limited to ${cfg.currency} ${budget} per day.` : null;
  const accountId = input.accountId ?? (await sdb.doc(CONFIG_PATH).get()).get('pinterest.accountId');
  if (!accountId) throw new HttpsError('failed-precondition', 'Connect a Pinterest ad account first.');
  try {
    const preparing = { createdAt: FieldValue.serverTimestamp(), preparingUntil: Date.now() + 360_000 };
    if (previous.exists) await request.update(preparing, { lastUpdateTime: previous.updateTime! });
    else await request.create(preparing);
  } catch (e) {
    if ([6, 9].includes((e as { code?: number }).code ?? 0)) return existing();
    throw e;
  }
  const market = input.market ?? marketName();
  let created: Awaited<ReturnType<typeof promoteOnPinterest>>;
  try {
    created = await promoteOnPinterest({
      accountId, pinId: input.pinId, budget, currency: cfg.currency, days, name: input.name, market,
    });
  } catch (e) {
    // Whatever Pinterest made before it refused is PAUSED, so nothing spends.
    await request.delete();
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('failed-precondition', `Pinterest refused the campaign: ${(e as Error).message}`);
  }

  const { docId, adGroupId, endMs, creativeType } = created;
  const result = { ok: true, id: docId, launched: false, note, dailyBudget: budget, days };
  const batch = db.batch();
  batch.set(
    campaignRef(docId),
    {
      id: docId.slice(3),
      network: 'pinterest',
      safetyPolicyVersion: SAFETY_POLICY_VERSION,
      name: input.name,
      objective: 'CONSIDERATION',
      objectiveKind: 'traffic' as AdObjective,
      status: 'PAUSED',
      effectiveStatus: 'PAUSED',
      managed: true,
      approval: 'pending',
      dailyBudget: budget,
      endMs,
      pinterestAccountId: accountId,
      market,
      adsetId: adGroupId,
      adId: '',
      video: creativeType === 'VIDEO',
      previewUrl: `https://www.pinterest.com/pin/${input.pinId}/`,
      source: { kind: 'boost', postId: input.pinId },
      brief: `Promote the Pin ${input.pinId} on Pinterest for ${days} day${days === 1 ? '' : 's'}.`,
      plan: null,
      targeting: { cities: [], interests: [] },
      forecast: null,
      targets: null,
      budgetNote: note,
      pretest: null,
      engine: 'the owner asked for it',
      plannedBy: 'Vexa',
      createdBy: ctx.uid,
      createdAtMs: Date.now(),
      lastScaledMs: null,
      verdict: null,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  batch.update(request, { result });
  await batch.commit();
  return result;
});

/**
 * "Design a campaign with me": one turn of the conversation on the Ads page.
 * Works before the ad account is connected — understanding a campaign costs
 * nothing — and never touches Meta. The budget it shows is already held to the
 * owner's limit, the same way the create call will hold it.
 */
export const adminDesignAd = deskCall('ads', { asks: 0.02, timeoutSeconds: 120 }, async (req) => {
  // One model call a turn: the AI month caps the cost, this caps a runaway tab.
  await rateLimit(requireAuth(req).uid, 'adsDesign', 40, 3600);
  const parsed = z
    .object({
      chat: z
        .array(z.object({ from: z.enum(['you', 'expert']), text: z.string().trim().min(1).max(2000) }))
        .min(1)
        .max(24),
      draft: z.record(z.unknown()).optional(),
    })
    .safeParse(req.data);
  if (!parsed.success || parsed.data.chat[parsed.data.chat.length - 1].from !== 'you') {
    throw new HttpsError('invalid-argument', 'Say what you want from the campaign.');
  }
  // All their turns in one question: the whole chat comes back with every message, and one each was a minute's allowance by the tenth.
  const said = parsed.data.chat.filter((turn) => turn.from === 'you').map((turn) => turn.text);
  await assertTextSafe(said.join('\n'), 'user advertising prompt');
  const cfg = await adsConfig();
  const bench = await benchmarksNow(cfg);
  const res = await designAd({ chat: parsed.data.chat, draft: parsed.data.draft ?? null, cfg, bench });
  await assertTextSafe(JSON.stringify(res.plan), 'generated advertising plan');
  return {
    ok: true,
    ...res,
    currency: cfg.currency,
    forecast: bench ? forecast({ objective: res.plan.objective, dailyBudget: res.plan.dailyBudget, days: res.plan.days, bench }) : null,
  };
});

/** Whether the ads desk may make a campaign right now: an account, a page, a limit and an answer to "ask or launch". */
export async function adsReady(): Promise<boolean> {
  const cfg = await adsConfig();
  return Boolean(cfg.adAccountId && cfg.pageId && cfg.dailyCap > 0 && cfg.mode && cfg.link);
}

// ── the creative the owner approves before Meta sees it ─────────────────────

/**
 * `adDrafts/{id}` — a campaign worked out in full and drawn in full, with
 * nothing created on any network and nothing spent.
 *
 * Until this, "Make an ad" created the campaign at Meta straight away and left
 * it PAUSED for an Approve. That is honest about the money — a paused campaign
 * spends nothing — but it is not honest about the *work*: the creative was
 * uploaded, the ad entered Meta's review, and the first time the owner saw what
 * their brand was about to say was after it had already been filed. There was
 * no way to answer "no, not that one" except to end the campaign.
 *
 * So the order is now the owner's: the brief is planned, the picture or the reel
 * is drawn into our own bucket, the test panel reads it, and the whole thing —
 * the creative, the words, who it targets and why — waits on the Ads page.
 * Approve creates it at Meta with *that* creative; "Make another" throws it away
 * and draws a fresh one against whatever the owner said was wrong with it.
 *
 * Two things are deliberately checked here rather than at Approve: the ad
 * account's Page and link, and the app-store-link refusal (`appStoreLink`).
 * Showing somebody a creative they cannot launch is worse than refusing early.
 */
export interface AdDraftDoc {
  id: string;
  network: 'meta' | VideoNetwork;
  brief: string;
  /** What the owner said when they sent the last one back. Empty on a first draft. */
  note: string;
  plan: AdPlanSpec;
  safetyPolicyVersion: number;
  /**
   * Held to the daily limit as it stood when this was drawn. Approve clamps it
   * again against the limit at that moment — another campaign may have launched
   * in between — and says so when it had to lower it.
   */
  budget: number;
  budgetNote: string | null;
  currency: string;
  /** The picture of the ad, in our own bucket. What Meta is handed on Approve. */
  still: MediaAsset;
  /** The reel, when the plan is a video ad. */
  video: MediaAsset | null;
  forecast: ReturnType<typeof forecast> | null;
  pretest: AdPretest | null;
  engine: string;
  plannedBy: string;
  /** 1 for the first try, 2 for the first "make another", and so on. */
  attempt: number;
  atMs: number;
  by: string;
}

const draftRef = (id: string) => sdb.doc(`adDrafts/${id}`);

/** A draft the owner is approving or remaking. Throws when it is gone. */
async function loadDraft(id: string): Promise<AdDraftDoc> {
  const doc = (await draftRef(id).get()).data() as AdDraftDoc | undefined;
  if (!doc) throw new HttpsError('not-found', 'That draft is no longer here. Make another one.');
  return doc;
}

/** One of our own rendered files as the asset shape the rest of the desk re-signs and reads back. */
const asAsset = (file: StoredFile, kind: 'image' | 'video'): MediaAsset =>
  ({
    kind,
    provider: 'desk',
    model: null,
    jobId: null,
    storagePath: file.path,
    url: file.url,
    urlExpiresAtMs: file.expiresAtMs,
    slide: 0,
  }) as unknown as MediaAsset;

/** The approved reel, read back out of our bucket in the shape the video networks want. */
async function draftReel(draft: AdDraftDoc): Promise<{ video: StoredFile; still: Buffer } | undefined> {
  if (!draft.video?.storagePath) return undefined;
  const video = await refreshAssetUrl(draft.video);
  if (!video.url) return undefined;
  return {
    video: { path: video.storagePath!, url: video.url, expiresAtMs: video.urlExpiresAtMs ?? 0 },
    still: await downloadAsset(await refreshAssetUrl(draft.still)),
  };
}

/**
 * Work out a campaign and draw it, and stop there. Nothing is created on any
 * network, so this is the one step in the ads desk that cannot cost money
 * however it goes wrong — only model calls, which the AI month already caps.
 */
async function draftCampaign(params: {
  brief: string;
  by: string;
  note?: string;
  dailyBudget?: number;
  days?: number;
  goal?: AdObjective;
  /** The plan the owner agreed to in the design conversation. */
  plan?: Record<string, unknown>;
  network?: 'meta' | VideoNetwork;
  /** The draft this one replaces, removed once the new one is stored. */
  replaces?: string;
}): Promise<{ draftId: string; plan: AdPlanSpec; budget: number; note: string | null; pretest: AdPretest | null }> {
  const network = params.network ?? 'meta';
  await assertTextSafe(params.brief, 'user advertising prompt');
  if (params.note) await assertTextSafe(params.note, 'user advertising edit instructions');
  const cfg = await adsConfig();
  // The same preconditions Approve will meet, met now: a creative nobody can
  // launch is a waste of the owner's attention and of a render.
  if (!cfg.dailyCap) throw new HttpsError('failed-precondition', 'Set the most the ads may spend in a day on the Ads page first.');
  if (network === 'meta' && !cfg.adAccountId) throw new HttpsError('failed-precondition', 'Connect your Meta ad account on the Ads page first.');
  if (network === 'meta' && !cfg.pageId) {
    throw new HttpsError('failed-precondition', 'The ad account has no Facebook Page attached. Connect the Page on Connected accounts.');
  }

  const bench = await benchmarksNow(cfg);
  const label = network === 'meta' ? 'Meta' : network === 'youtube' ? 'YouTube' : 'TikTok';
  const previous = params.replaces ? await loadDraft(params.replaces).catch(() => null) : null;
  const brief = [
    params.brief,
    network === 'meta' ? '' : `This ad runs on ${label} as a short vertical video, sending people to a link.`,
    // The owner's own words on the last attempt carry more than any rule we could write.
    previous && params.note
      ? `The owner has already seen a version of this and sent it back. What they said: "${params.note}". The previous hook was "${previous.plan.lines[0] ?? ''}" and the previous headline was "${previous.plan.headline}". Write a genuinely different one — not the same idea reworded — for the same objective (${previous.plan.objective}) and the same people (${peopleOf(previous.plan.audience)}), unless those words ask for others.`
      : params.note
        ? `The owner asks for this specifically: "${params.note}".`
        : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const { plan, engine } = await planAd({
    brief,
    cfg,
    bench,
    requestedBudget: params.dailyBudget,
    requestedDays: params.days,
    goal: params.goal,
    agreed: params.plan,
    source: { kind: 'make' },
  });

  const requested = params.dailyBudget ?? plan.dailyBudget;
  const { budget, note } = clampBudget({
    requested,
    cap: cfg.dailyCap,
    committed: await committedDaily(),
    minDaily: minDailyFor(cfg.currency),
    currency: cfg.currency,
  });
  if (!budget) throw new HttpsError('failed-precondition', note ?? 'There is no room in the daily limit.');
  plan.dailyBudget = budget;
  if (params.days) plan.days = Math.min(params.days, cfg.maxDays);
  const shorter = daysNote(params.days, cfg.maxDays);
  if (network !== 'meta') Object.assign(plan, { format: 'video', objective: 'traffic', cta: buttonFor('traffic', plan.cta) });
  await assertTextSafe(JSON.stringify(plan), 'generated advertising creative');

  // Refused before a rupee of model time goes into a picture nobody can run.
  const setup = await goalAt(network, cfg, plan.objective);

  // The panel reads it before the owner does, and may rewrite it once: the owner
  // should be approving the better of the two, not refereeing them.
  const pretest = await pretestAd(plan);
  const stamp = `${Date.now()}`;
  const made = await makeCreativeMedia(plan, stamp);
  if (made.video) await inspectVideo(await downloadAsset(asAsset(made.video, 'video')));
  else if (plan.format === 'video') {
    throw new HttpsError('unavailable', 'Vexa could not retrieve a video for its safety check. Try again.');
  } else await inspectImage(made.still);
  const still = await storeFile({ path: wsPath(`adDrafts/${stamp}/preview.jpg`), bytes: made.still, contentType: 'image/jpeg' });

  const id = draftRef(stamp).id;
  const doc: AdDraftDoc = {
    id,
    network,
    brief: params.brief,
    note: params.note?.trim() ?? '',
    plan,
    safetyPolicyVersion: SAFETY_POLICY_VERSION,
    budget,
    budgetNote: [note, shorter, setup.note].filter(Boolean).join(' ') || null,
    currency: cfg.currency,
    still: asAsset(still, 'image'),
    video: made.video ? asAsset(made.video, 'video') : null,
    forecast: bench ? forecast({ objective: countedAs(plan, setup), dailyBudget: budget, days: plan.days, bench }) : null,
    pretest,
    engine,
    plannedBy: (await adsPerson())?.name ?? 'The desk',
    attempt: (previous?.attempt ?? 0) + 1,
    atMs: Date.now(),
    by: params.by,
  };
  await draftRef(id).set(doc);
  // Only once the replacement is safely stored: a failed remake must leave the
  // owner the version they already had rather than an empty page.
  if (previous) await draftRef(previous.id).delete().catch(() => {});
  return { draftId: id, plan, budget, note: [note, shorter].filter(Boolean).join(' ') || null, pretest };
}

/**
 * "Make an ad" — the brief in, a finished campaign the owner can look at out.
 * Nothing on any network until they approve it.
 */
export const adminDraftAd = deskCall('ads', { asks: 0.05, timeoutSeconds: 540, memory: '2GiB' }, async (req) => {
  const ctx = requireAuth(req);
  // A draft costs two or three model calls and a render. Twenty an hour is a
  // day's real deciding and not a runaway tab.
  await rateLimit(ctx.uid, 'adsDraft', 20, 3600);
  const parsed = z
    .object({
      brief: z.string().trim().min(5).max(2000),
      /** What the owner said when they sent the last one back, or asked for up front. */
      note: z.string().trim().max(600).optional(),
      dailyBudget: z.number().positive().max(10_000_000).optional(),
      days: z.number().int().min(1).max(30).optional(),
      goal: z.enum(AD_OBJECTIVES).optional(),
      /** The plan agreed in the design conversation; every field is clamped again here. */
      plan: z.record(z.unknown()).optional(),
      network: z.enum(['meta', 'youtube', 'tiktok']).optional(),
      replaces: z.string().min(1).max(64).optional(),
    })
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Say what the ad should do.');
  return { ok: true, ...(await draftCampaign({ ...parsed.data, by: ctx.uid })) };
});

/** Throw a draft away. It was never on a network, so there is nothing to undo. */
export const adminDiscardAdDraft = deskCall('ads', async (req) => {
  requireAuth(req);
  const parsed = z.object({ draftId: z.string().min(1).max(64) }).safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Say which draft.');
  await draftRef(parsed.data.draftId).delete();
  return { ok: true };
});

/**
 * Plan, make and create one campaign: "Make an ad" on the console, and the
 * launch sequence's first campaign. Launched straight away when the owner
 * chose `direct` (or asked for it on this one), otherwise created paused and
 * waiting for Approve. Either way the budget has already been held to the daily
 * limit by the time Meta hears of it.
 */
export async function launchCampaign(params: {
  brief: string;
  /** Who asked: a uid, or the launch sequence. */
  by: string;
  dailyBudget?: number;
  days?: number;
  source?: CreativeSource;
  launch?: boolean;
  /** Where it runs. Meta unless said: YouTube and TikTok check their own connection when the campaign is made. */
  network?: 'meta' | VideoNetwork;
  /** Designed with the owner: used as it is (clamped), not planned again. */
  plan?: Record<string, unknown>;
}) {
  const network = params.network ?? 'meta';
  await assertTextSafe(params.brief, 'user advertising prompt');
  if (params.source?.kind === 'boost' && !BOOSTS_LIVE_POSTS) {
    throw new HttpsError('failed-precondition', 'Boosting existing posts is paused until their content can be re-screened.');
  }
  const { cfg, token } = network === 'meta' ? await ready() : { cfg: await adsConfig(), token: '' };
  if (network === 'meta' && !cfg.pageId) throw new HttpsError('failed-precondition', 'The ad account has no Facebook Page attached. Connect the Page on Connected accounts.');
  // YouTube and TikTok get a new reel of the plan, unless the owner approved one.
  const source: CreativeSource =
    network === 'meta' || params.source?.kind === 'draft' ? (params.source ?? { kind: 'make' }) : { kind: 'make' };
  // Read once here for the panel's verdict and the approved reel; `buildCreative`
  // reads it again for the picture's bytes. One small document, twice.
  const draft = source.kind === 'draft' ? await loadDraft(source.draftId) : null;
  if (draft && draft.safetyPolicyVersion !== SAFETY_POLICY_VERSION) {
    throw new HttpsError('failed-precondition', 'That ad draft needs a current content-safety review. Make a new draft.');
  }
  const label = network === 'meta' ? 'Meta' : network === 'youtube' ? 'YouTube' : 'TikTok';
  const bench = await benchmarksNow(cfg);

  const { plan, engine } = await planAd({
    brief: network === 'meta' ? params.brief : `${params.brief}\n\nThis ad runs on ${label} as a short vertical video, sending people to a link.`,
    cfg,
    bench,
    requestedBudget: params.dailyBudget,
    requestedDays: params.days,
    agreed: params.plan,
    source,
  });

  // The person's own number wins over the model's, and the limit wins over both.
  const requested = params.dailyBudget ?? plan.dailyBudget;
  const { budget, note } = clampBudget({
    requested,
    cap: cfg.dailyCap,
    committed: await committedDaily(),
    minDaily: minDailyFor(cfg.currency),
    currency: cfg.currency,
  });
  if (!budget) throw new HttpsError('failed-precondition', note ?? 'There is no room in the daily limit.');
  plan.dailyBudget = budget;
  if (params.days) plan.days = Math.min(params.days, cfg.maxDays);
  if (network !== 'meta') Object.assign(plan, { format: 'video', objective: 'traffic', cta: buttonFor('traffic', plan.cta) });
  await assertTextSafe(JSON.stringify(plan), 'generated advertising creative');

  // Checked here, before the pretest spends a model call and before Meta is asked to make anything.
  const setup = await goalAt(network, cfg, plan.objective);

  // Before Meta sees it: the test audience, and one rewrite if it is weak. A boost
  // keeps the live post's own words, and an approved draft keeps the panel's
  // reading of the very creative the owner said yes to — testing it twice would
  // cost a model call to tell us something we already printed on the page.
  const pretest = draft ? draft.pretest : await pretestAd(plan);
  // The owner's own Launch stands; an automatic one waits for an Approve when the panel was not convinced.
  const launch = params.launch ?? (cfg.mode === 'direct' && pretest?.verdict !== 'not_yet');
  const stamp = `${Date.now()}`;
  let made: Awaited<ReturnType<typeof createAtMeta>>;
  try {
    made =
      network === 'meta'
        ? await createAtMeta({ token, cfg, plan, budget, source, launch, stamp, setup })
        : await createVideoCampaign({ network, cfg, plan, budget, launch, stamp, made: draft ? await draftReel(draft) : undefined });
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('failed-precondition', `${label} refused the campaign: ${(e as Error).message}`);
  }

  const kind = countedAs(plan, setup);
  const expected = bench ? forecast({ objective: kind, dailyBudget: budget, days: plan.days, bench }) : null;
  const person = await adsPerson();
  await campaignRef(made.campaignId).set({
    id: made.campaignId,
    ...(network === 'meta' ? {} : { network }),
    name: plan.name,
    objective: META_OBJECTIVE[plan.objective].objective,
    objectiveKind: kind,
    ...made.target,
    status: launch ? 'ACTIVE' : 'PAUSED',
    effectiveStatus: launch ? 'ACTIVE' : 'PAUSED',
    managed: true,
    approval: launch ? 'approved' : 'pending',
    safetyPolicyVersion: SAFETY_POLICY_VERSION,
    dailyBudget: budget,
    endMs: Date.now() + plan.days * 86_400_000,
    adsetId: made.adsetId,
    adId: made.adId,
    video: made.video,
    previewUrl: made.previewUrl,
    source,
    brief: params.brief,
    plan,
    targeting: { cities: made.cities, interests: made.interests },
    forecast: expected,
    targets: bench
      ? { costPerResult: resultBand(kind, bench).typical, ctr: bench.ctr.typical, cpc: bench.cpc.typical, cpm: bench.cpm.typical }
      : null,
    budgetNote: [note, daysNote(params.days, cfg.maxDays), setup.note].filter(Boolean).join(' ') || null,
    pretest,
    engine,
    plannedBy: person?.name ?? 'The desk',
    createdBy: params.by,
    createdAtMs: Date.now(),
    lastScaledMs: null,
    verdict: null,
    updatedAt: FieldValue.serverTimestamp(),
  });
  // The Research Assistant's dummy run of it, shown on the Research page beside the owner's own. The campaign stands either way.
  if (pretest) {
    await dummiesRef()
      .add({
        atMs: Date.now(),
        by: 'manager',
        brief: params.brief,
        plan,
        pretest,
        forecast: expected,
        currency: cfg.currency,
        engine,
        campaignId: made.campaignId,
      } satisfies DummyCampaign)
      .catch((e: Error) => logger.warn('ads: could not keep the dummy run', { error: e.message }));
  }

  // The draft has become a campaign. Kept until here so a refusal from Meta
  // leaves the owner their approved creative to try again with.
  if (draft) await draftRef(draft.id).delete().catch(() => {});

  return { campaignId: made.campaignId, launched: launch, budget, note, plan, forecast: expected, pretest };
}

/**
 * The buttons on a YouTube or TikTok row. Going live is refused, never shrunk,
 * when the limit has no room: these budgets are set once, when the ad is made.
 */
async function videoAdAction(campaignId: string, action: string, uid: string, autoLaunch = false) {
  const ref = campaignRef(campaignId);
  const doc = (await ref.get()).data() as CampaignDoc | undefined;
  if (!doc) throw new HttpsError('not-found', 'That campaign has not been read yet. Press Refresh.');
  if ((action === 'launch' || action === 'resume') && doc.safetyPolicyVersion !== SAFETY_POLICY_VERSION) {
    throw new HttpsError('failed-precondition', 'This campaign needs a current content-safety review before it can run.');
  }
  if (action !== 'launch' && action !== 'resume' && action !== 'pause' && action !== 'end') {
    throw new HttpsError('failed-precondition', 'This campaign can be started, paused or ended here.');
  }
  const isX = campaignId.startsWith('x-');
  const running = action === 'launch' || action === 'resume';
  if (isX) {
    // Reserve capacity before a remote activation, including simultaneous launches from other tabs.
    await db.runTransaction(async (tx) => {
      const row = await tx.get(ref);
      if (Number(row.get('xActionUntilMs')) > Date.now()) throw new HttpsError('aborted', 'Another change to this campaign is in progress.');
      if (running) {
        if (row.get('status') === 'ARCHIVED' || Number(row.get('endMs')) <= Date.now()) throw new HttpsError('failed-precondition', 'This campaign has ended.');
        const settings = await tx.get(sdb.doc(CONFIG_PATH));
        if (autoLaunch && settings.get('mode') !== 'direct') throw new HttpsError('failed-precondition', 'Your approval is required.');
        const others = await tx.get(sdb.collection('socialAds').where('managed', '==', true));
        const used = others.docs.filter((d) => d.id !== campaignId && (!d.get('endMs') || d.get('endMs') > Date.now()) &&
          (d.get('status') === 'ACTIVE' || d.get('xActivationPending'))).reduce((sum, d) => sum + (d.get('dailyBudget') || 0), 0);
        if (used + row.get('dailyBudget') > (settings.get('dailyCap') || 0)) throw new HttpsError('failed-precondition', 'Your daily limit has no room for this campaign.');
      }
      tx.update(ref, { xActionUntilMs: Date.now() + 180_000, ...(running ? { xActivationPending: true } : {}) });
    });
  } else if (running) {
    const cfg = await adsConfig();
    const asked = doc.dailyBudget ?? 0;
    const { budget } = clampBudget({ requested: asked, cap: cfg.dailyCap, committed: await committedDaily(campaignId), minDaily: minDailyFor(cfg.currency), currency: cfg.currency });
    if (!budget || budget < asked) throw new HttpsError('failed-precondition', 'That would go past your daily limit. End another campaign or raise the limit first.');
  }
  try {
    const change = action === 'pause' ? 'pause' : action === 'end' ? 'end' : 'run';
    if (isX) await setXAdStatus(campaignId.slice(2), change, doc.xAccountId, doc.adsetId);
    else if (campaignId.startsWith('li-')) await setLinkedinAdStatus(campaignId.slice(3), change, doc.adsetId);
    else if (campaignId.startsWith('pn-')) await setPinterestAdStatus(campaignId.slice(3), change, doc.adsetId);
    else await setVideoAdStatus(campaignId, change);
  } catch (e) {
    if (isX) await ref.update({ xActionUntilMs: 0 }); // An uncertain activation still reserves its budget until retried or paused.
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('failed-precondition', (e as Error).message);
  }
  const status = action === 'pause' ? 'PAUSED' : action === 'end' ? 'ARCHIVED' : 'ACTIVE';
  const message = action === 'pause' ? 'Paused.' : action === 'end' ? 'Ended. Its numbers stay here.' : action === 'launch' ? 'Launched.' : 'Running again.';
  await ref.set(
    {
      status,
      effectiveStatus: status,
      ...(isX ? { xActionUntilMs: 0, xActivationPending: false } : {}),
      ...(status === 'ACTIVE' ? { approval: 'approved' } : {}),
      manualActions: FieldValue.arrayUnion({ atMs: Date.now(), by: uid, action, detail: message }),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return { ok: true, message };
}

/**
 * One button on a campaign row. Pause and end are always allowed; anything
 * that raises what the desk spends is held to the daily limit first.
 */
// Nine minutes and 2GiB because "apply" on a worn-out campaign draws its new creative.
export const adminAdAction = deskCall('ads', { timeoutSeconds: 540, memory: '2GiB' }, async (req) => {
  const ctx = requireAuth(req);
  const parsed = z
    .object({
      campaignId: z.string().regex(/^(?:(?:(?:yt|tt)-)?\d{5,40}|x-[a-zA-Z0-9]{1,40}|(?:li|pn)-\d{1,30})$/),
      action: z.enum(['launch', 'pause', 'resume', 'budget', 'apply', 'end', 'trim']),
      dailyBudget: z.number().positive().max(10_000_000).optional(),
    })
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');
  const { campaignId, action } = parsed.data;
  if (/^(yt|tt|x|li|pn)-/.test(campaignId)) return videoAdAction(campaignId, action, ctx.uid);

  const { cfg, token } = await ready();
  const ref = campaignRef(campaignId);
  const doc = (await ref.get()).data() as CampaignDoc | undefined;
  if (!doc) throw new HttpsError('not-found', 'That campaign has not been read yet. Press Refresh.');
  if (
    (action === 'launch' || action === 'resume' || action === 'apply') &&
    doc.safetyPolicyVersion !== SAFETY_POLICY_VERSION
  ) {
    throw new HttpsError('failed-precondition', 'This campaign needs a current content-safety review before it can run or change creative.');
  }

  /** Fit a daily budget for this campaign inside the limit, or refuse. */
  const fitBudget = async (requested: number): Promise<number> => {
    if (!doc.managed) return requested; // a campaign made by hand is the person's call
    const { budget, note } = clampBudget({
      requested,
      cap: cfg.dailyCap,
      committed: await committedDaily(campaignId),
      minDaily: minDailyFor(cfg.currency),
      currency: cfg.currency,
    });
    if (!budget) throw new HttpsError('failed-precondition', note ?? 'There is no room in the daily limit.');
    return budget;
  };

  const update: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
  let what = '';

  /**
   * Switch it on — at a budget that fits. If the limit has less room than this
   * campaign's budget, the budget is lowered at Meta FIRST; checking the room
   * without changing the number would launch it past the limit.
   */
  const goLive = async (): Promise<string> => {
    const current = doc.dailyBudget ?? 0;
    let note = '';
    if (current > 0) {
      const fitted = await fitBudget(current);
      if (fitted < current) {
        await graph(token, campaignId, { form: { daily_budget: toMinor(fitted, cfg.currency) } });
        update.dailyBudget = fitted;
        note = ` Lowered to ${money(fitted, cfg.currency)} a day to stay inside your limit.`;
      }
    }
    await graph(token, campaignId, { form: { status: 'ACTIVE' } });
    Object.assign(update, { status: 'ACTIVE', effectiveStatus: 'ACTIVE', approval: 'approved' });
    return note;
  };
  const setBudget = async (requested: number) => {
    const budget = await fitBudget(requested);
    await graph(token, campaignId, { form: { daily_budget: toMinor(budget, cfg.currency) } });
    Object.assign(update, { dailyBudget: budget, lastScaledMs: Date.now() });
    return budget;
  };

  try {
    switch (action) {
      case 'launch':
      case 'resume': {
        const note = await goLive();
        what = `${action === 'launch' ? 'Launched.' : 'Running again.'}${note}`;
        break;
      }
      case 'pause':
        await graph(token, campaignId, { form: { status: 'PAUSED' } });
        Object.assign(update, { status: 'PAUSED', effectiveStatus: 'PAUSED' });
        what = 'Paused.';
        break;
      case 'end':
        await graph(token, campaignId, { form: { status: 'ARCHIVED' } });
        Object.assign(update, { status: 'ARCHIVED', effectiveStatus: 'ARCHIVED' });
        what = 'Ended. Its numbers stay here.';
        break;
      case 'budget': {
        if (!parsed.data.dailyBudget) throw new HttpsError('invalid-argument', 'Say the new daily budget.');
        what = `Now ${money(await setBudget(parsed.data.dailyBudget), cfg.currency)} a day.`;
        break;
      }
      case 'apply': {
        const next = doc.verdict?.action;
        if (!next || next.kind === 'none') throw new HttpsError('failed-precondition', 'There is nothing to apply.');
        if (next.kind === 'refresh') {
          if (!doc.managed) {
            throw new HttpsError('failed-precondition', 'Only a campaign the desk made can have its creative changed from here.');
          }
          const did = await refreshCreative(token, cfg, campaignId, doc, doc.verdict!);
          if (!did) throw new HttpsError('failed-precondition', 'The expert could not write a better version right now. Try again later.');
          what = `Made a ${did}. The old one steps aside once Meta approves it.`;
        } else if (next.kind === 'pause') {
          await graph(token, campaignId, { form: { status: 'PAUSED' } });
          Object.assign(update, { status: 'PAUSED', effectiveStatus: 'PAUSED' });
          what = 'Paused, as recommended.';
        } else {
          what = `Raised to ${money(await setBudget(next.to), cfg.currency)} a day, as recommended.`;
        }
        break;
      }
      case 'trim': {
        const waste = doc.cost?.waste;
        if (!waste) throw new HttpsError('failed-precondition', 'There is no platform to stop for this campaign right now.');
        if (!doc.managed || !doc.adsetId) {
          throw new HttpsError('failed-precondition', 'Only a campaign the desk made can have its placements changed from here.');
        }
        if (!(await trimPlatform(token, doc.adsetId, waste.platform))) {
          throw new HttpsError('failed-precondition', `Stopping ${waste.label} would leave nothing worth running.`);
        }
        Object.assign(update, { trimmedAtMs: Date.now(), cost: { ...doc.cost, waste: null } });
        what = `${wasteDetail(waste, cfg.currency).replace(/^s/, 'S')}.`;
        break;
      }
    }
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('failed-precondition', `Meta refused: ${(e as Error).message}`);
  }

  update.manualActions = FieldValue.arrayUnion({ atMs: Date.now(), by: ctx.uid, action, detail: what });
  await ref.set(update, { merge: true });
  return { ok: true, message: what };
});
