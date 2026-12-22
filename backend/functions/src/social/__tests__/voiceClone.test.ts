/**
 * The owner's own voice is only ever put under the words they had it read.
 *
 * This file guards the one way that can go wrong, and it is not a crash: a
 * piece is rewritten while the phone is speaking, the take comes back, and the
 * reel shows new words while the owner's voice reads the old ones. Everything
 * below is about the words a take belongs to.
 */
import { describe, expect, it } from 'vitest';

import { sameLine } from '../footage';
import { spokenLine } from '../voiceClone';
import type { SocialPost } from '../types';

const post = (script: Partial<NonNullable<SocialPost['script']>>): SocialPost =>
  ({
    script: { hook: '', voiceover: '', cta: '', frames: [], ...script },
  }) as SocialPost;

describe('the words a take is of', () => {
  it('is the voice-over when the writer wrote one', () => {
    expect(spokenLine(post({ voiceover: 'Book a shared ride and keep the difference.', hook: 'Save daily' }))).toBe(
      'Book a shared ride and keep the difference.',
    );
  });

  it('falls back to every word on screen, in the order the reel shows them', () => {
    const p = post({
      hook: 'Save daily',
      frames: [{ at: '0s', what: 'a bus', overlay: 'Rs 400 a day' }, { at: '4s', what: 'a car', overlay: 'Rs 160 shared' }],
      cta: 'Book now',
    } as never);
    expect(spokenLine(p)).toBe('Save daily Rs 400 a day Rs 160 shared Book now');
  });

  it('is empty when the piece says nothing, so nothing is offered to the phone', () => {
    expect(spokenLine(post({}))).toBe('');
    expect(spokenLine({} as SocialPost)).toBe('');
  });

  it('skips the frames that carry no words rather than leaving gaps in the read', () => {
    const p = post({ hook: 'One', frames: [{ at: '0s', what: 'x', overlay: '' }], cta: 'Two' } as never);
    expect(spokenLine(p)).toBe('One Two');
  });
});

describe('the gate a take has to pass', () => {
  const line = 'Book a shared ride and keep the difference.';

  it('lets through the same words however they are punctuated', () => {
    expect(sameLine(line, 'book a shared ride and keep the difference')).toBe(true);
    expect(sameLine(line, '  Book a shared ride — and keep the difference!  ')).toBe(true);
  });

  it('refuses a rewritten line, which is the whole point of keeping it', () => {
    expect(sameLine(line, 'Book a shared ride and save half.')).toBe(false);
    expect(sameLine(line, 'Book a shared ride and keep the difference today.')).toBe(false);
  });

  it('refuses an empty line, so a piece with nothing to say never matches a take', () => {
    expect(sameLine('', '')).toBe(false);
    expect(sameLine(line, '')).toBe(false);
  });
});
