/**
 * The caption engine, tested without ffmpeg anywhere near it.
 *
 * What can be wrong here is arithmetic that nobody would see until they watched
 * a finished reel: a word that holds the screen for two frames, a last word
 * that ends before the beat does, a row of separately drawn words that does not
 * add up to a centred sentence. All of it is a function of its arguments.
 */
import { describe, expect, it } from 'vitest';

import {
  CAPTION_STYLES,
  CAPTION_STYLE_IDS,
  captionText,
  pickCaptionStyle,
  wordRow,
  wordTimings,
} from '../captions';

describe('pickCaptionStyle', () => {
  it('gives footage the word-by-word look, because the picture is competing for the same eyes', () => {
    expect(pickCaptionStyle({ format: 'reel', hasFootage: true }).id).toBe('spotlight');
  });

  it('leaves a bare background as the typography reel: the type is the video', () => {
    expect(pickCaptionStyle({ format: 'reel', hasFootage: false }).id).toBe('kinetic');
  });

  it('puts a landscape video under the picture rather than across it', () => {
    expect(pickCaptionStyle({ format: 'video', hasFootage: true }).id).toBe('subtitle');
    expect(pickCaptionStyle({ format: 'video', hasFootage: false }).id).toBe('subtitle');
  });

  it("lets the owner's pin beat every one of those — it is their brand", () => {
    for (const id of CAPTION_STYLE_IDS) {
      expect(pickCaptionStyle({ format: 'reel', hasFootage: true, pinned: id }).id).toBe(id);
      expect(pickCaptionStyle({ format: 'video', hasFootage: false, pinned: id }).id).toBe(id);
    }
  });

  it('ignores a pin that is not a style, rather than rendering nothing', () => {
    expect(pickCaptionStyle({ format: 'reel', hasFootage: false, pinned: 'vintage' as never }).id).toBe('kinetic');
  });

  it('only highlights where words land one at a time', () => {
    for (const style of Object.values(CAPTION_STYLES)) {
      if (style.highlight) expect(style.perWord).toBe(true);
    }
  });
});

describe('wordTimings', () => {
  it('shares the beat out in the order the words are spoken, ending exactly on the beat', () => {
    const words = wordTimings(['No surge in Lahore', 'ever again'], 4, 10);
    expect(words.map((w) => w.text)).toEqual(['No', 'surge', 'in', 'Lahore', 'ever', 'again']);
    expect(words[0].start).toBe(4);
    expect(words[words.length - 1].end).toBe(10);
    // Each word starts where the one before it ended: no gap, no overlap.
    words.slice(1).forEach((w, i) => expect(w.start).toBeCloseTo(words[i].end, 3));
  });

  it('keeps the line and the place in it, so the graph knows where to draw each word', () => {
    const words = wordTimings(['one two', 'three'], 0, 3);
    expect(words.map((w) => [w.line, w.at])).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
    ]);
  });

  it('gives a long word longer than a short one, because that is how long it takes to say', () => {
    const [short, long] = wordTimings(['a extraordinary'], 0, 6);
    expect(long.end - long.start).toBeGreaterThan(short.end - short.start);
  });

  it('never flashes a word: every one holds the screen for at least a sixth of a second', () => {
    // Nine words in two seconds — there is nothing left to weight with.
    const words = wordTimings(['a b c d e f g h i'], 0, 2);
    for (const w of words) expect(w.end - w.start).toBeGreaterThanOrEqual(0.15);
  });

  it('has nothing to time when the line is empty', () => {
    expect(wordTimings([], 0, 3)).toEqual([]);
    expect(wordTimings(['', '   '], 0, 3)).toEqual([]);
  });
});

describe('wordRow', () => {
  it('lays a row out around the middle, so the sentence reads as one centred line', () => {
    const offsets = wordRow(['no', 'surge', 'ever'], 80, 0.56);
    expect(offsets[0]).toBeLessThan(0);
    expect(offsets[2]).toBeGreaterThan(0);
    expect(offsets[0]).toBeLessThan(offsets[1]);
    expect(offsets[1]).toBeLessThan(offsets[2]);
  });

  it('leaves a single word exactly on the centre', () => {
    expect(wordRow(['surge'], 80, 0.56)).toEqual([0]);
  });

  it('spreads wider at a bigger size, because the row itself is wider', () => {
    const small = wordRow(['no', 'surge'], 40, 0.56);
    const big = wordRow(['no', 'surge'], 120, 0.56);
    expect(Math.abs(big[0])).toBeGreaterThan(Math.abs(small[0]));
  });

  it('has nothing to lay out for no words', () => {
    expect(wordRow([], 80, 0.56)).toEqual([]);
  });
});

describe('captionText', () => {
  it('uppercases only where the look asks for it', () => {
    expect(captionText('No surge', CAPTION_STYLES.boxed)).toBe('NO SURGE');
    expect(captionText('No surge', CAPTION_STYLES.kinetic)).toBe('No surge');
  });
});
