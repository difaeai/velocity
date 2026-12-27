/**
 * The research desk watches viral reels on its own, and the content desk edits
 * like them.
 *
 * Two halves of the desk already did half of this each. Research could find
 * what is going viral (`discovery.ts` reads competitor accounts and ranks every
 * post against that account's own median) but never watched one. Content could
 * take a video apart in detail (`reference.ts::watchReference` — hook, beats,
 * on-screen words, pacing, look, sound) but only when the owner handed it a
 * link. So nothing was ever learned twice.
 *
 * This file closes the loop:
 *
 * 1. **Find** — the most-viewed recent Shorts in our market, by real view
 *    counts from YouTube (`youtubeViralShorts`). Instagram is not an option:
 *    its permalinks are behind a login, so nothing can watch them. A reel is
 *    only studied once; the sweep skips the ids already on file.
 * 2. **Watch** — each one goes through the same `watchReference` the owner's own
 *    "make one like this" uses, so the breakdown is the one the team already
 *    reads.
 * 3. **Learn** — `learn()` is arithmetic over what was watched, in code: the
 *    median length, the median number of beats, how many of them put words on
 *    the screen. Not one figure here is a model's opinion about itself.
 * 4. **Edit like them** — the roll-up reaches the writer (as the hooks that
 *    worked) and the editor (as the reel's length and caption look). Hand the
 *    desk a raw video through My media and it is cut to those beats like any
 *    other footage: that path already exists, this is what tells it the shape.
 *
 * What is never copied is the content. `watchReference`'s prompt says so and
 * its `dontCopy` is kept with each study; the structure of a hook is a craft
 * lesson, somebody's footage is their property.
 */
import { createHash } from 'node:crypto';

import { logger } from 'firebase-functions';
import { HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { z } from 'zod';

import { requireAuth } from '../lib/guards';
import { rateLimit } from '../lib/ratelimit';
import { loadCredentials } from './accounts';
import type { CaptionStyleId } from './captions';
import { marketName } from './crew';
import { geminiReady } from './gemini';
import { COPY, takeCopy, youtubeLink, watchReference } from './reference';
import { youtubeViralShorts, type ViralShort } from './platforms';
import { getSocialSettings } from './settings';
import type { ReferenceRead, SocialSettings } from './types';
import { deskCall, forEachWorkspace, sdb } from './workspace';

/** How many new reels one sweep watches. Each is a Gemini call over a whole video. */
export const STUDY_PER_RUN = 3;

/** Past this many on file the oldest stop teaching anything new, and the roll-up stops moving. */
export const STUDY_KEEP = 24;

/** One reel the desk watched: its real numbers, and what it found inside. */
export interface ViralStudy {
  atMs: number;
  /** The YouTube id, or one made from the address on another site. It is also the document id: a reel is studied once. */
  videoId: string;
  url: string;
  title: string;
  channel: string;
  /** Real counts, from YouTube, at the moment it was studied. */
  views: number;
  likes: number;
  /** The real duration. `read.seconds` is the model's reading of it and can be wrong. */
  seconds: number;
  publishedAtMs: number;
  read: ReferenceRead;
}

/**
 * What the studied reels agree on. Every field is computed here from what was
 * watched — there is no model in this function, and nothing in it is rounded up
 * to look better.
 */
export interface ViralStyle {
  /** How many reels this was learned from. 0 means nothing has been watched yet. */
  studied: number;
  /** Median real length, in seconds. Null until something is on file. */
  seconds: number | null;
  /** Median number of beats a reel is cut into. */
  beats: number | null;
  /** Of the studied reels, how many put words on the screen in most of their beats. */
  withOnScreenText: number;
  /** The caption look that matches how these reels use words. Null when too few to say. */
  captionStyle: CaptionStyleId | null;
  /** Each studied reel's opening, newest first — the hooks that actually travelled. */
  hooks: { hook: string; views: number; url: string }[];
  /** How they cut, in their own words, newest first. */
  pacing: string[];
  /** What must never be reused, pooled from every study. */
  dontCopy: string[];
}

export const EMPTY_STYLE: ViralStyle = {
  studied: 0,
  seconds: null,
  beats: null,
  withOnScreenText: 0,
  captionStyle: null,
  hooks: [],
  pacing: [],
  dontCopy: [],
};

export const studyRef = () => sdb.collection('viralReels');

/** The middle value, not the mean: one 3-minute outlier should not stretch every reel we cut. */
export function median(values: number[]): number | null {
  const sorted = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** Does this reel keep words on the screen? True when most of its beats carry some. */
const writesOnScreen = (s: ViralStudy): boolean => {
  const beats = s.read.beats;
  return beats.length > 0 && beats.filter((b) => b.onScreen).length * 2 >= beats.length;
};

/**
 * Read the studies as one instruction. Pure, so it can be checked.
 *
 * The caption look is a rule, not a guess: reels that keep words on screen
 * throughout are captioned word by word (`kinetic`), reels that use words here
 * and there read as subtitles, and reels that mostly do not are left to the
 * desk's own pick. Under three studies it says nothing — three reels are not a
 * style, and a pinned look the owner chose always wins over this anyway.
 */
export function learn(studies: ViralStudy[]): ViralStyle {
  if (!studies.length) return EMPTY_STYLE;
  const newest = [...studies].sort((a, b) => b.atMs - a.atMs);
  const writing = newest.filter(writesOnScreen).length;

  return {
    studied: newest.length,
    seconds: median(newest.map((s) => s.seconds)),
    beats: median(newest.map((s) => s.read.beats.length)),
    withOnScreenText: writing,
    captionStyle:
      newest.length < 3 ? null : writing * 4 >= newest.length * 3 ? 'kinetic' : writing * 2 >= newest.length ? 'subtitle' : null,
    hooks: newest
      .filter((s) => s.read.hook)
      .slice(0, 8)
      .map((s) => ({ hook: s.read.hook, views: s.views, url: s.url })),
    pacing: [...new Set(newest.map((s) => s.read.pacing).filter(Boolean))].slice(0, 5),
    dontCopy: [...new Set(newest.flatMap((s) => s.read.dontCopy))].slice(0, 8),
  };
}

/** Everything studied, newest first, already learned from. */
export async function learnedStyle(): Promise<ViralStyle> {
  const snap = await studyRef().orderBy('atMs', 'desc').limit(STUDY_KEEP).get();
  return learn(snap.docs.map((d) => d.data() as ViralStudy));
}

/**
 * The lesson as a block for whoever is writing or cutting. Empty while nothing
 * has been watched, so a prompt never carries a heading with nothing under it.
 */
export function viralBlock(style: ViralStyle): string {
  if (!style.studied) return '';
  return [
    `WHAT IS GOING VIRAL IN ${marketName().toUpperCase()} RIGHT NOW — the research desk watched ${style.studied} of the most-viewed short videos in this market and took each one apart. Copy how they are built, never what is in them.`,
    style.seconds ? `They run about ${style.seconds} seconds, cut into about ${style.beats ?? 4} beats.` : '',
    style.withOnScreenText
      ? `${style.withOnScreenText} of ${style.studied} keep words on the screen through most of the video.`
      : '',
    style.hooks.length
      ? `How they open (the first 3 seconds of each, and the views it earned):\n${style.hooks
          // One the owner handed over was never counted.
          .map((h) => `- ${h.hook}${h.views ? ` (${h.views.toLocaleString('en-US')} views)` : ''}`)
          .join('\n')}`
      : '',
    style.pacing.length ? `How they cut: ${style.pacing.join(' | ')}` : '',
    'Write our own hook in that shape, about our own thing. Never reuse their words, footage, faces or music.',
  ]
    .filter(Boolean)
    .join('\n');
}

/** The words we go looking with: our own subject, in plain language. Pure. */
export function studyQuery(settings: SocialSettings): string {
  const stop = new Set([
    'the', 'a', 'an', 'is', 'are', 'and', 'or', 'of', 'in', 'on', 'for', 'to', 'we', 'our', 'it', 'its', 'with', 'that',
    'this', 'app', 'company', 'business', 'which', 'who', 'what',
  ]);
  const words = (settings.brief.about || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stop.has(w));
  const subject = [...new Set(words)].slice(0, 6).join(' ');
  return subject ? `${subject} ${marketName()}` : marketName();
}

/**
 * Find reels, watch the ones never watched, keep what was found.
 *
 * Returns how many were watched this time. It never throws on one reel: a video
 * Gemini cannot read is one lesson missed, not a failed run.
 */
export async function studyViral(params: { settings: SocialSettings; query?: string; links?: string[]; clip?: Buffer }): Promise<{
  /** False when there was something to learn and nothing was. */
  ok: boolean;
  watched: number;
  looked: number;
  note: string;
}> {
  const settings = params.settings;
  const date = new Date().toISOString().slice(0, 10);

  let candidates: ViralShort[] = [];
  const { clip } = params;
  const handed = clip ? (params.links ?? []).slice(0, 1) : (params.links ?? []).map(youtubeLink).filter((l): l is string => Boolean(l));
  if (handed.length) {
    // A link the owner handed over: no view count to go by, and that is fine —
    // they are not asking the desk whether it is popular.
    candidates = handed.map((url) => ({
      videoId: clip ? createHash('sha256').update(url).digest('hex').slice(0, 20) : (new URL(url).searchParams.get('v') ?? url),
      url,
      title: '',
      channel: '',
      views: 0,
      likes: 0,
      seconds: 0,
      publishedAtMs: 0,
    }));
  } else {
    candidates = await youtubeViralShorts({
      query: params.query?.trim() || studyQuery(settings),
      country: /pakistan/i.test(marketName()) ? 'PK' : 'US',
      credentials: await loadCredentials('youtube').catch(() => null),
      want: STUDY_PER_RUN * 3,
    });
  }
  if (!candidates.length) {
    return {
      ok: false,
      watched: 0,
      looked: 0,
      note: 'Nothing to watch. To find viral reels by itself the desk needs your YouTube account, connected on the Connected accounts page. Until then it can study any reel you give it yourself.',
    };
  }

  const fresh: ViralShort[] = [];
  for (const c of candidates) {
    if (fresh.length >= STUDY_PER_RUN) break;
    // A copy is of what was on the screen, and a feed shows one video after the other at the same address.
    if (clip || !(await studyRef().doc(c.videoId).get()).exists) fresh.push(c);
  }
  if (!fresh.length) {
    // Handed over once more: it is the newest lesson again.
    if (handed.length) await Promise.all(candidates.map((c) => studyRef().doc(c.videoId).update({ atMs: Date.now() })));
    return { ok: true, watched: 0, looked: candidates.length, note: 'Every reel it found had already been studied.' };
  }

  let watched = 0;
  let why = '';
  for (const reel of fresh) {
    try {
      const read = await watchReference({ settings, date, ...(clip ? { file: { bytes: clip, name: reel.url } } : { youtube: reel.url }) });
      const study: ViralStudy = {
        atMs: Date.now(),
        videoId: reel.videoId,
        url: reel.url,
        title: reel.title,
        channel: reel.channel,
        views: reel.views,
        likes: reel.likes,
        // The model's own count of the seconds is its weakest field; YouTube's is a fact.
        seconds: reel.seconds || read.seconds || 0,
        publishedAtMs: reel.publishedAtMs,
        read,
      };
      await studyRef().doc(reel.videoId).set(study);
      watched += 1;
    } catch (e) {
      const { message } = e as Error;
      logger.warn('research: a viral reel could not be watched', { url: reel.url, error: message });
      // Google's own words would send a customer to look at their plan, which has nothing to do with it.
      why = /^429:/.test(message) ? 'The AI that watches videos is over its limit just now. Try again later today or tomorrow.' : message.slice(0, 200);
    }
  }

  // The oldest studies stop being this market's style and start being last
  // quarter's, and they cost a read on every piece the desk writes.
  const all = await studyRef().orderBy('atMs', 'desc').get();
  for (const old of all.docs.slice(STUDY_KEEP)) await old.ref.delete().catch(() => undefined);

  return {
    ok: watched > 0,
    watched,
    looked: candidates.length,
    note: watched
      ? `Watched ${watched} ${watched === 1 ? 'reel' : 'reels'} and took ${watched === 1 ? 'it' : 'them'} apart.`
      : handed.length
        ? `The team could not watch that video, and nothing was learned from it. ${why}`
        : 'It found reels but could not watch any of them this time. Try again in a few minutes.',
  };
}

const AskSchema = z.object({
  /** What to go looking for. Empty uses our own subject. */
  query: z.string().trim().max(120).optional(),
  /** Reels to study instead of searching — YouTube links the owner pasted. */
  links: z.array(z.string().trim().max(500)).max(STUDY_PER_RUN).optional(),
  /** A video on another site, copied by Vexa in Chrome. `links` then has the one page it was on. */
  clip: COPY.optional(),
});

/** Watch viral reels now, and read back everything learned so far. */
export const researchStudyViral = deskCall('research', { asks: 0.02, timeoutSeconds: 540, memory: '1GiB' }, async (req) => {
  const ctx = requireAuth(req);
  const parsed = AskSchema.safeParse(req.data ?? {});
  if (!parsed.success || (parsed.data.clip && !parsed.data.links?.length)) throw new HttpsError('invalid-argument', 'Invalid request.');
  const ask = parsed.data;
  // Without this it would go and watch three others instead.
  if (ask.links?.length && !ask.clip && !ask.links.some(youtubeLink)) {
    throw new HttpsError('invalid-argument', 'That is not a YouTube video link. For a video on another site, open it in Chrome and ask Vexa there to learn from it.');
  }
  if (!geminiReady()) {
    return {
      ok: false,
      note: 'Videos cannot be watched just now: the AI for it is not switched on. What was learned before is below.',
      ...(await learnedStyle()),
      studies: await recentStudies(),
    };
  }
  await rateLimit(ctx.uid, 'studyViral', 10, 3600);

  const settings = await getSocialSettings();
  const clip = ask.clip ? await takeCopy(ask.clip) : undefined;
  const run = await studyViral({ settings, query: ask.query, links: ask.links, clip });
  // The note first: Vexa in the browser reads the beginning of an answer.
  return { ok: run.ok, note: run.note, ...(await learnedStyle()), studies: await recentStudies() };
});

/** Everything studied, for the screen: the numbers and the breakdown, newest first. */
async function recentStudies(): Promise<ViralStudy[]> {
  const snap = await studyRef().orderBy('atMs', 'desc').limit(STUDY_KEEP).get();
  return snap.docs.map((d) => d.data() as ViralStudy);
}

/** Read back what has been learned, without watching anything new. */
export const researchViralStyle = deskCall('research', async () => ({
  ...(await learnedStyle()),
  studies: await recentStudies(),
  note: '',
}));

/**
 * Every Monday: three more reels, so the style the desk edits in is this
 * month's and not the month it was switched on. Monday at 7, an hour before the
 * competitor sweep, so the research the team reads that morning is already new.
 */
export const researchViralWeekly = onSchedule(
  { schedule: '0 7 * * 1', timeZone: 'Asia/Karachi', region: 'asia-south1', timeoutSeconds: 540, memory: '1GiB' },
  () =>
    forEachWorkspace('research', async () => {
      if (!geminiReady()) return;
      const settings = await getSocialSettings();
      if (!settings.enabled) return;
      const run = await studyViral({ settings });
      logger.info('research: viral reel study', { watched: run.watched, looked: run.looked });
    }),
);
