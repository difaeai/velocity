/**
 * Gemini's free tier — the only engine here that is free *and* can search.
 *
 * It sits between Claude and the OpenAI-compatible free model in `engine.ts`,
 * and it exists for the one hole the desk had: with no paid key there was no
 * market read at all. The free model cannot search and says so; the local
 * writer cannot either. Google's free tier could: grounding with Google Search
 * was free up to 500 requests a day on `gemini-2.5-flash-lite`, and the desk
 * needs one read a morning.
 *
 * **That is no longer true, and no code here can make it true again.** Google
 * retired 2.5 Flash-Lite, and the model that replaced it answers this key's
 * grounded calls with "You exceeded your current quota, please check your plan
 * and billing details" - a refusal of the plan, not of the rate. So a grounded
 * read needs a PAID key, or another search provider; until there is one the
 * market read fails and the desk writes without it, which it is built to do.
 * What this file can do, and now does, is fail fast and say which model was
 * refused and why, rather than sleeping on it and blaming a retired id.
 *
 * The secret is `GEMINI_KEY_RESEARCH`. The name says research because that is
 * the hole it was added to fill, but this is a whole engine rather than one
 * stage: when it is the one that answers, it also plans, writes, briefs,
 * optimises and replies. A key typed on Manage social → AI keys & usage beats
 * it (`ai/config.ts`), and every answered call is priced onto the meter
 * (`ai/usage.ts`): the key runs on prepaid credit, so none of this is free.
 *
 * Six things are worth knowing before changing anything:
 *
 * 1. **This is the Interactions API, not `generateContent`.** One POST to
 *    `/v1beta/interactions` carrying `model`, `system_instruction` and
 *    `input`, with the key in an `x-goog-api-key` header. What comes back is a
 *    list of *steps* — the searches it ran, then its answer — rather than a
 *    list of candidates, which is why the reply is walked rather than indexed.
 * 2. **`store: false` on every call.** Stateless: Google keeps no copy of the
 *    thread, which is one fewer place a prompt lives. The rest of it is worth
 *    being plain about — on the *free* tier Google may use what is sent to
 *    improve their products. What is sent is brand material, a competitor list
 *    and public figures. No rider or driver data goes near this file, and
 *    nothing here reads the database.
 * 3. **A grounded call has its own models.** Text is free on every current
 *    Flash, but which of them may *search* depends on the key: see
 *    `GROUNDED_GEMINI_MODELS`, which beats the console's model box on a
 *    grounded request, whatever somebody typed in it. The box still chooses
 *    the writer.
 * 4. **JSON mode is not asked for.** The Interactions API documents it only
 *    with a `schema`, and the bare `{ type: 'text', mime_type: 'application/json' }`
 *    this file used to send cost every fresh instance one refused call (a 400)
 *    before it fell back — the 400s on the usage page. `extractJson` was always
 *    the real net, and every prompt here already asks for one JSON object.
 * 5. **Free tiers are rate-limited, so retries are not optional.** One piece
 *    is nine or ten calls in a row. A per-minute refusal is waited out; a
 *    per-day one is reported rather than slept through, because waiting out a
 *    day inside a run that has a clock is just a slower failure.
 * 6. **The sources are the model's own citations.** A grounded answer carries
 *    `url_citation` annotations — the pages it actually read — which is
 *    exactly what `research.ts` stores next to the script. Nothing is scraped
 *    and nobody's app is read.
 */
import { logger } from 'firebase-functions';

import { geminiKey, noteKeyError, textSlot, type KeySlot } from '../ai/config';
import { costUsd, readUsage, recordAi } from '../ai/usage';
import { DEFAULT_GEMINI_MODEL, GROUNDED_GEMINI_MODELS, LIVE_BACKOFF_MS } from './types';
// Type-only, and deliberately so: engine.ts imports this file at runtime, and
// a value import back would be a cycle. Types are erased.
import type { GroundedSource, TextRequest, TextResult } from './engine';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';

/** One ceiling for every call, matching the other two engines. */
const MAX_TOKENS = 16_000;

/** Long enough for a grounded read; short enough to never hang a run. */
const REQUEST_TIMEOUT_MS = 180_000;

/** How long to wait before trying again. The first wait rolls a minute over. */
const BACKOFF_MS = [8_000, 20_000, 40_000];

export class GeminiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeminiError';
  }
}

/** True when this workspace has a Gemini key: typed in the console, or the deploy secret. */
export function geminiReady(): boolean {
  return geminiKey() !== '';
}

let saidSo = false;

/**
 * Which model this call goes to.
 *
 * `textModel` is one console box shared by every engine, so the value sitting
 * in it is often another vendor's — the normal state of a desk that changed
 * engines, not an error worth stopping for. A grounded call ignores the box
 * entirely: see point 3 in the header.
 */
export function resolveGeminiModel(configured: string | undefined): string {
  const model = (configured ?? '').trim();
  if (model.startsWith('gemini-')) return model;
  // Once per instance, not once per call: ten identical lines in one run teach
  // everybody to ignore the eleventh.
  if (model && !saidSo) {
    saidSo = true;
    logger.info('social: the configured text model belongs to another engine, using the Gemini default', {
      configured: model,
      using: DEFAULT_GEMINI_MODEL,
    });
  }
  return DEFAULT_GEMINI_MODEL;
}

/** A refusal that waiting will not fix: the day's allowance is gone. */
export function isDailyQuota(message: string): boolean {
  return /per ?day|daily|RPD|TPD/i.test(message);
}

/**
 * A 429 that waiting cannot cure. Two kinds: a day's allowance is spent, or the
 * plan does not cover this call at all -- "check your plan and billing details",
 * which is what a free key is told when it asks for a grounded search. The
 * second used not to matter, because a second model stood behind the first and
 * a 429 was thrown at once when it did; with a single model the same refusal
 * would instead be slept on for 68 seconds inside a run that has its own clock,
 * and then fail anyway. Measured on the desk's own key, 27 December 2026.
 */
export function waitingCannotHelp(message: string): boolean {
  return isDailyQuota(message) || /plan and billing|billing details/i.test(message);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Annotation {
  type?: string;
  url?: unknown;
  title?: unknown;
}

interface Block {
  type?: string;
  text?: unknown;
  /** Base64 audio, on a block of type `audio`. */
  data?: unknown;
  annotations?: Annotation[];
}

interface Step {
  type?: string;
  content?: Block[];
  arguments?: { queries?: unknown };
}

interface Interaction {
  status?: string;
  steps?: Step[];
  /** Only read as a fallback; the documented place is a step. */
  model_output?: { content?: Block[] };
  errors?: { message?: string }[];
  error?: { message?: string; status?: string };
  /** Tokens in, out and thought, and how many searches — what the meter prices. */
  usage?: unknown;
}

/** A refusal a person has to fix on the key itself: no credit, billing off, revoked. */
const KEY_TROUBLE = /credit|billing|prepay|API key|PERMISSION_DENIED|quota/i;

/** One call, with the free tier's rate limit survived rather than hit. `next`: another model stands behind this one. */
async function post(body: Record<string, unknown>, slot: KeySlot = textSlot(), pauses = BACKOFF_MS, next = false): Promise<Interaction> {
  const key = geminiKey(slot);
  const sent = body;

  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(sent),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (e) {
      // A dropped connection is worth one more go; a timeout is not, because
      // the next attempt would start another three-minute wait inside a run
      // that has a clock of its own.
      if (attempt < pauses.length && (e as Error).name !== 'TimeoutError') {
        await sleep(pauses[attempt]);
        continue;
      }
      throw new GeminiError((e as Error).message);
    }

    const text = await res.text();
    let parsed: Interaction | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Interaction) : null;
    } catch {
      /* a non-JSON body is handled as an error below */
    }

    if (res.ok) {
      if (!parsed) throw new GeminiError('Gemini replied with something that was not JSON.');
      return parsed;
    }

    const message = parsed?.error?.message ?? text.slice(0, 300) ?? res.statusText;

    // Not for this key: waiting changes nothing, and with a model that does answer it the key is in no trouble.
    if (next && (res.status === 404 || res.status === 429)) throw new GeminiError(`${res.status}: ${message}`);

    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < pauses.length && !waitingCannotHelp(message)) {
      logger.info('social: Gemini is rate limiting, waiting', { attempt, status: res.status });
      await sleep(pauses[attempt]);
      continue;
    }

    if ([401, 402, 403].includes(res.status) || (res.status === 429 && isDailyQuota(message)) || KEY_TROUBLE.test(message)) {
      noteKeyError(slot, `${res.status}: ${message}`);
    }
    throw new GeminiError(`${res.status}: ${message}`);
  }
}

/** Put one answered call on the meter. */
function meter(model: string, data: Interaction, what?: string): void {
  const u = readUsage(data.usage);
  void recordAi({ model, usd: costUsd(model, u), inTok: u.inTok, outTok: u.outTok, grounded: u.grounded, what });
}

function collect(blocks: Block[] | undefined, chunks: string[], sources: GroundedSource[]): void {
  for (const block of blocks ?? []) {
    if (typeof block.text === 'string') chunks.push(block.text);
    for (const note of block.annotations ?? []) {
      if (note.type !== 'url_citation') continue;
      const url = typeof note.url === 'string' ? note.url : '';
      if (!url || sources.some((s) => s.url === url)) continue;
      sources.push({ title: typeof note.title === 'string' && note.title ? note.title : url, url });
    }
  }
}

/** Walk the steps: the answer, the pages it cited, the searches it ran. */
function readReply(data: Interaction): TextResult {
  const chunks: string[] = [];
  const sources: GroundedSource[] = [];
  const searches: string[] = [];

  for (const step of data.steps ?? []) {
    if (step.type === 'google_search_call') {
      const queries = step.arguments?.queries;
      if (Array.isArray(queries)) {
        for (const query of queries) {
          if (typeof query === 'string' && query.trim()) searches.push(query.trim());
        }
      }
      continue;
    }
    // Only the model's own output. A search result step carries its own
    // `result` list and a thought summary is not the answer, so neither is
    // allowed to leak into the text the desk is about to publish.
    if (step.type !== 'model_output') continue;
    collect(step.content, chunks, sources);
  }

  // Read only when no step carried the answer: one shape is documented and
  // the other is what a flattened reply has looked like. Neither is worth a
  // dead run over.
  if (!chunks.length) collect(data.model_output?.content, chunks, sources);

  return { text: chunks.join('').trim(), sources, searches };
}

/**
 * Ask Gemini, and come back in the shape the other engines return so that no
 * stage upstream can tell which one answered.
 */
export async function geminiText(req: TextRequest): Promise<TextResult> {
  if (!geminiReady()) {
    throw new GeminiError('GEMINI_KEY_RESEARCH is not configured.');
  }

  const ask = (id: string, next = false) => post({
    model: id,
    system_instruction: req.system,
    // A video goes first and the words after it, which is the order Google's
    // own examples use for one video and a question about it.
    input: req.video
      ? [
          'uri' in req.video
            ? { type: 'video', uri: req.video.uri }
            : { type: 'video', data: req.video.data, mime_type: req.video.mimeType },
          { type: 'text', text: req.prompt },
        ]
      : req.prompt,
    // See point 2: nothing is kept on Google's side for anyone to read back.
    store: false,
    generation_config: { max_output_tokens: MAX_TOKENS },
    ...(req.grounded ? { tools: [{ type: 'google_search' }] } : {}),
  }, undefined, req.live ? LIVE_BACKOFF_MS : BACKOFF_MS, next);

  const models = req.grounded ? GROUNDED_GEMINI_MODELS : [resolveGeminiModel(req.model)];
  let model = models[0];
  let data: Interaction;
  try {
    data = await ask(model, models.length > 1);
  } catch (e) {
    if (models.length < 2 || !/^(404|429|5\d\d)\b/.test((e as Error).message)) throw e;
    // Name the model that was refused, and why, before the fallback buries it.
    // Without this the log carries only the LAST model's error: a retired
    // fallback reported its own 404 for a month while the real refusal from the
    // model above it went unrecorded, which is why nobody could see the cause.
    logger.info('social: the first grounded model was refused, trying the next', {
      refused: model,
      next: models[1],
      error: (e as Error).message,
    });
    model = models[1];
    data = await ask(model);
  }

  meter(model, data, req.what);

  if (data.status === 'failed' || data.status === 'cancelled') {
    const said = data.errors?.find((e) => e.message)?.message;
    throw new GeminiError(said ? said.slice(0, 300) : `Gemini stopped with status ${data.status}.`);
  }

  const result = readReply(data);
  if (!result.text) {
    throw new GeminiError(
      data.status === 'incomplete'
        ? 'The reply ran past its length before anything usable came out.'
        : 'Gemini returned nothing usable.',
    );
  }

  return result;
}

/** The only TTS that follows a style note in plain words. */
export const SPEECH_MODEL = 'gemini-3.8-flash-tts';
/** Tried when the first refuses: a reel with no voice was the commonest complaint about the reels. */
export const SPEECH_FALLBACK_MODEL = 'gemini-3.8-flash-lite-tts';

/** The last block of `type` in the model's own output — never a search result or a thought. */
function lastBlock(data: Interaction, type: string): Block | undefined {
  return (data.steps ?? [])
    .filter((s) => s.type === 'model_output')
    .flatMap((s) => s.content ?? [])
    .concat(data.model_output?.content ?? [])
    .filter((b) => b.type === type && typeof b.data === 'string')
    .pop();
}

/**
 * Read a line aloud: a WAV (24 kHz, mono, 16-bit) the reel mixes under its
 * words. Same endpoint and the same rate-limit handling as the text calls; the
 * audio is the last `audio` block of the model's output. When the full model
 * refuses or comes back empty, the lite one reads it instead.
 */
export async function geminiSpeech(text: string, style: string, voice = 'Puck'): Promise<Buffer> {
  if (!geminiReady()) throw new GeminiError('GEMINI_KEY_RESEARCH is not configured.');
  let last: unknown = null;
  for (const model of [SPEECH_MODEL, SPEECH_FALLBACK_MODEL]) {
    try {
      const data = await post({
        model,
        input: [
          {
            type: 'user_input',
            content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style }] }],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice }] },
        store: false,
      });
      meter(model, data, 'Voice-over');
      const audio = lastBlock(data, 'audio');
      if (audio) return Buffer.from(audio.data as string, 'base64');
      last = new GeminiError('Gemini returned no audio.');
    } catch (e) {
      last = e;
      logger.warn('social: a voice model refused, trying the next', { model, error: (e as Error).message });
    }
  }
  throw last instanceof Error ? last : new GeminiError('Gemini returned no audio.');
}

/** Pictures for the posts, stories, slides and reel covers. 1K is plenty under a 1080-wide frame. */
export const IMAGE_MODEL = 'gemini-nano-banana-2.1';
/** Google's price for one 1K picture on that model (ai.google.dev/gemini-api/docs/pricing, Oct 2026). */
export const IMAGE_USD = 0.0336;

/**
 * Draw one picture: JPEG bytes in the aspect asked for. Priced per picture on
 * the meter, because that is how Google bills it. The words are never drawn by
 * the model — `still.ts` sets them — so the prompt must already say "no text".
 */
export async function geminiImage(prompt: string, aspect: '4:5' | '9:16' | '16:9' | '1:1'): Promise<Buffer> {
  if (!geminiReady()) throw new GeminiError('GEMINI_KEY_RESEARCH is not configured.');
  const data = await post({
    model: IMAGE_MODEL,
    input: [{ type: 'text', text: prompt }],
    response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: aspect, image_size: '1K' },
    store: false,
  });
  const image = lastBlock(data, 'image') ?? (data as { output_image?: Block }).output_image;
  if (!image || typeof image.data !== 'string') {
    throw new GeminiError(data.status === 'failed' ? 'The picture was refused.' : 'Gemini returned no picture.');
  }
  void recordAi({ model: IMAGE_MODEL, usd: IMAGE_USD, what: 'A picture' });
  return Buffer.from(image.data, 'base64');
}
