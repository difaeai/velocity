/**
 * Captions — how the words are set on a video the desk makes.
 *
 * Until this there was one look: big display lines, left-set, lime on
 * near-black, fading up a line at a time. Over an empty background that is
 * still the right answer. Over real footage it reads as a slide with a video
 * behind it, which is the difference between a reel that looks made and one
 * that looks published, and it is the thing the owner noticed.
 *
 * WHAT THIS HAS THAT A CAPTIONING TOOL DOES NOT
 * ---------------------------------------------
 * Every product in this space — Samsaam, Submagic, Captions and the rest —
 * starts by transcribing the video, because it is handed a finished file and
 * has to work out what was said. Its timing is only ever as good as that
 * transcription, it pays a speech model on every video, and on Urdu or Roman
 * Urdu it mishears.
 *
 * This desk wrote the words. `beatSheet` already knows how long each line takes
 * to *say* — that is what decides how long it is on screen — and the voice-over
 * is read from the same text. So word-level timing here is arithmetic over a
 * script we authored (`wordTimings`): no transcription, no speech model, no
 * per-video cost, and nothing to mishear. That is a real advantage, and it is
 * the reason this belongs in the desk rather than in a subscription.
 *
 * FOUR LOOKS, AND WHY ONLY FOUR
 * -----------------------------
 * Each one has to be a genuinely different answer to "where do the eyes go". A
 * list of twenty named presets nobody can tell apart is a menu, not a design
 * system, and the owner would be the one asked to choose between them.
 *
 * Everything here is pure, so the timing, the layout and the safe zone are
 * tested in CI, which has no ffmpeg in it. Only `reel.ts` spawns anything.
 */
import type { ContentFormat } from './types';

const round = (n: number): number => Math.round(n * 1000) / 1000;

export type CaptionStyleId = 'kinetic' | 'spotlight' | 'subtitle' | 'boxed';

export const CAPTION_STYLE_IDS: CaptionStyleId[] = ['kinetic', 'spotlight', 'subtitle', 'boxed'];

export interface CaptionStyle {
  id: CaptionStyleId;
  /** What it is for, in the console's words. */
  label: string;
  /** Words land one at a time rather than a line at a time. */
  perWord: boolean;
  /** The word being said takes the accent colour; the rest stay white. Needs `perWord`. */
  highlight: boolean;
  align: 'left' | 'centre';
  /** Where the block sits between the header and the caption row. */
  place: 'middle' | 'lower';
  uppercase: boolean;
  /** A filled box behind each line, in the accent. */
  box: boolean;
  /** Outline thickness in pixels; 0 for none. What keeps white text readable on daylight footage. */
  outline: number;
  /**
   * Multiplier on the size `fit` chose: centred and boxed looks need to be
   * smaller to stay in frame.
   *
   * shortcut: the line breaks were chosen at the full size, so a scaled-down
   * block wraps earlier than it has to — four short lines where three would
   * have fitted. Upgrade by re-running `fit` at the scaled size, which means
   * the planner has to know the style, which means the style has to be decided
   * before the footage is found. Worth it only if the wrapping ever looks wrong.
   */
  scale: number;
  /** Draw the accent rule above the hook and the call to action. */
  rule: boolean;
}

export const CAPTION_STYLES: Record<CaptionStyleId, CaptionStyle> = {
  /**
   * The typography reel. What the desk has always made, kept unchanged because
   * on the brand's near-black the type *is* the video: shrink it to a subtitle
   * and you are left with an empty frame that has a caption in it.
   */
  kinetic: {
    id: 'kinetic',
    label: 'Kinetic — big type, a line at a time',
    perWord: false,
    highlight: false,
    align: 'left',
    place: 'middle',
    uppercase: false,
    box: false,
    outline: 0,
    scale: 1,
    rule: true,
  },
  /**
   * The look every short-form creator uses, and it works for a reason: a muted
   * viewer is given a reason to read to the end of the sentence. Over footage
   * this is the default.
   */
  spotlight: {
    id: 'spotlight',
    label: 'Spotlight — word by word, the spoken word lit',
    perWord: true,
    highlight: true,
    align: 'centre',
    place: 'middle',
    uppercase: false,
    box: false,
    // Over footage the outline does the work a background would: without it a
    // white word over a bright sky is simply gone.
    outline: 7,
    scale: 0.8,
    rule: false,
  },
  /** The honest burned-in subtitle: it never fights the picture, which is what you want when the picture is the point. */
  subtitle: {
    id: 'subtitle',
    label: 'Subtitle — clean, lower third, stays out of the way',
    perWord: false,
    highlight: false,
    align: 'centre',
    place: 'lower',
    uppercase: false,
    box: false,
    outline: 6,
    scale: 0.6,
    rule: false,
  },
  /** For a busy or bright clip, where outlined white text goes soft and a solid band does not. */
  boxed: {
    id: 'boxed',
    label: 'Boxed — uppercase in a solid band, reads at a glance',
    perWord: false,
    highlight: false,
    align: 'centre',
    place: 'lower',
    uppercase: true,
    box: true,
    outline: 0,
    scale: 0.62,
    rule: false,
  },
};

/**
 * Which look this video gets. Pure.
 *
 * The owner may pin one and a pinned style always wins — it is their brand.
 * With nothing pinned the desk chooses, from what the video actually is:
 *
 *  - **Footage behind the words → `spotlight`.** Real video is exactly the case
 *    where big left-set display type reads as a slide, and where word-by-word
 *    earns its keep: there is a moving picture competing for the same eyes.
 *  - **Landscape → `subtitle`.** A 16:9 video is watched with the sound on more
 *    often than a reel is, usually on something bigger, so the words belong
 *    under the picture rather than across it.
 *  - **Nothing behind the words → `kinetic`.** The type is the video.
 */
export function pickCaptionStyle(params: {
  format: ContentFormat;
  hasFootage: boolean;
  pinned?: CaptionStyleId | null;
}): CaptionStyle {
  if (params.pinned && CAPTION_STYLES[params.pinned]) return CAPTION_STYLES[params.pinned];
  if (params.format === 'video') return CAPTION_STYLES.subtitle;
  return CAPTION_STYLES[params.hasFootage ? 'spotlight' : 'kinetic'];
}

/** One word, and the slice of the beat it owns. */
export interface TimedWord {
  text: string;
  /** Which of the beat's lines it belongs to. */
  line: number;
  /** Its place in that line, from 0. */
  at: number;
  start: number;
  end: number;
}

/** The shortest a word may hold the screen, so a line of short words is not a stutter. */
const MIN_WORD = 0.16;

/**
 * Share a beat's seconds out over its words, in the order they are spoken. Pure.
 *
 * Weighted by length, because "extraordinary" takes longer to say than "a", and
 * an even split makes short words flash while long ones lag behind the voice.
 * Every word gets at least `MIN_WORD`; on a long line in a short beat there is
 * nothing left to weight with and the words simply run even, which is the right
 * failure.
 *
 * The last word ends exactly when the beat does. Floating point across a dozen
 * divisions otherwise leaves it a frame short, and the last word of a call to
 * action is the one word that had to be there.
 */
export function wordTimings(lines: string[], start: number, end: number): TimedWord[] {
  const words = lines.flatMap((line, i) =>
    line
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((text, at) => ({ text, line: i, at })),
  );
  if (!words.length) return [];

  const span = Math.max(0.2, end - start);
  // Length plus one, so a one-letter word is not a twentieth of a four-letter one.
  const weights = words.map((w) => w.text.length + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  const shareable = Math.max(0, span - MIN_WORD * words.length);

  let at = start;
  return words.map((w, i) => {
    const from = at;
    at += MIN_WORD + (weights[i] / total) * shareable;
    return {
      text: w.text,
      line: w.line,
      at: w.at,
      start: round(from),
      end: i === words.length - 1 ? round(end) : round(at),
    };
  });
}

/**
 * Where each word of one row sits, as an offset in pixels from the middle of
 * the frame. Pure.
 *
 * Needed because a row of words drawn as separate `drawtext` calls would all
 * centre themselves on top of each other. ffmpeg centres a single piece of text
 * exactly, with `(w-text_w)/2` over the width it really rendered; what it cannot
 * do is lay several out in a row. So each word keeps its own exact centring and
 * is *moved* by an offset computed here — the distance from the row's middle to
 * that word's middle, from the same character-width estimate `fit` sizes with.
 * An estimate is fine for the offset and exact where it matters, which is the
 * word sitting on its own centre.
 */
export function wordRow(words: string[], size: number, charWidth: number, gap = 0.34): number[] {
  const widths = words.map((w) => w.length * size * charWidth);
  const space = size * gap;
  const rowWidth = widths.reduce((a, b) => a + b, 0) + space * Math.max(0, words.length - 1);
  let x = -rowWidth / 2;
  return widths.map((wide) => {
    const centre = x + wide / 2;
    x += wide + space;
    return round(centre);
  });
}

/** The words of a beat as the video shows them, uppercased when the style says so. Pure. */
export const captionText = (text: string, style: CaptionStyle): string =>
  style.uppercase ? text.toUpperCase() : text;
