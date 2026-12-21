/**
 * The owner's own pictures, clips and voice — given once, used by every piece.
 *
 * The desk could already cut a reel: stock footage, a music bed and a voice
 * read by a speech model. What it could not do was look like the business it is
 * advertising. So this is where the owner hands over their own material:
 *
 * - **Pictures** go to `socialPhotos/` and sit behind the words when a piece
 *   has no footage of its own (`footage.ts`).
 * - **Clips** go to the `socialClips/` library the renderer has always cut
 *   from — their own footage takes the first beats of every reel, the hook
 *   most of all, and stock fills whatever is left.
 * - **Voice** goes to `socialVoice/`, one file per line, each stored with the
 *   words it says. A recording is only ever laid under the words it actually
 *   speaks, and the writer is shown the lines on file so it can reuse one
 *   verbatim — which is what makes a reel speak in the owner's own voice
 *   without anybody recording anything again.
 *
 * The files themselves are uploaded straight to the bucket by the console and
 * the phone, which `storage.rules` already guards by workspace. Only the voice
 * needs a callable, because the words a recording says are a document and every
 * write to the desk's documents is a callable.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { z } from 'zod';

import { storage } from '../lib/firebase';
import { requireAuth } from '../lib/guards';
import { rateLimit } from '../lib/ratelimit';
import { CLIPS_FOLDER, PHOTOS_FOLDER, VOICE_FOLDER, voiceLinesRef, type VoiceLine } from './footage';
import { deskCall, wsPath } from './workspace';

/** A reel's voice-over is one short line; past this it is a podcast, not an ad. */
const MAX_VOICE_SECONDS = 120;
/** Enough material that one more file is a mistake rather than a library. */
const MAX_FILES = 60;

/** One file in a library, as the phone and the console list it. */
export interface OwnFile {
  name: string;
  /** Bytes, so an upload that silently failed is visible. */
  size: number;
  atMs: number;
}

/** A file must be under the library it claims to be in, and nowhere else. */
function inLibrary(folder: string, storagePath: string): boolean {
  const base = wsPath(folder);
  return storagePath.startsWith(base) && !storagePath.includes('..') && storagePath.length > base.length;
}

async function list(folder: string): Promise<OwnFile[]> {
  const [files] = await storage.bucket().getFiles({ prefix: wsPath(folder) });
  return files
    .filter((f) => !f.name.endsWith('/'))
    .map((f) => ({
      name: f.name.slice(wsPath(folder).length),
      size: Number(f.metadata.size ?? 0),
      atMs: f.metadata.timeCreated ? Date.parse(f.metadata.timeCreated) : 0,
    }))
    .sort((a, b) => b.atMs - a.atMs);
}

/** Everything the owner has given the team, and what each kind is used for. */
export const socialMyMedia = deskCall('content', { timeoutSeconds: 60 }, async () => {
  const [photos, clips, voiceFiles, voiceSnap] = await Promise.all([
    list(PHOTOS_FOLDER),
    list(CLIPS_FOLDER),
    list(VOICE_FOLDER),
    voiceLinesRef().orderBy('atMs', 'desc').limit(60).get(),
  ]);
  const voice = voiceSnap.docs.map((d) => ({ id: d.id, ...(d.data() as VoiceLine) }));
  return {
    photos,
    clips,
    voice,
    // A recording whose document is gone would never be found by a script, so
    // the count that matters is the documents, not the files.
    strayVoiceFiles: Math.max(0, voiceFiles.length - voice.length),
  };
});

/**
 * Register a recording the owner just made: the file is already in the bucket,
 * this is the words it says.
 *
 * The words are the whole point. A recording with the wrong line attached would
 * be laid under a reel saying something else, so they are stored exactly as
 * given and matched exactly (bar case and punctuation) when a script asks.
 */
export const socialAddVoiceLine = deskCall('content', { timeoutSeconds: 60 }, async (req) => {
  await rateLimit(requireAuth(req).uid, 'voiceLine', 60, 3600);
  const parsed = z
    .object({
      storagePath: z.string().trim().min(1).max(400),
      line: z.string().trim().min(3).max(600),
      seconds: z.number().positive().max(MAX_VOICE_SECONDS),
      name: z.string().trim().max(120).optional(),
    })
    .safeParse(req.data);
  if (!parsed.success) {
    throw new HttpsError('invalid-argument', 'A recording needs its file, the words it says, and how long it runs.');
  }
  const { storagePath, line, seconds } = parsed.data;
  if (!inLibrary(VOICE_FOLDER, storagePath)) {
    throw new HttpsError('permission-denied', 'That recording was not uploaded to your own voice library.');
  }
  const file = storage.bucket().file(storagePath);
  const [meta] = await file.getMetadata().catch(() => {
    throw new HttpsError('not-found', 'The recording did not arrive. Record it again.');
  });
  if (!String(meta.contentType ?? '').startsWith('audio/')) {
    throw new HttpsError('invalid-argument', 'That file is not a recording.');
  }
  if ((await voiceLinesRef().count().get()).data().count >= MAX_FILES) {
    throw new HttpsError('resource-exhausted', `There are already ${MAX_FILES} recorded lines. Remove one first.`);
  }

  const doc: VoiceLine = {
    atMs: Date.now(),
    path: storagePath,
    line,
    seconds: Math.round(seconds * 10) / 10,
    name: parsed.data.name?.trim() || storagePath.split('/').pop() || 'recording',
  };
  const ref = await voiceLinesRef().add(doc);
  return { ok: true, id: ref.id, voice: { id: ref.id, ...doc } };
});

/** Forget one recording: its words and the file both. */
export const socialRemoveVoiceLine = deskCall('content', async (req) => {
  const parsed = z.object({ id: z.string().regex(/^[\w-]{1,80}$/) }).safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Which recording?');
  const ref = voiceLinesRef().doc(parsed.data.id);
  const snap = await ref.get();
  const kept = snap.data() as VoiceLine | undefined;
  // The document goes first: a file left behind is wasted storage, a document
  // left behind is a script asking for a recording that is not there.
  await ref.delete();
  if (kept?.path && inLibrary(VOICE_FOLDER, kept.path)) {
    await storage.bucket().file(kept.path).delete().catch(() => undefined);
  }
  return { ok: true };
});

/**
 * Remove one picture or clip. The phone has no Storage library of its own, and
 * a delete is the one thing it cannot do over a signed read.
 */
export const socialRemoveOwnFile = deskCall('content', async (req) => {
  const parsed = z
    .object({ kind: z.enum(['photo', 'clip']), name: z.string().trim().min(1).max(200) })
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Which file?');
  const folder = parsed.data.kind === 'photo' ? PHOTOS_FOLDER : CLIPS_FOLDER;
  const storagePath = `${wsPath(folder)}${parsed.data.name}`;
  if (!inLibrary(folder, storagePath) || parsed.data.name.includes('/')) {
    throw new HttpsError('permission-denied', 'That file is not in your library.');
  }
  await storage.bucket().file(storagePath).delete().catch(() => {
    throw new HttpsError('not-found', 'That file is already gone.');
  });
  return { ok: true };
});
