/**
 * The reel renderer — a finished vertical video, made by the desk, for nothing.
 *
 * Every open tool that claims to make short videos automatically turns out to
 * need something paid behind it: a Pexels key for the stock footage, a
 * text-to-speech model, an image model per frame, or a rendering service. This
 * needs none of them. It is ffmpeg, two OFL fonts and the script the writer
 * already wrote, and the only thing it costs is the CPU seconds of the render.
 *
 * What it makes is a **kinetic typography reel**: the hook, then one line per
 * beat, moving on the brand's near-black and lime, cut to the timings
 * `lint.ts` already computes from the spoken script. That is not a compromise
 * format — text reels are one of the most watched shapes on the platform,
 * because the feed is watched muted and words are the only thing that survives
 * that. When slides have been attached to the piece they are used as the
 * backdrop with a slow push-in, and when they have not, the typography carries
 * it alone. Either way a video exists at the end of the run rather than a brief
 * somebody has to find time for.
 *
 * With footage — our own clip library, then Pixabay stock — the backdrop is
 * real video instead: one clip per beat, cut on the beat, so the reel reads as
 * edited rather than generated. A track from the music library plays under it
 * all, and the script's voice-over over that with the music ducked
 * (`footage.ts` finds all three). None is required — no clips is typography,
 * no track is silence, no speech key is no voice.
 *
 * How the words are *set* — one line at a time, word by word with the spoken
 * word lit, a lower third, a solid band — is `captions.ts`, which also picks
 * the look per video from what the video turned out to be. The timing of each
 * word is arithmetic over the script the writer wrote rather than a
 * transcription of the finished file, which is why it costs nothing and cannot
 * mishear.
 *
 * Three things worth knowing before changing anything:
 *
 * 1. **The planning is pure, the rendering is not.** `planReel` and
 *    `filterGraph` are functions of their arguments with no clock, no files and
 *    no ffmpeg, so the hard part — the timings, the wrapping, the safe zone —
 *    is unit-tested in CI, which has no ffmpeg in it. Only `renderReel` spawns
 *    anything.
 * 2. **Nothing is drawn outside the safe zone.** Instagram's own interface
 *    covers the top 220px, the bottom 450px and a column down the right. Text
 *    placed there is text nobody reads, and it is the commonest way an
 *    otherwise good reel is wasted.
 * 3. **It still stops at the queue.** A rendered reel is attached to the piece
 *    exactly as a hand-made file is, through the same storage path and the same
 *    media array, so it publishes through the same approval it always did. The
 *    desk makes the video; it does not decide to post it.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { logger } from 'firebase-functions';

import {
  captionText,
  pickCaptionStyle,
  wordRow,
  wordTimings,
  type CaptionStyle,
  type CaptionStyleId,
} from './captions';
import { beatSheet } from './lint';
import { stockQuery } from './stockSearch';
import { FORMAT_SPECS, type ContentFormat, type PostScript } from './types';

// ── the canvas ──────────────────────────────────────────────────────────────

/** Near-black and lime, the same two colours as the app. */
export const INK = '0x1a1c1c';
export const LIME = '0xccff00';
export const PAPER = '0xf4f6f3';

const FPS = 30;

/**
 * Instagram's interface sits on top of a reel, so these are the pixels we do
 * not own. Numbers from the Reels safe zone: the header, the caption and audio
 * row at the bottom, and the like/comment/share column down the right.
 */
const SAFE = { top: 240, bottom: 1470, side: 90, rightColumn: 120 } as const;

export interface ReelSize {
  width: number;
  height: number;
}

const SIZES: Record<'reel' | 'video', ReelSize> = {
  reel: { width: 1080, height: 1920 },
  video: { width: 1920, height: 1080 },
};

// ── planning ────────────────────────────────────────────────────────────────

export type BeatKind = 'hook' | 'body' | 'cta';

export interface PlannedBeat {
  kind: BeatKind;
  /** Already wrapped to the width available, longest-line-first is not implied. */
  lines: string[];
  start: number;
  end: number;
  size: number;
  /** What the footage behind this line should show — a stock search. */
  scene: string;
}

export interface ReelPlan {
  size: ReelSize;
  fps: number;
  seconds: number;
  format: ContentFormat;
  /**
   * The caption look the owner pinned, or null to let the desk choose per video
   * from what the video turns out to be. See `captionLook`.
   */
  captionStyle?: CaptionStyleId | null;
  beats: PlannedBeat[];
  /** The slide images to sit behind the words, in order. May be empty. */
  images: string[];
  /** One clip per beat, in beat order. Wins over the images. May be empty. */
  clips: string[];
  /** A voice-over input after the music, played at `tempo`; absent means music only. */
  voice?: { tempo: number } | null;
}

/** The voice's playback speed: as recorded, unless it would run past the reel — then up to 1.35×. */
export function voiceTempo(voiceSeconds: number, reelSeconds: number): number {
  const room = Math.max(1, reelSeconds - 0.8);
  return round(Math.min(1.35, Math.max(1, voiceSeconds / room)));
}

/**
 * How wide one character is, as a fraction of the font size.
 *
 * Outfit Black is a geometric sans and its uppercase advances cluster tightly
 * around this, so a straight multiply wraps correctly without shaping the text
 * — which would mean parsing the font at runtime to save a line break nobody
 * would notice. It is deliberately a little wide: a line that wraps one word
 * early looks considered, and a line that overflows the frame looks broken.
 */
const CHAR_WIDTH = 0.56;

/** Words a stock search cannot use: articles, pronouns, the camera talk an art direction is full of. */
/** Break a line into as few lines as fit, without splitting a word. */
export function wrap(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];

  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length <= maxChars || !line) {
      line = candidate;
      continue;
    }
    lines.push(line);
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Pick a size that fills the frame without overflowing it.
 *
 * Shrink until the longest word fits on one line and the whole block fits in
 * the band — big text is the entire point of the format, so this starts
 * generous and comes down rather than starting safe and going up.
 */
export function fit(text: string, opts: { start: number; min: number; width: number; maxLines: number }): {
  size: number;
  lines: string[];
} {
  for (let size = opts.start; size >= opts.min; size -= 6) {
    const maxChars = Math.floor(opts.width / (size * CHAR_WIDTH));
    const longestWord = Math.max(...text.split(/\s+/).map((w) => w.length), 0);
    if (longestWord > maxChars) continue;
    const lines = wrap(text, maxChars);
    if (lines.length <= opts.maxLines) return { size, lines };
  }
  // Nothing fits even at the floor: wrap at the floor and let the block be
  // tall. A small, complete line beats a big, clipped one.
  const maxChars = Math.max(8, Math.floor(opts.width / (opts.min * CHAR_WIDTH)));
  return { size: opts.min, lines: wrap(text, maxChars) };
}

/**
 * Turn the writer's script into timed, wrapped, sized beats.
 *
 * The timings come from the same beat sheet the checks use, so what is
 * rendered and what the editor was told are the same seconds. The hook gets
 * its three seconds whatever else has to give.
 */
export function planReel(params: {
  script: PostScript;
  format: ContentFormat;
  images?: string[];
  /** The owner's pinned caption look; absent lets the desk choose. */
  captionStyle?: CaptionStyleId | null;
  /**
   * How long the short videos that actually travel in this market run, as the
   * research desk measured them (`viralStudy.ts`). It overrides the format's
   * own length, clamped: under 12 seconds nothing fits, and past 45 it is not
   * a reel any more.
   */
  learnedSeconds?: number | null;
}): ReelPlan {
  const spec = FORMAT_SPECS[params.format];
  const size = SIZES[params.format === 'video' ? 'video' : 'reel'];
  const base = spec.seconds ?? 20;
  const seconds = params.learnedSeconds
    ? Math.round(Math.min(Math.max(params.learnedSeconds, 12), Math.max(base, 45)))
    : base;

  const textWidth = size.width - SAFE.side * 2 - (size.width === 1080 ? SAFE.rightColumn : 0);

  /** The lines the video actually shows, in order, and what is behind each. */
  const frames = params.script.frames.filter((f) => f.overlay || f.scene);
  // The writer's stock words when there are some, the scene cut down when not.
  const search = (f: (typeof frames)[number] | undefined, fallback: string) =>
    f?.stock?.trim() || stockQuery(f?.scene || f?.overlay || fallback) || fallback;
  const sources: { kind: BeatKind; text: string; scene: string }[] = [
    { kind: 'hook', text: params.script.hook, scene: search(frames[0], params.script.hook) },
    ...frames.map((f) => ({ kind: 'body' as const, text: f.overlay || f.scene, scene: search(f, f.overlay) })),
  ];
  if (params.script.cta) {
    sources.push({ kind: 'cta', text: params.script.cta, scene: search(frames[frames.length - 1], params.script.cta) });
  }

  // How long each line takes to *say* is the honest measure of how long it
  // needs to be on screen, and the beat sheet already knows how to compute it.
  const spoken = sources.map((s) => Math.max(1.3, beatSheet(s.text, null).totalSeconds));

  // The hook is capped rather than shared proportionally. Splitting the clock
  // by length gives the longest line the most time, and the longest line is
  // almost always the hook — which would put seven seconds on the opening of a
  // twenty-second reel and contradict the one rule the whole playbook is built
  // on. It gets what it takes to say, between two and a half and four seconds,
  // and the rest of the video divides what is left.
  const hookSpan = Math.min(4, Math.max(2.5, spoken[0]));
  const rest = sources.slice(1);
  const restTotal = spoken.slice(1).reduce((a, b) => a + b, 0) || 1;
  const spare = Math.max(seconds - hookSpan, rest.length * 0.9);

  let at = 0;
  const beats: PlannedBeat[] = sources.map((source, i) => {
    const span = i === 0 ? hookSpan : (spoken[i] / restTotal) * spare;
    const { size: fontSize, lines } =
      source.kind === 'hook'
        ? fit(source.text, { start: 132, min: 66, width: textWidth, maxLines: 4 })
        : source.kind === 'cta'
          ? fit(source.text, { start: 96, min: 54, width: textWidth, maxLines: 3 })
          : fit(source.text, { start: 104, min: 54, width: textWidth, maxLines: 4 });

    const beat: PlannedBeat = {
      kind: source.kind,
      lines,
      start: round(at),
      end: round(at + span),
      size: fontSize,
      scene: source.scene,
    };
    at += span;
    return beat;
  });

  // Floating point across a dozen divisions leaves the last beat ending at
  // 19.999, which drops a frame of the closing line.
  if (beats.length) beats[beats.length - 1].end = seconds;

  return {
    size,
    fps: FPS,
    seconds,
    format: params.format,
    captionStyle: params.captionStyle ?? null,
    beats,
    images: params.images ?? [],
    clips: [],
  };
}

const round = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * Which caption look this video gets. Pure, and the single place it is decided
 * — the renderer writes the text files and the graph draws them, and if those
 * two disagreed about whether the words are uppercase or drawn word by word
 * the video would come out with the wrong files in the wrong places.
 */
export const captionLook = (plan: ReelPlan): CaptionStyle =>
  pickCaptionStyle({
    format: plan.format,
    hasFootage: Boolean(plan.clips.length || plan.images.length),
    pinned: plan.captionStyle ?? null,
  });

// ── the filter graph ────────────────────────────────────────────────────────

/**
 * ffmpeg's own escaping, for a value going inside a filter argument.
 *
 * Text never comes through here — it is written to a file and read with
 * `textfile=`, which is the only way to stay sane about apostrophes in a
 * caption. This is for the paths, which carry colons on Windows and are the
 * one thing that cannot be moved out of the graph.
 */
export function escapeArg(value: string): string {
  return value.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

/** Fade in, hold, fade out — as an ffmpeg expression over `t`. */
function alphaExpr(start: number, end: number): string {
  const IN = 0.28;
  const OUT = 0.22;
  return [
    `if(lt(t,${start}),0,`,
    `if(lt(t,${start + IN}),(t-${start})/${IN},`,
    `if(lt(t,${end - OUT}),1,`,
    `max(0,(${end}-t)/${OUT}))))`,
  ].join('');
}

/** The rise a line makes as it arrives, in pixels, as an expression over `t`. */
function riseExpr(baseY: number, start: number): string {
  const IN = 0.28;
  const LIFT = 34;
  return `${baseY}+${LIFT}*max(0,1-(t-${start})/${IN})`;
}

/**
 * ffmpeg puts the top of a text's tallest letter at `y`, so "one" rose above "hot" by the height of an "h". Added to `y`, this
 * stands every text of one size on the same line. 0.73 of the size is how high an "h" is in both our fonts.
 */
export const onLine = (size: number): string => `+${Math.round(size * 0.73)}-max_glyph_a`;

export interface GraphPaths {
  /** One file per line of text, already written out. */
  textFiles: string[][];
  /**
   * One file per word — beat, then line, then word — for the looks that draw
   * words one at a time. Absent falls back to drawing whole lines, which is a
   * plainer video rather than a broken one.
   */
  wordFiles?: string[][][];
  displayFont: string;
  bodyFont: string;
  /** The brand line at the foot, as a file; absent means Velocity's own. */
  wordmarkFile?: string;
}

/**
 * How the footage behind one beat moves, so two cuts in a row are not the same
 * shot with different words on it.
 *
 * This is the cheap half of editing: the clip is scaled a little larger than
 * the frame and the crop window travels across the overscan, which costs one
 * filter and no extra decoding. A zoom would need `zoompan` per frame, which on
 * the machines this runs on is minutes, not seconds, for a move nobody would
 * name. Pure.
 */
export function clipMove(i: number, dx: number, dy: number, seconds: number): string {
  const d = Math.max(0.4, seconds);
  const mid = { x: Math.round(dx / 2), y: Math.round(dy / 2) };
  switch (i % 4) {
    case 0:
      return `x='${dx}*t/${d}':y=${mid.y}`;
    case 1:
      return `x=${mid.x}:y='${dy}*(1-t/${d})'`;
    case 2:
      return `x='${dx}*(1-t/${d})':y=${mid.y}`;
    default:
      return `x=${mid.x}:y='${dy}*t/${d}'`;
  }
}

/**
 * The whole video as one filter graph.
 *
 * Pure: give it a plan and the paths and it gives back the string, which is
 * why the timings and the layout can be tested without ffmpeg anywhere near
 * the machine.
 */
export function filterGraph(plan: ReelPlan, paths: GraphPaths): string {
  const { width, height } = plan.size;
  const style = captionLook(plan);
  const steps: string[] = [];

  // The inputs are the clips (one per beat) or the slides, then the sound.
  const backdrops = plan.clips.length ? plan.beats.length : plan.images.length;

  // The sound, faded in and out so a track that loops or stops mid-bar never
  // shows where it was cut. Silence goes through the same fades harmlessly.
  const fades = `afade=t=in:st=0:d=0.4,afade=t=out:st=${round(Math.max(0, plan.seconds - 1.5))}:d=1.5`;
  if (plan.voice) {
    // The music drops under the voice; the voice starts a breath after the cut.
    steps.push(`[${backdrops}:a]volume=0.22[bed]`);
    steps.push(
      `[${backdrops + 1}:a]aresample=44100,aformat=channel_layouts=stereo,` +
        `atempo=${plan.voice.tempo},adelay=300:all=1[vo]`,
    );
    steps.push(`[bed][vo]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,${fades}[aout]`);
  } else {
    steps.push(`[${backdrops}:a]${fades}[aout]`);
  }

  // The backdrop. Footage cuts on every beat, attached slides push in slowly,
  // and either sits behind a scrim so the words stay readable; with neither,
  // the brand's near-black carries it.
  if (backdrops) {
    if (plan.clips.length) {
      // Scaled past the frame so the crop below has somewhere to travel.
      const over = 1.08;
      const wide = Math.round(width * over);
      const tall = Math.round(height * over);
      plan.beats.forEach((beat, i) => {
        // A cut on every line is what makes it read as edited by somebody, and
        // a different move on each cut is what stops four cuts reading as one
        // long static shot. format= because stock arrives in whatever pixel
        // format it was shot in, and concat refuses to join two that differ.
        const span = round(beat.end - beat.start);
        steps.push(
          `[${i}:v]scale=${wide}:${tall}:force_original_aspect_ratio=increase,crop=${wide}:${tall},` +
            `setsar=1,fps=${plan.fps},format=yuv420p,` +
            `trim=duration=${span},setpts=PTS-STARTPTS,` +
            `crop=${width}:${height}:${clipMove(i, wide - width, tall - height, span)}[img${i}]`,
        );
      });
    } else {
      const per = plan.seconds / plan.images.length;
      plan.images.forEach((_, i) => {
        // zoompan counts in frames, and a slow push is the difference between a
        // still with words on it and a video.
        const frames = Math.max(1, Math.round(per * plan.fps));
        steps.push(
          `[${i}:v]scale=${width * 1.2}:${height * 1.2}:force_original_aspect_ratio=increase,` +
            `crop=${width * 1.2}:${height * 1.2},` +
            `zoompan=z='min(1.0+0.0012*on,1.14)':d=${frames}:s=${width}x${height}:fps=${plan.fps},` +
            `setsar=1[img${i}]`,
        );
      });
    }
    const chain = Array.from({ length: backdrops }, (_, i) => `[img${i}]`).join('');
    steps.push(`${chain}concat=n=${backdrops}:v=1:a=0[slides]`);
    // The scrim is what makes white text on a daylight photograph legible. It
    // is heavier at the bottom, where the caption row already darkens things.
    steps.push(
      `[slides]format=rgba,` +
        `drawbox=x=0:y=0:w=${width}:h=${height}:color=${INK}@0.52:t=fill,` +
        `drawbox=x=0:y=${Math.round(height * 0.55)}:w=${width}:h=${Math.round(height * 0.45)}:color=${INK}@0.35:t=fill[bg]`,
    );
  } else {
    steps.push(
      `color=c=${INK}:s=${width}x${height}:r=${plan.fps}:d=${plan.seconds},format=rgba[base]`,
    );
    // A lime line that travels down the frame over the whole video: enough
    // movement that the eye does not read the background as a still.
    //
    // Moved with `overlay` rather than drawn with `drawbox`, because drawbox
    // reads `t` as its thickness option and leaves an animated expression
    // frozen at its value for frame one — which renders as a bar that never
    // moves, and looks like nothing is wrong until you check a later frame.
    // `overlay` evaluates x and y every frame, which is the behaviour wanted.
    steps.push(`color=c=${LIME}:s=${width}x4:r=${plan.fps}:d=${plan.seconds}[sweep]`);
    steps.push(
      `[base][sweep]overlay=x=0:y='-4+${height + 8}*t/${plan.seconds}':format=auto[bg]`,
    );
  }

  let last = 'bg';
  let n = 0;

  // A hairline across the top that fills as the reel plays. People watch it
  // without noticing it, and it buys the last two seconds.
  //
  // A full-width bar slid in from off-frame: overlay cannot animate a width,
  // but the visible part of a bar entering from the left *is* a width.
  steps.push(`color=c=${LIME}:s=${width}x7:r=${plan.fps}:d=${plan.seconds}[barsrc]`);
  steps.push(
    `[${last}][barsrc]overlay=x='-${width}+${width}*t/${plan.seconds}':y=0:format=auto[p${n}]`,
  );
  last = `p${n++}`;

  const font = paths.displayFont;
  // Centring: ffmpeg's own `(w-text_w)/2` is exact, because it knows the width
  // it really drew. On a reel the right-hand column of buttons is not ours, so
  // the true middle of the space we own is half that column to the left.
  const shift = plan.size.width === 1080 ? -Math.round(SAFE.rightColumn / 2) : 0;
  const textX = (offset = 0): string => {
    if (style.align === 'left') return `${SAFE.side}`;
    const by = Math.round(shift + offset);
    return `(w-text_w)/2${by >= 0 ? '+' : ''}${by}`;
  };
  // An outline is what keeps white words readable over daylight footage; a drop
  // shadow is what gives them weight on a flat background. A solid band needs
  // neither, and both on top of a band is mud.
  const deco = style.box
    ? ''
    : (style.outline ? `borderw=${style.outline}:bordercolor=0x000000@0.85:` : '') +
      `shadowcolor=0x000000@0.5:shadowx=0:shadowy=4:`;

  plan.beats.forEach((beat, bi) => {
    const size = Math.max(30, Math.round(beat.size * style.scale));
    const lineHeight = Math.round(size * (style.box ? 1.46 : 1.14));
    const blockHeight = lineHeight * beat.lines.length;
    const band = SAFE.bottom - SAFE.top;
    // Lower third sits above the caption row; otherwise the block sits in the
    // band between the header and that row, a little above centre — which is
    // where a thumb is not covering the screen.
    // Clamped at the top: a block tall enough to push a lower third up past the
    // header would start drawing under Instagram's own buttons.
    const top =
      style.place === 'lower'
        ? Math.max(SAFE.top, SAFE.bottom - 170 - blockHeight)
        : SAFE.top + Math.max(0, Math.round((band - blockHeight) / 2) - 120);
    // One display face throughout, two colours. A lighter body face read as
    // weak next to the hook at this size, and the hierarchy a reel needs is
    // lime against white, not bold against semibold.
    const accent = beat.kind === 'body' ? PAPER : LIME;
    // Behind a solid band the words are the near-black; the band takes the colour.
    const colour = style.box ? INK : accent;

    // The accent rule above the hook and the call to action. It gives the eye
    // somewhere to arrive before the words resolve. Static, because an
    // animated one would need its own overlay pass per beat for a detail
    // nobody would notice.
    if (style.rule && beat.kind !== 'body') {
      const ruleY = top - 46;
      steps.push(
        `[${last}]drawbox=x=${SAFE.side}:y=${ruleY}:w=180:h=8:color=${LIME}:t=fill:` +
          `enable='between(t,${bi === 0 ? 0 : round(beat.start + 0.3)},${beat.end})'[r${n}]`,
      );
      last = `r${n++}`;
    }

    const wordFiles = style.perWord ? paths.wordFiles?.[bi] : undefined;
    const timed = wordFiles ? wordTimings(beat.lines, beat.start, beat.end) : [];

    beat.lines.forEach((line, li) => {
      const y = top + li * lineHeight;
      // Each line arrives a beat after the one above it, which is what makes
      // it read as typed rather than pasted — except the hook, which is on
      // screen at frame one. Frame one is the thumbnail wherever no cover is
      // set and what shows before the video starts, and a hook that fades in
      // from nothing made every reel's first frame a black screen.
      const first = bi === 0;
      const start = round(beat.start + li * 0.09);
      // A lower third stays still: words sliding up under a picture reads as a
      // bug, where in the middle of the frame it reads as the design.
      const yExpr = (first || style.place === 'lower' ? `${y}` : riseExpr(y, start)) + onLine(size);
      const alpha = first
        ? `if(lt(t,${round(beat.end - 0.22)}),1,max(0,(${beat.end}-t)/0.22))`
        : alphaExpr(start, beat.end);

      if (wordFiles) {
        // Word by word. The whole line is on screen for the beat so a muted
        // viewer can read ahead to the end of the sentence; the word being
        // spoken is lit on top of its own white copy, same file, same size,
        // same offset, so it covers it exactly.
        const words = line.trim().split(/\s+/).filter(Boolean);
        const offsets = wordRow(words, size, CHAR_WIDTH);
        words.forEach((_, wi) => {
          const file = wordFiles[li]?.[wi];
          const word = timed.find((t) => t.line === li && t.at === wi);
          if (!file || !word) return;
          const draw = (fontcolor: string, from: number, to: number): string =>
            `[${last}]drawtext=fontfile='${escapeArg(font)}':textfile='${escapeArg(file)}':` +
            `fontcolor=${fontcolor}:fontsize=${size}:${deco}` +
            `x=${textX(offsets[wi])}:y='${yExpr}':alpha='${alpha}':` +
            `enable='between(t,${from},${to})'[t${n}]`;
          steps.push(draw(style.highlight ? PAPER : colour, start, beat.end));
          last = `t${n++}`;
          if (style.highlight) {
            steps.push(draw(LIME, word.start, word.end));
            last = `t${n++}`;
          }
        });
        return;
      }

      steps.push(
        `[${last}]drawtext=fontfile='${escapeArg(font)}':` +
          `textfile='${escapeArg(paths.textFiles[bi][li])}':` +
          `fontcolor=${colour}:fontsize=${size}:${deco}` +
          (style.box ? `box=1:boxcolor=${accent}@0.92:boxborderw=${Math.round(size * 0.3)}:` : '') +
          `x=${textX()}:y='${yExpr}':` +
          `alpha='${alpha}':` +
          `enable='between(t,${beat.start},${beat.end})'[t${n}]`,
      );
      last = `t${n++}`;
    });
  });

  // The wordmark, low and small, inside the safe zone the whole way through.
  steps.push(
    `[${last}]drawtext=fontfile='${escapeArg(paths.bodyFont)}':` +
      (paths.wordmarkFile ? `textfile='${escapeArg(paths.wordmarkFile)}'` : `text='VELOCITY RIDES'`) +
      `:fontcolor=${PAPER}@0.55:fontsize=34:` +
      `x=${SAFE.side}:y=${SAFE.bottom - 56}[out]`,
  );

  return steps.join(';');
}

// ── rendering ───────────────────────────────────────────────────────────────

/** Where the two OFL fonts live, relative to the compiled output. */
export function fontDir(): string {
  // `lib/social/reel.js` at runtime, `src/social/reel.ts` in tests — the
  // assets sit beside both, two levels up.
  return path.resolve(__dirname, '..', '..', 'assets', 'fonts');
}

/**
 * The ffmpeg binary.
 *
 * Required lazily and by name, because this is the only file in the backend
 * that needs it and eagerly importing an 80MB package into every cold start to
 * render one video a day is a bad trade.
 */
export function ffmpegPath(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const resolved = require('ffmpeg-static') as string | { default?: string } | null;
  const bin = typeof resolved === 'string' ? resolved : resolved?.default;
  if (!bin) throw new Error('ffmpeg is not available in this runtime.');
  return bin;
}

export class RenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RenderError';
  }
}

/**
 * Render the plan to an MP4 and hand back the bytes.
 *
 * Everything happens in a temp directory that is removed afterwards, including
 * on the way out of a failure: Cloud Functions reuses an instance and a
 * half-written frame left behind is a confusing render next time.
 */
export async function renderReel(
  plan: ReelPlan,
  opts: {
    ffmpeg?: string;
    localImages?: string[];
    localClips?: string[];
    music?: string | null;
    voice?: { path: string; seconds: number } | null;
    /** The brand line at the foot; absent means Velocity's own. */
    wordmark?: string;
  } = {},
): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), 'velocity-reel-'));
  try {
    // One clip per beat, reusing clips when fewer were found than there are beats.
    const found = opts.localClips ?? [];
    const clips = found.length ? plan.beats.map((_, i) => found[i % found.length]) : [];
    const images = clips.length ? [] : (opts.localImages ?? []);
    const voice = opts.voice ? { tempo: voiceTempo(opts.voice.seconds, plan.seconds) } : null;
    const full: ReelPlan = { ...plan, images, clips, voice };
    // Decided once, here, and handed to the graph through the same plan: the
    // files written below have to be the files it expects to draw.
    const style = captionLook(full);

    // Text goes to files rather than into the graph: a caption with an
    // apostrophe in it is otherwise a quoting problem with three layers. The
    // word files are the same thing one word at a time, for the looks that
    // light the word being spoken.
    const textFiles: string[][] = [];
    const wordFiles: string[][][] = [];
    for (const [bi, beat] of plan.beats.entries()) {
      const files: string[] = [];
      const words: string[][] = [];
      for (const [li, line] of beat.lines.entries()) {
        const file = path.join(dir, `b${bi}-l${li}.txt`);
        await writeFile(file, captionText(line, style), 'utf8');
        files.push(file);
        const row: string[] = [];
        if (style.perWord) {
          for (const [wi, word] of line.trim().split(/\s+/).filter(Boolean).entries()) {
            const wordFile = path.join(dir, `b${bi}-l${li}-w${wi}.txt`);
            await writeFile(wordFile, captionText(word, style), 'utf8');
            row.push(wordFile);
          }
        }
        words.push(row);
      }
      textFiles.push(files);
      wordFiles.push(words);
    }

    const wordmarkFile = opts.wordmark ? path.join(dir, 'wordmark.txt') : undefined;
    if (wordmarkFile) await writeFile(wordmarkFile, opts.wordmark as string, 'utf8');
    const graph = filterGraph(full, {
      textFiles,
      wordFiles: style.perWord ? wordFiles : undefined,
      displayFont: path.join(fontDir(), 'Outfit-Black.ttf'),
      bodyFont: path.join(fontDir(), 'WorkSans-SemiBold.ttf'),
      wordmarkFile,
    });

    // The graph is long and full of commas, colons and quotes. A script file
    // is the supported way to hand ffmpeg one without a shell in the middle.
    const graphFile = path.join(dir, 'graph.txt');
    await writeFile(graphFile, graph, 'utf8');

    const out = path.join(dir, 'reel.mp4');

    // Every input first, then the output options. ffmpeg applies an option to
    // whichever file follows it, so a -map before the last -i is read as an
    // input option and the run dies on an argument it half understood.
    const args: string[] = [];
    // Looped, so a clip shorter than its beat or a track shorter than the reel
    // never runs out; `-t` below is what ends it.
    for (const clip of clips) args.push('-stream_loop', '-1', '-i', clip);
    for (const image of images) args.push('-loop', '1', '-i', image);
    if (opts.music) args.push('-stream_loop', '-1', '-i', opts.music);
    // Without music, a silent track: several networks reject a video with no
    // audio stream at all.
    else args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
    // Not looped: the voice is said once, and the bed carries on under the rest.
    if (opts.voice) args.push('-i', opts.voice.path);

    args.push(
      '-filter_complex_script',
      graphFile,
      '-map',
      '[out]',
      '-map',
      '[aout]',
      '-shortest',
      '-t',
      String(plan.seconds),
      '-r',
      String(plan.fps),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      // Instagram re-encodes everything, so the file this produces is a source
      // rather than a master: yuv420p and +faststart are what make it play
      // everywhere while it is still ours.
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-y',
      out,
    );

    await runFfmpeg(opts.ffmpeg ?? ffmpegPath(), args);
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Spawn ffmpeg and fail with its own last words rather than an exit code. */
export function runFfmpeg(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      // ffmpeg is chatty and the useful line is always the last one, so only
      // the tail is kept rather than megabytes of progress.
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    child.on('error', (e) => reject(new RenderError(e.message)));
    child.on('close', (code) => {
      if (code === 0) return resolve();
      const lastLine = stderr.trim().split('\n').slice(-3).join(' ').trim();
      logger.error('social: the render failed', { code, stderr: stderr.slice(-2000) });
      reject(new RenderError(lastLine || `ffmpeg exited with ${code}`));
    });
  });
}
