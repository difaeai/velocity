/**
 * Your voice, learned and spoken by your own phone.
 *
 * Vexa's work desk can read a line aloud already, in a voice that belongs to
 * nobody. Making it *your* voice needs a model, and every route to one was
 * closed: the paid APIs cost money, and the open studios ship weights their own
 * licence files forbid a paid product from using. OpenVoice v2 is the way
 * through — MIT, and small enough that the phone can do the whole thing.
 *
 * Nothing here is sent anywhere to be processed. The two models land on the
 * device once (125 MB, then never again) and every voice after that is made on
 * the phone, offline:
 *
 *  1. **Learn.** One recording you already gave My media is turned into 256
 *     numbers — your tone colour. That is the profile, and it is all that is
 *     kept: it is not a recording and nothing can be played back from it.
 *  2. **Speak.** For each piece waiting, the desk's own read is downloaded,
 *     repainted in that tone colour, and sent back. The desk then cuts the reel
 *     again with your voice under it.
 *
 * What it does and does not change: the words, the pace and the accent stay the
 * desk's. The *timbre* becomes yours — the thing that makes a voice recognisable
 * as a person. It is a voice that sounds like you reading the line, not a
 * recording of you saying it.
 *
 * The arithmetic this leans on — WAV in and out, the resampling, the
 * spectrogram the models read — is in `audio.ts`, where it is checked without a
 * phone (`scripts/check-audio.mjs`).
 */
import { Directory, File, Paths } from 'expo-file-system';
import type { InferenceSession } from 'onnxruntime-react-native';
import { NativeModules } from 'react-native';

import { decodeWav, encodeWav, resample, spectrogram } from './audio';

type Onnx = typeof import('onnxruntime-react-native');
let runtime: Onnx | null | undefined;

/**
 * The runtime, or null on a build that does not carry it.
 *
 * shortcut: iPhone builds ship without it, so this screen refuses there.
 * ONNX Runtime's own CocoaPods download (download.onnxruntime.ai) serves a
 * certificate covering only *.azureedge.net, so `pod install` cannot fetch the
 * pod and the whole app fails to build with it in. It is left out of iOS
 * autolinking by `expo.autolinking.ios.exclude` in package.json — Android still
 * links it, so the voice clone works there. Drop that entry and this guard
 * together the day Microsoft fixes the certificate.
 */
function onnx(): Onnx | null {
  if (runtime === undefined) {
    // Ask first: a module that throws while it loads is reported by Metro as a
    // fatal error, which closes a release build before any `catch` here runs.
    runtime = NativeModules.Onnxruntime ? (require('onnxruntime-react-native') as Onnx) : null;
  }
  return runtime;
}

/** Whether this phone's copy of Vexa can speak in your voice at all. */
export const canSpeakAsMe = (): boolean => onnx() !== null;

/** The models and the numbers they were trained with, as the desk reports them. */
export interface VoiceModels {
  sampleRate: number;
  fft: number;
  hop: number;
  extract: { url: string; bytes: number };
  convert: { url: string; bytes: number };
}

/** What is kept on the phone after it has heard you: your tone colour, and nothing playable. */
export interface VoiceProfile {
  tone: number[];
  /** The recording it was learned from, so the screen can say which one. */
  line: string;
  seconds: number;
  atMs: number;
}

/**
 * How long a read this will attempt in one pass.
 *
 * shortcut: the converter runs over the whole read at once, so a very long one
 * is the phone's memory ceiling rather than a wait. Reels run 12–45 seconds
 * (`planReel` clamps them), so one pass covers every piece the desk makes. Cut
 * the read into overlapping windows and cross-fade them if this ever has to
 * speak something long.
 */
const MAX_READ_SECONDS = 60;

/** OpenVoice's own default: how much of the source's own variation is kept. */
const TAU = 0.3;

const home = () => new Directory(Paths.document, 'vexa-voice');

/** The file a model lives in. Its size is in the name, so a replaced model re-downloads. */
const modelFile = (which: 'extract' | 'convert', m: VoiceModels) =>
  new File(home(), `${which}-${m[which].bytes}.onnx`);

const profileFile = () => new File(home(), 'profile.json');

function ensureHome() {
  const dir = home();
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/** Both models are on the phone, whole. A half-written file is not a model. */
export function modelsReady(m: VoiceModels): boolean {
  const both: ('extract' | 'convert')[] = ['extract', 'convert'];
  return both.every((w) => {
    const f = modelFile(w, m);
    return f.exists && f.size === m[w].bytes;
  });
}

/** What the download will cost, in bytes still to come. */
export const modelsToFetch = (m: VoiceModels): number =>
  (['extract', 'convert'] as const).reduce((n, w) => {
    const f = modelFile(w, m);
    return f.exists && f.size === m[w].bytes ? n : n + m[w].bytes;
  }, 0);

/**
 * Fetch whatever is missing. Resumable it is not — a broken download is thrown
 * away and started again, because a model half on the phone loads as a crash.
 */
export async function downloadModels(m: VoiceModels, onProgress?: (fraction: number) => void): Promise<void> {
  ensureHome();
  const want = (['extract', 'convert'] as const).filter((w) => {
    const f = modelFile(w, m);
    if (f.exists && f.size === m[w].bytes) return false;
    if (f.exists) f.delete();
    return true;
  });
  const total = want.reduce((n, w) => n + m[w].bytes, 0);
  let done = 0;
  for (const which of want) {
    const target = modelFile(which, m);
    await File.downloadFileAsync(m[which].url, target, {
      idempotent: true,
      onProgress: ({ bytesWritten }) => onProgress?.(total ? Math.min(1, (done + bytesWritten) / total) : 1),
    });
    if (!target.exists || target.size !== m[which].bytes) {
      if (target.exists) target.delete();
      throw new Error('The voice download did not finish. Try again on a better connection.');
    }
    done += m[which].bytes;
    onProgress?.(total ? done / total : 1);
  }
}

/** Loading a session takes seconds, so each one is loaded once per app run. */
let loaded: { key: string; rt: Onnx; extract: InferenceSession; convert: InferenceSession } | null = null;

async function sessions(m: VoiceModels) {
  const rt = onnx();
  if (!rt) throw new Error('This phone cannot speak in your voice yet.');
  const key = `${m.extract.bytes}:${m.convert.bytes}`;
  if (loaded?.key === key) return loaded;
  if (!modelsReady(m)) throw new Error('Vexa has not downloaded your voice models yet.');
  loaded = {
    key,
    rt,
    extract: await rt.InferenceSession.create(modelFile('extract', m).uri),
    convert: await rt.InferenceSession.create(modelFile('convert', m).uri),
  };
  return loaded;
}

/** Let the interface paint between two long stretches of arithmetic. */
const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

async function fetchWav(url: string, m: VoiceModels) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('That recording could not be downloaded.');
  const { samples, rate } = decodeWav(new Uint8Array(await res.arrayBuffer()));
  return resample(samples, rate, m.sampleRate);
}

/** One voice as 256 numbers. Both the target voice and the read's own go through here. */
async function toneOf(samples: Float32Array, m: VoiceModels): Promise<Float32Array> {
  const { rt, extract } = await sessions(m);
  const spec = spectrogram(samples, m.fft, m.hop);
  const out = await extract.run({
    [extract.inputNames[0]]: new rt.Tensor('float32', spec.data, [1, spec.bins, spec.frames]),
  });
  const value = out[extract.outputNames[0]];
  return Float32Array.from(value.data as Float32Array);
}

/**
 * Listen to one of your recordings and keep what makes your voice yours.
 *
 * The recording is converted to a plain WAV by the desk first (`vexaVoiceReference`),
 * because a phone has no audio decoder JavaScript can reach.
 */
export async function learnVoice(
  params: { url: string; line: string; seconds: number },
  m: VoiceModels,
): Promise<VoiceProfile> {
  const samples = await fetchWav(params.url, m);
  if (samples.length < m.sampleRate * 2) {
    throw new Error('That recording is too short to learn from. Record about ten seconds.');
  }
  await breathe();
  const tone = await toneOf(samples, m);
  const profile: VoiceProfile = {
    tone: Array.from(tone),
    line: params.line,
    seconds: params.seconds,
    atMs: Date.now(),
  };
  ensureHome();
  profileFile().write(JSON.stringify(profile));
  return profile;
}

export function loadVoice(): VoiceProfile | null {
  const f = profileFile();
  if (!f.exists) return null;
  try {
    const p = JSON.parse(f.textSync()) as VoiceProfile;
    return Array.isArray(p.tone) && p.tone.length ? p : null;
  } catch {
    return null;
  }
}

export function forgetVoice(): void {
  const f = profileFile();
  if (f.exists) f.delete();
}

/** Throw the models away too — 125 MB back, and the next use downloads them again. */
export function forgetModels(m: VoiceModels): void {
  for (const which of ['extract', 'convert'] as const) {
    const f = modelFile(which, m);
    if (f.exists) f.delete();
  }
  loaded = null;
}

/**
 * The desk's read, spoken in your voice, as a WAV on the phone ready to upload.
 *
 * Both tone colours go in: the read's own, so the converter knows what it is
 * taking off, and yours, so it knows what to put on. Giving it the same one
 * twice is how it does nothing at all.
 */
export async function speakAsMe(
  readUrl: string,
  profile: VoiceProfile,
  m: VoiceModels,
): Promise<{ uri: string; seconds: number }> {
  const samples = await fetchWav(readUrl, m);
  if (samples.length > m.sampleRate * MAX_READ_SECONDS) {
    throw new Error('That read is too long for this phone to speak in one go.');
  }
  await breathe();

  const source = await toneOf(samples, m);
  await breathe();

  const { rt, convert } = await sessions(m);
  const spec = spectrogram(samples, m.fft, m.hop);
  const out = await convert.run({
    audio: new rt.Tensor('float32', spec.data, [1, spec.bins, spec.frames]),
    audio_length: new rt.Tensor('int64', BigInt64Array.from([BigInt(spec.frames)]), [1]),
    src_tone: new rt.Tensor('float32', source, [1, 256, 1]),
    dest_tone: new rt.Tensor('float32', Float32Array.from(profile.tone), [1, 256, 1]),
    tau: new rt.Tensor('float32', Float32Array.from([TAU]), [1]),
  });
  const spoken = Float32Array.from(out[convert.outputNames[0]].data as Float32Array);
  if (!spoken.length) throw new Error('Your voice came back empty. Try again.');

  // The cache, not documents: it is uploaded straight away and the desk keeps
  // the copy that matters.
  const file = new File(Paths.cache, `vexa-voice-${Date.now()}.wav`);
  if (file.exists) file.delete();
  file.create();
  file.write(encodeWav(spoken, m.sampleRate));
  return { uri: file.uri, seconds: spoken.length / m.sampleRate };
}
