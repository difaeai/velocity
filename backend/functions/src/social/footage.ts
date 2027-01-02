/**
 * What goes under the words: footage and a music track.
 *
 * A reel that is only type on one colour reads as made by a machine. One clip
 * per beat, cut where the line changes, with a track under it, reads as made
 * by somebody who sat with an editor — which is the whole difference the
 * reels are judged on.
 *
 * - **Footage** is our own clips first — the library the admin fills from
 *   Automation, under `socialClips/` — then Pixabay stock for the beats left
 *   over, searched with the scene the writer already wrote for each frame.
 *   Pixabay needs `PIXABAY_API_KEY` (free). With neither, the reel stays
 *   typography.
 * - **Music** is the library under `socialMusic/`, filled from Automation with
 *   tracks cleared for Instagram (Meta Sound Collection, Pixabay Music), and
 *   the shared public-domain starter tracks under `studioMusic/` while that is
 *   empty. Instagram's own trending sounds cannot be attached through any API,
 *   and a copyrighted song baked into the file gets the reel muted — so the
 *   research desk lists this week's trending sounds in the queue instead, for
 *   whoever posts by hand.
 * - **Voice-over** is the writer's spoken line read by Gemini's free speech
 *   model, mixed over the music. No key, no voice.
 *
 * Everything here fails soft: a missing clip or track is a plainer reel, never
 * a failed one.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { logger } from 'firebase-functions';
import type { HttpsError } from 'firebase-functions/v2/https';

import { overBudget } from '../ai/config';
import { db, storage } from '../lib/firebase';
import { geminiReady, geminiSpeech } from './gemini';
import { renderReel, type ReelPlan } from './reel';
import { stockQuery } from './stockSearch';
import { sdb, workspaceBrand, wsPath } from './workspace';
import { inspectVideo, SAFETY_POLICY_VERSION } from './safety';

/** Where the admin's libraries live in the bucket. */
export const MUSIC_FOLDER = 'socialMusic/';
export const CLIPS_FOLDER = 'socialClips/';
/** The owner's own pictures, from their phone or their camera roll (My media). */
export const PHOTOS_FOLDER = 'socialPhotos/';
/** The owner's own voice, one file per line they recorded (My media). */
export const VOICE_FOLDER = 'socialVoice/';
/** Public-domain (CC0) starter tracks every desk falls back to while its own library is empty. */
export const SHARED_MUSIC_FOLDER = 'studioMusic/';

/**
 * What to search when a scene finds nothing. The desk's own beat in the house;
 * the customer's own trade otherwise — "city traffic night" is the right
 * fallback for a ride-hailing app and the wrong one for a bakery, and a
 * customer whose reel finds nothing was getting Velocity's b-roll.
 */
function fallbackScene(): string {
  const what = workspaceBrand()?.what?.trim();
  return what ? stockQuery(what, 3) || 'business' : 'city traffic night';
}

export interface StockFile {
  url: string;
  width: number;
  height: number;
}

interface PixabayHit {
  id: number;
  user_id: number;
  videos: Record<string, StockFile>;
}

/**
 * The smallest file that still fills a 720-wide frame. Instagram re-encodes
 * everything, so a 4K source is only a slower download.
 */
export function pickFile(files: StockFile[]): StockFile | null {
  const usable = files.filter((f) => f.url);
  const area = (f: StockFile) => f.width * f.height;
  const sharp = usable.filter((f) => Math.min(f.width, f.height) >= 720).sort((a, b) => area(a) - area(b));
  return sharp[0] ?? usable.sort((a, b) => area(b) - area(a))[0] ?? null;
}

/** A stable spread over a library, so each piece starts somewhere else and a re-cut keeps its picks. */
export function trackIndex(postId: string, count: number): number {
  let h = 0;
  for (const c of postId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % count;
}

/** `count` items from a library, starting at this piece's place in it, no repeats. */
export function rotate<T>(items: T[], postId: string, count: number): T[] {
  if (!items.length) return [];
  const start = trackIndex(postId, items.length);
  return Array.from({ length: Math.min(count, items.length) }, (_, i) => items[(start + i) % items.length]);
}

/** Pixabay's videos come in every shape; a tall one crops into a reel without losing the subject. */
export function fitsOrientation(hit: PixabayHit, orientation: 'portrait' | 'landscape'): boolean {
  const file = pickFile(Object.values(hit.videos ?? {}));
  if (!file) return false;
  return orientation === 'portrait' ? file.height > file.width : file.width >= file.height;
}

/** Pixabay's terms: the same search must be answered from our own copy for 24 hours. */
const SEARCH_CACHE_MS = 24 * 60 * 60 * 1000;

// shortcut: expired cache docs are never deleted — a few small ones a day; sweep them if that grows.
export async function searchPixabay(key: string, query: string): Promise<PixabayHit[]> {
  if (!query) return [];
  const doc = db.doc(`socialStockSearches/${createHash('sha1').update(query.toLowerCase()).digest('hex')}`);
  // A cache that cannot be read is a search, never a failure.
  const cached = (await doc.get().catch(() => null))?.data() as { atMs: number; hits: PixabayHit[] } | undefined;
  if (cached && Date.now() - cached.atMs < SEARCH_CACHE_MS) return cached.hits;

  const url = new URL('https://pixabay.com/api/videos/');
  url.searchParams.set('key', key);
  url.searchParams.set('q', query.slice(0, 100));
  url.searchParams.set('per_page', '20');
  url.searchParams.set('safesearch', 'true');
  // Real footage only: "animation" is mostly green-screen buttons and motion graphics.
  url.searchParams.set('video_type', 'film');
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Pixabay said ${res.status}`);
  // Only what the render reads, so twenty hits stay a small document.
  const hits = (((await res.json()) as { hits?: PixabayHit[] }).hits ?? []).map((h) => ({
    id: h.id,
    user_id: h.user_id,
    videos: h.videos,
  }));
  await doc.set({ query, atMs: Date.now(), hits }).catch(() => {});
  return hits;
}

interface PixabayPhoto {
  id: number;
  user_id: number;
  largeImageURL: string;
  imageWidth: number;
  imageHeight: number;
}

/** Pixabay's photo search, under the same 24-hour rule and key as the footage. */
export async function searchPixabayPhotos(
  key: string,
  query: string,
  orientation: 'vertical' | 'horizontal',
): Promise<PixabayPhoto[]> {
  if (!query) return [];
  // Its own cache key: the same words as a footage search are a different answer.
  const id = createHash('sha1').update(`photo:${orientation}:${query.toLowerCase()}`).digest('hex');
  const doc = db.doc(`socialStockSearches/${id}`);
  const cached = (await doc.get().catch(() => null))?.data() as { atMs: number; photos: PixabayPhoto[] } | undefined;
  if (cached?.photos && Date.now() - cached.atMs < SEARCH_CACHE_MS) return cached.photos;

  const url = new URL('https://pixabay.com/api/');
  url.searchParams.set('key', key);
  url.searchParams.set('q', query.slice(0, 100));
  url.searchParams.set('image_type', 'photo');
  url.searchParams.set('orientation', orientation);
  url.searchParams.set('per_page', '20');
  url.searchParams.set('safesearch', 'true');
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Pixabay said ${res.status}`);
  const photos = (((await res.json()) as { hits?: PixabayPhoto[] }).hits ?? [])
    .filter((h) => h.largeImageURL)
    .map((h) => ({ id: h.id, user_id: h.user_id, largeImageURL: h.largeImageURL, imageWidth: h.imageWidth, imageHeight: h.imageHeight }));
  await doc.set({ query, atMs: Date.now(), photos }).catch(() => {});
  return photos;
}

/**
 * One stock photograph for a frame, downloaded to `out`. The search is tried
 * shorter when the full one finds nothing; `skip` keeps a carousel from showing
 * the same photo twice. Null with no key or no match.
 */
export async function stockPhoto(params: {
  query: string;
  orientation: 'vertical' | 'horizontal';
  out: string;
  skip?: Set<number>;
}): Promise<string | null> {
  const key = process.env.PIXABAY_API_KEY?.trim();
  if (!key || !params.query.trim()) return null;
  const words = params.query.trim().split(/\s+/);
  for (const query of [words.join(' '), words.slice(0, 2).join(' ')]) {
    const hit = (await searchPixabayPhotos(key, query, params.orientation)).find((p) => !params.skip?.has(p.id));
    if (!hit) continue;
    const res = await fetch(hit.largeImageURL, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) continue;
    await writeFile(params.out, Buffer.from(await res.arrayBuffer()));
    params.skip?.add(hit.id);
    return params.out;
  }
  return null;
}

/**
 * Download one stock clip per scene into `dir`, never the same video twice.
 *
 * A scene that finds nothing is tried shorter, then as the fallback, so the
 * clips stay in step with the beats; one that still fails is skipped and the
 * renderer reuses another clip in its place.
 */
async function stockClips(scenes: string[], orientation: 'portrait' | 'landscape', dir: string): Promise<string[]> {
  const key = process.env.PIXABAY_API_KEY?.trim();
  if (!key || !scenes.length) return [];

  const used = new Set<number>();
  const usedBy = new Set<number>();
  // Two clips from one contributor are usually one shoot, which reads as a repeat;
  // then a clip the wrong shape for the frame. Stable, so Pixabay's order breaks ties.
  const rank = (h: PixabayHit) => (usedBy.has(h.user_id) ? 2 : 0) + (fitsOrientation(h, orientation) ? 0 : 1);
  const paths: string[] = [];
  for (const [i, scene] of scenes.entries()) {
    try {
      let hit: PixabayHit | undefined;
      for (const query of [stockQuery(scene), stockQuery(scene, 2), fallbackScene()]) {
        const fresh = (await searchPixabay(key, query)).filter((h) => !used.has(h.id) && pickFile(Object.values(h.videos ?? {})));
        hit = fresh.sort((a, b) => rank(a) - rank(b))[0];
        if (hit) break;
      }
      const file = hit && pickFile(Object.values(hit.videos));
      if (!hit || !file) continue;

      const res = await fetch(file.url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) continue;
      const out = path.join(dir, `stock-${i}.mp4`);
      await writeFile(out, Buffer.from(await res.arrayBuffer()));
      used.add(hit.id);
      usedBy.add(hit.user_id);
      paths.push(out);
    } catch (e) {
      logger.warn('social: a stock clip did not arrive', { scene, error: (e as Error).message });
    }
  }
  return paths;
}

/** Everything in one library folder, in a stable order. */
async function library(folder: string, safetyChecked = false) {
  const [files] = await storage.bucket().getFiles({ prefix: folder });
  const listed = await Promise.all(
    files
      .filter((file) => !file.name.endsWith('/'))
      .map(async (file) => {
        if (safetyChecked) {
          const [meta] = await file.getMetadata();
          if (meta.metadata?.vexaSafetyPolicyVersion !== String(SAFETY_POLICY_VERSION)) return null;
        }
        return file;
      }),
  );
  return listed.filter((file): file is (typeof files)[number] => file !== null).sort((a, b) => a.name.localeCompare(b.name));
}

/** Up to `count` of our own clips for this piece, downloaded into `dir`. */
async function ownClips(postId: string, count: number, dir: string): Promise<string[]> {
  const picked = rotate(await library(wsPath(CLIPS_FOLDER), true), postId, count);
  const paths: string[] = [];
  for (const [i, clip] of picked.entries()) {
    const out = path.join(dir, `own-${i}${path.extname(clip.name)}`);
    await clip.download({ destination: out });
    paths.push(out);
  }
  return paths;
}

/**
 * Up to `count` of the owner's own pictures for this piece, downloaded into
 * `dir`. Rotated by post id exactly as the clips and the music are, so a
 * fortnight of reels does not open on the same photograph.
 */
async function ownPhotos(postId: string, count: number, dir: string): Promise<string[]> {
  const picked = rotate(await library(wsPath(PHOTOS_FOLDER), true), postId, count);
  const paths: string[] = [];
  for (const [i, photo] of picked.entries()) {
    const out = path.join(dir, `photo-${i}${path.extname(photo.name) || '.jpg'}`);
    await photo.download({ destination: out });
    paths.push(out);
  }
  return paths;
}

/** The library track for this piece, downloaded into `dir`; the shared starter tracks when ours is empty. */
async function libraryTrack(postId: string, dir: string): Promise<{ path: string; name: string } | null> {
  const own = await library(wsPath(MUSIC_FOLDER));
  const [track] = rotate(own.length ? own : await library(SHARED_MUSIC_FOLDER), postId, 1);
  if (!track) return null;
  const out = path.join(dir, `music${path.extname(track.name)}`);
  await track.download({ destination: out });
  return { path: out, name: path.basename(track.name) };
}

/** How a voice-over is read: like somebody talking to camera, not an announcement. */
export const VOICE_STYLE =
  'Warm, upbeat and conversational, like a creator talking to the camera. Natural pace. ' +
  'Where the words are Roman Urdu, say them the way a Pakistani speaker would.';

/** Seconds of audio in a 24 kHz mono 16-bit WAV, which is what the speech model returns. */
export const wavSeconds = (bytes: number) => Math.max(0, bytes - 44) / 48_000;

/**
 * One of the owner's own recordings, as the words it says. Their voice is only
 * ever used for words they actually said: a recording laid under a line it does
 * not say is the reel telling the viewer something the voice is not.
 */
export interface VoiceLine {
  atMs: number;
  /** The file in the bucket, under `socialVoice/`. */
  path: string;
  /** What they said, as it was recorded or typed. */
  line: string;
  /** How long the recording runs; the renderer needs it to fit the voice to the reel. */
  seconds: number;
  name: string;
}

export const voiceLinesRef = () => sdb.collection('ownVoice');

/** Punctuation, case and spacing are not what the voice said. Pure. */
export const sameLine = (a: string, b: string): boolean => spoken(a) === spoken(b) && spoken(a).length > 0;

const spoken = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The lines the owner has recorded in their own voice, newest first — what the writer is shown. */
export async function recordedVoiceLines(limit = 12): Promise<string[]> {
  const snap = await voiceLinesRef().orderBy('atMs', 'desc').limit(limit).get();
  return snap.docs.map((d) => (d.data() as VoiceLine).line).filter((l) => typeof l === 'string' && l.trim().length > 0);
}

/** The folder a piece's cloned voice-over lands in, made on the phone. */
export const CLONE_FOLDER = 'socialVoiceClone/';

/**
 * The voice the phone made for this one piece, in the owner's own voice.
 *
 * The app speaks the piece's line by repainting the desk's own read with the
 * owner's voice (OpenVoice's tone-colour models, on the phone, free) and leaves
 * the result here. It is per piece rather than in the voice library on purpose:
 * the library is the handful of lines the owner actually said, and filling it
 * with one-off machine takes would blow its 60-line cap in two months and leave
 * the writer reading synthesised lines back as if they were real recordings.
 */
async function clonedVoice(
  take: { path: string; seconds: number; line: string },
  text: string,
  dir: string,
): Promise<{ path: string; seconds: number } | null> {
  if (!take.path.startsWith(wsPath(CLONE_FOLDER)) || !(take.seconds > 0)) return null;
  // A rewritten script leaves a take of the words the piece used to say. Laying
  // that under the new ones is the reel telling the viewer something its voice
  // is not — the same rule `ownVoice` holds to, for the same reason.
  if (!sameLine(take.line ?? '', text)) return null;
  const file = storage.bucket().file(take.path);
  const [exists] = await file.exists();
  if (!exists) return null;
  const out = path.join(dir, 'voice-clone.wav');
  await file.download({ destination: out });
  // The phone measured it. `wavSeconds` assumes the desk's own 24 kHz and the
  // converter writes 22.05 kHz, so deriving it here would run 9% short.
  return { path: out, seconds: take.seconds };
}

/** The owner's own recording of exactly these words, downloaded into `dir`, or null when they never said them. */
async function ownVoice(text: string, dir: string): Promise<{ path: string; seconds: number } | null> {
  const snap = await voiceLinesRef().orderBy('atMs', 'desc').limit(30).get();
  const hit = snap.docs.map((d) => d.data() as VoiceLine).find((v) => sameLine(v.line ?? '', text));
  if (!hit?.path) return null;
  const out = path.join(dir, `voice-own${path.extname(hit.path) || '.m4a'}`);
  await storage.bucket().file(hit.path).download({ destination: out });
  return { path: out, seconds: hit.seconds > 0 ? hit.seconds : 12 };
}

/**
 * The spoken line, read into `dir`.
 *
 * The owner's own voice first — if they have recorded these exact words, that
 * recording is the voice-over, and it costs nothing and needs no key. Gemini's
 * speech model reads anything else, and with no key, no line or no AI budget
 * left this month the reel is music only.
 */
async function voiceOver(
  text: string,
  dir: string,
  clone?: { path: string; seconds: number; line: string } | null,
): Promise<{ path: string; seconds: number; own: boolean } | null> {
  if (!text.trim()) return null;
  // The phone's own take of this exact line comes first: it is this piece's
  // words in the owner's voice, which is better than a recording of different
  // words and better than a model reading it.
  const cloned = clone
    ? await clonedVoice(clone, text, dir).catch((e) => {
        logger.warn('social: could not read the voice the app made', { error: (e as Error).message });
        return null;
      })
    : null;
  if (cloned) return { ...cloned, own: true };
  const own = await ownVoice(text, dir).catch((e) => {
    logger.warn('social: could not read the owner’s own recording', { error: (e as Error).message });
    return null;
  });
  if (own) return { ...own, own: true };
  if (!geminiReady() || overBudget()) return null;
  const wav = await geminiSpeech(text.trim(), VOICE_STYLE);
  const out = path.join(dir, 'voice.wav');
  await writeFile(out, wav);
  return { path: out, seconds: wavSeconds(wav.length), own: false };
}

/**
 * Fetch the footage and the track for one reel.
 *
 * `footage: false` skips the clips — slides attached by hand are the backdrop
 * then. The note is for the work log: what is under the words, and why not
 * more.
 */
export async function underlay(params: {
  postId: string;
  scenes: string[];
  orientation: 'portrait' | 'landscape';
  footage: boolean;
  /** The script's spoken line; empty means no voice-over. */
  voiceover?: string;
  /** This piece's voice-over as the phone made it, in the owner's own voice, with the words it says. */
  clonedVoice?: { path: string; seconds: number; line: string } | null;
}): Promise<{
  clips: string[];
  /** The owner's own pictures, fetched only when no footage came: the backdrop of last resort before the drawn art. */
  photos: string[];
  music: string | null;
  voice: { path: string; seconds: number; own: boolean } | null;
  note: string;
  cleanup: () => Promise<void>;
}> {
  const dir = await mkdtemp(path.join(tmpdir(), 'velocity-underlay-'));
  const cleanup = () => rm(dir, { recursive: true, force: true }).catch(() => {});
  const soft = <T>(what: string, fallback: T) => (e: unknown) => {
    logger.warn(`social: could not fetch ${what}`, { error: (e as Error).message });
    return fallback;
  };

  // Ours take the first beats — the hook most of all — and stock fills the rest.
  const own = params.footage ? await ownClips(params.postId, params.scenes.length, dir).catch(soft('our clips', [])) : [];
  const stock = params.footage ? await stockClips(params.scenes.slice(own.length), params.orientation, dir) : [];
  // Their own pictures stand in for footage rather than beside it: a reel that
  // cuts between clips and stills looks like two reels.
  const photos =
    params.footage && !own.length && !stock.length
      ? await ownPhotos(params.postId, 6, dir).catch(soft('our pictures', []))
      : [];
  const track = await libraryTrack(params.postId, dir).catch(soft('a music track', null));
  const voice = await voiceOver(params.voiceover ?? '', dir, params.clonedVoice).catch(soft('the voice-over', null));

  const notes = [
    own.length ? `${own.length} of our clips` : null,
    stock.length ? `${stock.length} from Pixabay` : null,
    photos.length ? `${photos.length} of your own pictures` : null,
    params.footage && !own.length && !stock.length && !photos.length
      ? `no footage (${process.env.PIXABAY_API_KEY?.trim() ? 'none found' : 'no clips in the library, no Pixabay key'})`
      : null,
    track ? `music: ${track.name}` : 'no music (no track in either library)',
    voice ? `voice-over ${voice.seconds.toFixed(1)}s${voice.own ? ' in your own voice' : ''}` : params.voiceover?.trim() ? 'no voice-over' : null,
  ];
  return {
    clips: [...own, ...stock],
    photos,
    music: track?.path ?? null,
    voice,
    note: notes.filter(Boolean).join(', '),
    cleanup,
  };
}

/**
 * The reel, drawn and past the look every finished film gets.
 *
 * Google takes a close hand or a parked car for something it is not in about
 * one reel of four, and one such clip used to cost the whole piece. The clip it
 * stops at makes way for another of the same reel, and when that is refused too
 * the words stand on `localImages`. The limits are never touched. `passed` is
 * false when even that was refused or nobody could look: the caller decides.
 */
export async function renderChecked(
  plan: ReelPlan,
  opts: NonNullable<Parameters<typeof renderReel>[1]>,
): Promise<{ bytes: Buffer; clips: string[]; passed: boolean }> {
  let clips = opts.localClips ?? [];
  for (let again = false; ; again = true) {
    const bytes = await renderReel(plan, { ...opts, localClips: clips });
    try {
      await inspectVideo(bytes, { readText: false });
      return { bytes, clips, passed: true };
    } catch (e) {
      // Only a refused picture has a second; a look that could not be done is not helped by another film.
      const second = ((e as HttpsError).details as { second?: number } | undefined)?.second;
      if (!second || !clips.length) return { bytes, clips, passed: false };
      const bad = clips[(plan.beats.filter((b) => b.start < second).length - 1) % clips.length];
      const rest = clips.filter((c) => c !== bad);
      // One clip a beat, so the others stay under their own words.
      const laid = plan.beats.map((_, i) => clips[i % clips.length]);
      clips = again || !rest.length ? [] : laid.map((c, i) => (c === bad ? rest[(i + 1) % rest.length] : c));
      logger.info('social: the safety check stopped at a clip; drawing the reel again', { second, clips: clips.length });
    }
  }
}
