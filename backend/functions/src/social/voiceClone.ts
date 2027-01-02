/**
 * The owner's own voice, spoken by their own phone.
 *
 * The desk can already read a line aloud — Gemini's speech model, free, in a
 * voice that is nobody's. What it could never do is read it in *your* voice:
 * the one recording you gave it only helped when the writer happened to reuse
 * those exact words (`footage.ts` `sameLine`), which is almost never.
 *
 * Cloning a voice needs a model, and every route to one was closed: the paid
 * APIs cost money the owner will not spend, and every voice model bundled with
 * the obvious open-source studios carries non-commercial weights, which a paid
 * product cannot touch. OpenVoice v2 is the exception — MIT, weights included —
 * and it is small enough to run on a phone.
 *
 * **So the phone does it, and this file is only the post box.** Nothing here
 * synthesises anything; there is no model on the server and no bill:
 *
 * 1. `vexaVoiceWork` tells the app which pieces have a line waiting and where
 *    the desk's own read of it is — the WAV the renderer spoke, kept beside the
 *    reel on purpose, because no phone can pull audio back out of an MP4. One
 *    signed URL per piece, read-only.
 * 2. The app downloads that read, repaints it with the owner's voice (two ONNX
 *    models, on the device, offline) and uploads the take.
 * 3. `vexaVoiceDone` records the take on the piece and marks the reel for a
 *    re-cut. The sweep already cuts a reel again when its voice is wrong
 *    (`needsMedia`), so the reel comes back narrated by the owner with no new
 *    machinery at all — and `renderTries` caps that at three attempts, so a
 *    phone that keeps failing cannot spin the renderer.
 *
 * Why per piece and not in the voice library: the library is the handful of
 * lines the owner actually said, capped at 60. Filling it with a machine take
 * of every reel would blow that cap and, worse, hand the writer synthesised
 * lines to reuse as if they were real recordings.
 */
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { HttpsError } from 'firebase-functions/v2/https';
import { z } from 'zod';

import { storage } from '../lib/firebase';
import { input as asked, requireAuth } from '../lib/guards';
import { rateLimit } from '../lib/ratelimit';
import { CLONE_FOLDER, sameLine } from './footage';
import type { VoiceLine } from './footage';
import { ffmpegPath, runFfmpeg } from './reel';
import { FORMAT_SPECS } from './types';
import type { SocialPost } from './types';
import { deskCall, sdb, wsPath } from './workspace';

/**
 * The two models the phone runs, and the only thing about this feature that
 * costs anything at all: 125 MB of download, once per phone.
 *
 * They are OpenVoice v2's tone-colour pair — an extractor that turns a voice
 * into 256 numbers, and a converter that repaints one read in another voice.
 * Audio in, audio out: no text, no tokeniser, no phonemiser, which is exactly
 * why a phone can run them.
 *
 * shortcut: these are somebody else's ONNX export of MIT weights and the
 * export itself names no licence, so the app links to it rather than us
 * redistributing it. Replace both URLs with our own export, in our own bucket,
 * before this ships to a customer who is not the owner.
 */
const MODELS = {
  sampleRate: 22_050,
  fft: 1024,
  hop: 256,
  extract: {
    url: 'https://huggingface.co/seasonstudio/openvoice_tone_clone_onnx/resolve/main/tone_color_extract_model.onnx',
    bytes: 3_257_992,
  },
  convert: {
    url: 'https://huggingface.co/seasonstudio/openvoice_tone_clone_onnx/resolve/main/tone_clone_model.onnx',
    bytes: 127_891_564,
  },
} as const;

/** Where the reference read lands — one per workspace, overwritten each time. */
const referencePath = () => `${wsPath(CLONE_FOLDER)}reference.wav`;

/** How many pieces one sweep offers the phone. A take is a minute of its CPU. */
const WORK_LIMIT = 5;

/** Past this the file is not a voice-over, whatever it says it is. */
const MAX_TAKE_BYTES = 12 * 1024 * 1024;
const MAX_TAKE_SECONDS = 120;

/** How long the app has to fetch a read before the link dies. */
const LINK_MS = 30 * 60_000;

export interface VoiceJob {
  postId: string;
  /** The words to speak, exactly as the reel will show them. */
  line: string;
  /** The desk's own read of that line, as a WAV, to be repainted. Null when it has none yet. */
  readUrl: string | null;
  /** How long that read runs, so the app can size its buffers before fetching. */
  readSeconds: number;
  /** Where the app must put its take. */
  uploadPath: string;
  date: string;
  format: string;
}

/** What this piece says aloud, as the renderer would speak it. Pure. */
export const spokenLine = (post: SocialPost): string => {
  const script = post.script;
  if (!script) return '';
  const voiceover = (script.voiceover ?? '').trim();
  if (voiceover) return voiceover;
  // A writer who left the voice-over empty still wrote every line on screen,
  // and the renderer speaks those instead — so that is what to clone.
  return [script.hook, ...(script.frames ?? []).map((f) => f.overlay), script.cta]
    .map((l) => (l ?? '').trim())
    .filter(Boolean)
    .join(' ');
};

/**
 * Which pieces are waiting for the owner's voice.
 *
 * A piece qualifies when it is a video format, it has a line, and it has no
 * take yet. A piece already narrated by the owner is never offered again — the
 * phone would spend a minute of battery reproducing what it already made.
 */
export const vexaVoiceWork = deskCall('content', async () => {
  const snap = await sdb.collection('socialPosts').orderBy('date', 'desc').limit(40).get();
  const jobs: VoiceJob[] = [];

  for (const doc of snap.docs) {
    if (jobs.length >= WORK_LIMIT) break;
    const post = doc.data() as SocialPost;
    const format = post.format ?? 'reel';
    if (FORMAT_SPECS[format]?.kind !== 'video') continue;
    if (post.clonedVoice?.path) continue;
    const line = spokenLine(post);
    if (!line) continue;

    // No read kept means the piece has not been cut yet, or it was cut before
    // this existed. Offer it anyway with the line only: the app shows it as
    // waiting rather than hiding it, and the next cut leaves the read behind.
    // A read of the words the piece used to say is no read at all — repainting
    // it would hand back the owner's voice saying what the reel no longer shows.
    const kept = post.voiceRead ?? null;
    const read = kept && sameLine(kept.line ?? '', line) ? kept : null;
    let readUrl: string | null = null;
    if (read?.path) {
      const [url] = await storage
        .bucket()
        .file(read.path)
        .getSignedUrl({ action: 'read', expires: Date.now() + LINK_MS })
        .catch(() => [null as unknown as string]);
      readUrl = url ?? null;
    }

    jobs.push({
      postId: doc.id,
      line: line.slice(0, 2000),
      readUrl,
      readSeconds: read?.seconds ?? 0,
      uploadPath: `${wsPath(CLONE_FOLDER)}${doc.id}.wav`,
      date: post.date ?? '',
      format,
    });
  }

  return { jobs, folder: wsPath(CLONE_FOLDER), models: MODELS };
});

/**
 * Turn one of the owner's own recordings into the reference the phone learns
 * their voice from.
 *
 * The phone records AAC in an MP4 (`expo-audio`) and can neither decode that
 * nor resample it — there is no ffmpeg on a phone and no audio decoder it can
 * reach from JavaScript. The desk has ffmpeg for the reels already, so it does
 * the one thing the phone cannot: hands back the same recording as a plain
 * 22.05 kHz mono WAV, which is the only format the app has to understand.
 */
export const vexaVoiceReference = deskCall('content', async (req) => {
  const ctx = requireAuth(req);
  const ask = asked(z.object({ id: z.string().trim().min(1).max(120) }), req.data, 'Choose the recording to learn from.');
  await rateLimit(ctx.uid, 'voiceReference', 20, 3600);

  const snap = await sdb.collection('ownVoice').doc(ask.id).get();
  const rec = snap.data() as VoiceLine | undefined;
  if (!rec?.path) throw new HttpsError('not-found', 'That recording is not there any more.');

  const dir = await mkdtemp(path.join(tmpdir(), 'vexa-voice-'));
  try {
    const src = path.join(dir, 'reference-in');
    await storage.bucket().file(rec.path).download({ destination: src });
    const out = path.join(dir, 'reference.wav');
    // 15 seconds is plenty of voice to learn from and keeps the phone's first
    // run short; mono, because the models take one channel.
    await runFfmpeg(ffmpegPath(), [
      '-y',
      '-i',
      src,
      '-t',
      '15',
      '-ac',
      '1',
      '-ar',
      String(MODELS.sampleRate),
      '-c:a',
      'pcm_s16le',
      out,
    ]);
    const { size } = await stat(out);
    if (size <= 44) throw new HttpsError('failed-precondition', 'That recording has no sound in it.');

    const file = storage.bucket().file(referencePath());
    await file.save(await readFile(out), {
      contentType: 'audio/wav',
      resumable: false,
    });
    const [url] = await file.getSignedUrl({ action: 'read', expires: Date.now() + LINK_MS });
    return {
      url,
      seconds: (size - 44) / (MODELS.sampleRate * 2),
      line: rec.line ?? '',
      models: MODELS,
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

const DoneSchema = z.object({
  postId: z.string().trim().min(1).max(120),
  /** Where the app put it — checked against the folder, never trusted as given. */
  storagePath: z.string().trim().min(1).max(500),
  /** Measured on the phone: the converter writes 22.05 kHz, not the desk's 24. */
  seconds: z.number().positive().max(MAX_TAKE_SECONDS),
  /** The words the app was given and spoke, so a script rewritten meanwhile is caught. */
  line: z.string().trim().min(1).max(2000),
});

/**
 * The app's take is in: keep it on the piece and have the reel cut again.
 *
 * The path is checked against this workspace's own folder and the file against
 * the bucket, because a document pointing at a voice that is not there is a
 * reel that renders silent and a sweep that retries it twice more for nothing.
 */
export const vexaVoiceDone = deskCall('content', async (req) => {
  const ctx = requireAuth(req);
  const ask = asked(DoneSchema, req.data, 'Finish the upload before saving the voice.');
  await rateLimit(ctx.uid, 'voiceClone', 60, 3600);

  const want = `${wsPath(CLONE_FOLDER)}${ask.postId}.wav`;
  if (ask.storagePath !== want) {
    throw new HttpsError('invalid-argument', 'That voice file is not in this workspace’s voice folder.');
  }

  const ref = sdb.collection('socialPosts').doc(ask.postId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'That piece is not there any more.');

  const file = storage.bucket().file(ask.storagePath);
  const [exists] = await file.exists();
  if (!exists) throw new HttpsError('failed-precondition', 'The voice file did not arrive. Send it again.');
  const [meta] = await file.getMetadata();
  const bytes = Number(meta.size ?? 0);
  if (!bytes || bytes > MAX_TAKE_BYTES) {
    await file.delete().catch(() => undefined);
    throw new HttpsError('invalid-argument', 'That file is not a voice-over.');
  }

  // A phone takes a minute or two over a take, and the writer may have been
  // asked for changes in between. The take says what the app was given; if the
  // piece says something else now, that take is of the old words and laying it
  // under the new ones would be the reel lying to the viewer.
  const line = spokenLine(snap.data() as SocialPost);
  if (!line || !sameLine(ask.line, line)) {
    await file.delete().catch(() => undefined);
    throw new HttpsError('failed-precondition', 'That piece was rewritten while your phone was speaking. Read it again.');
  }

  await ref.set(
    {
      clonedVoice: { path: ask.storagePath, seconds: ask.seconds, atMs: Date.now(), line },
      // The sweep cuts a reel again when its voice is wrong; this is the same
      // thing — the reel it has now is read by a machine, and a better voice
      // for the same words is on file.
      voiceMissing: true,
    },
    { merge: true },
  );

  return { ok: true, seconds: ask.seconds };
});

/**
 * Forget the take, and the reel goes back to the desk's own read on its next cut.
 *
 * The file goes before the document: a document left behind would point the
 * renderer at a voice that is not there.
 */
export const vexaVoiceForget = deskCall('content', async (req) => {
  requireAuth(req);
  const ask = asked(z.object({ postId: z.string().trim().min(1).max(120) }), req.data, 'Choose the post whose voice should be forgotten.');
  const ref = sdb.collection('socialPosts').doc(ask.postId);
  const post = (await ref.get()).data() as SocialPost | undefined;
  const kept = post?.clonedVoice?.path;
  if (kept?.startsWith(wsPath(CLONE_FOLDER))) {
    await storage.bucket().file(kept).delete().catch(() => undefined);
  }
  await ref.set({ clonedVoice: null, voiceMissing: true }, { merge: true });
  return { ok: true };
});
