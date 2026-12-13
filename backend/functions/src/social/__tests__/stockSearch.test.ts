/**
 * The one function that decides which picture the owner's business is shown
 * with — for a photograph under a card and for a clip behind a reel beat
 * alike. It had no test at all while it was two functions, and the clip half
 * was six raw words of sentence.
 */
import { describe, expect, it } from 'vitest';

import { stockQuery } from '../stockSearch';

/**
 * What a scene becomes when a stock library is asked for it.
 *
 * This decides every photograph and every clip the desk uses, and until the two
 * searches were merged onto it the clip half was six raw words of sentence — so
 * a scene written as "a driver counting cash, close up" searched for "close up"
 * and came back with a stranger's hands and no driver. It had no test at all.
 */
describe('stockQuery', () => {
  it('spends the cap on nouns instead of grammar', () => {
    // The words that would actually find the shot — night, Lahore, traffic —
    // used to be past the cut, behind "A", "at" and "close up".
    expect(stockQuery('A driver, counting cash — close up, at night in Lahore traffic')).toBe(
      'driver counting cash night',
    );
    expect(stockQuery('A driver, counting cash', 2)).toBe('driver counting');
  });

  it('drops camera directions, as phrases and as words', () => {
    // A single-word list leaves "point" and "cut" behind as if they were
    // subjects, which is why the phrases are removed whole and first.
    expect(stockQuery('Wide shot of a bakery counter, slow motion')).toBe('bakery counter');
    expect(stockQuery('CUT TO: point of view, hands kneading dough')).toBe('hands kneading dough');
    expect(stockQuery('B roll: traffic')).toBe('traffic');
    // Every word of art-direction vocabulary gone, and only the thing in frame left.
    expect(stockQuery('Close up, golden hour, shallow depth of field: a cup of chai')).toBe('cup chai');
  });

  it('drops a numbered list marker the writer left in', () => {
    // One real run printed "2." on screen; the same stray number was going
    // into the search as a term of its own.
    expect(stockQuery('2. A rider waiting in the rain')).toBe('rider waiting rain');
  });

  it('returns nothing when the scene has no subject in it', () => {
    // There is no stock footage of "close up, slow motion". An empty query
    // falls through to the caller's own fallback, which at least pictures the
    // right business rather than an abstract picture of the wrong one.
    expect(stockQuery('Close up. Slow motion.')).toBe('');
    expect(stockQuery('')).toBe('');
  });
});
