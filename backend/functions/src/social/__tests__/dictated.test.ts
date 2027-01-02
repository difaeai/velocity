/**
 * The owner's own words reaching the screen unchanged.
 *
 * The fault: the owner dictated six on-screen lines and six scene
 * descriptions, four runs in a row, and got back a bird, an office huddle, a
 * skateboarder and a father with a child, with the copy drifting to CNIC,
 * commission and bidding. `feedbackBlock` already tells the model that every
 * point must be addressed, so four runs had proved that asking is not enough.
 * Dictated lines are now imposed on the draft after it comes back.
 *
 * The dangerous half of that is the recognition, which is what most of this
 * file is: a change request that reads "1. make it shorter 2. make it funnier"
 * must never become the words burned into a video. So the two conditions —
 * a list, and a cue saying the list is words for the screen — are tested
 * separately and together.
 */
import { describe, expect, it, vi } from 'vitest';

import { generateJson } from '../engine';
import { cleanOverlay, draftPost, onScreenLines, withoutTags } from '../script';
import { DEFAULT_SETTINGS, type Employee } from '../types';

vi.mock('../engine', async (orig) => ({ ...(await orig<typeof import('../engine')>()), modelReady: () => true, generateJson: vi.fn() }));

describe('a list marker the writer left on a line', () => {
  it('is removed, because the renderer draws whatever string it is given', () => {
    // A real run burned "2." into the middle of a reel.
    expect(cleanOverlay('2. You name the fare')).toBe('You name the fare');
    expect(cleanOverlay('10) Drivers bid on it')).toBe('Drivers bid on it');
    expect(cleanOverlay('- No surge. Ever.')).toBe('No surge. Ever.');
    expect(cleanOverlay('• Book in three taps')).toBe('Book in three taps');
    expect(cleanOverlay('Line 3: Save on every ride')).toBe('Save on every ride');
    expect(cleanOverlay('Scene 2 — a driver counting cash')).toBe('a driver counting cash');
  });

  it('leaves a numeral that belongs in the sentence alone', () => {
    expect(cleanOverlay('3 minutes to a driver')).toBe('3 minutes to a driver');
    expect(cleanOverlay('320 rupees, not 600')).toBe('320 rupees, not 600');
    expect(cleanOverlay('2026 is the year')).toBe('2026 is the year');
    expect(cleanOverlay('')).toBe('');
  });
});

describe('tags the writer closed the caption on', () => {
  const tags = ['islamabadride', 'Pakistan'];

  it('go, signed or bare, because the pipeline sets them underneath', () => {
    const said = 'Ek raasta, ek gaari.\n\nKharcha aadha.';
    expect(withoutTags(`${said}\n\nislamabadride pakistan`, tags)).toBe(said);
    expect(withoutTags(`${said}\n\n#islamabadride, #pakistan\n`, tags)).toBe(said);
    expect(withoutTags(`${said}\nislamabadride\n\npakistan`, tags)).toBe(said);
  });

  it('never take a sentence, another tag or the first line with them', () => {
    for (const kept of ['Share the ride in Pakistan', 'One.\n\nMade in Pakistan', 'One.\n\n#ourbrand #pakistan', 'Pakistan']) {
      expect(withoutTags(kept, tags)).toBe(kept);
    }
  });
});

describe('the lines the owner dictated', () => {
  const lines = [
    'Put these on screen, exactly these lines:',
    '1. Aap apna kiraya khud batayein',
    '2. Driver bid karte hain',
    '3. Koi surge nahi',
  ].join('\n');

  it('are taken in order when the request says they are for the screen', () => {
    expect(onScreenLines([lines])).toEqual([
      'Aap apna kiraya khud batayein',
      'Driver bid karte hain',
      'Koi surge nahi',
    ]);
  });

  it('reads the Roman Urdu cue the owner actually writes', () => {
    const urdu = ['screen par ye likho:', '- Pehli line', '- Dusri line'].join('\n');
    expect(onScreenLines([urdu])).toEqual(['Pehli line', 'Dusri line']);
  });

  it('takes quoted lines as well as numbered ones', () => {
    const quoted = ['The on-screen text must be verbatim:', '"Your fare, your price"', '"Drivers bid on it"'].join('\n');
    expect(onScreenLines([quoted])).toEqual(['Your fare, your price', 'Drivers bid on it']);
  });

  it('NEVER takes a list of instructions', () => {
    // This is the one that matters. Burning "make it funnier" into a reel
    // would be worse than the fault this whole thing exists to fix.
    expect(onScreenLines(['1. make it shorter\n2. make it funnier\n3. drop the hashtags'])).toEqual([]);
    expect(onScreenLines(['- use a female driver\n- mention the app is free'])).toEqual([]);
  });

  it('needs a real list, not one line that happens to carry a cue', () => {
    expect(onScreenLines(['put the price on screen'])).toEqual([]);
    expect(onScreenLines(['on screen: 1. just this one line'])).toEqual([]);
  });

  it('takes the most recent request that dictated lines', () => {
    // Change requests arrive oldest first and each run re-reads all of them,
    // so a second dictation has to win or the owner cannot correct themselves.
    const first = ['on screen:', '1. Old line A', '2. Old line B'].join('\n');
    const second = ['no, on screen put:', '1. New line A', '2. New line B'].join('\n');
    expect(onScreenLines([first, 'make the caption shorter', second])).toEqual(['New line A', 'New line B']);
  });

  it('caps the list and each line, the way the renderer does', () => {
    const many = ['on screen:', ...Array.from({ length: 12 }, (_, i) => `${i + 1}. Line ${i + 1}`)].join('\n');
    expect(onScreenLines([many])).toHaveLength(8);
    const long = ['on screen:', `1. ${'x'.repeat(200)}`, '2. short'].join('\n');
    expect(onScreenLines([long])[0]).toHaveLength(80);
  });

  it('is empty when nothing was dictated', () => {
    expect(onScreenLines([])).toEqual([]);
    expect(onScreenLines(['make it punchier'])).toEqual([]);
  });
});

describe('what they asked to have said', () => {
  const answers = (...pieces: { hook: string; overlay: string }[]) => {
    const model = vi.mocked(generateJson).mockReset();
    for (const { hook, overlay } of pieces) model.mockResolvedValueOnce({ data: { hook, frames: [{ scene: 'a street', overlay }, { scene: 'a car', overlay }], caption: `${hook}\n\nMore of it.`, hashtags: [] }, sources: [] } as never);
    return model;
  };
  const draft = (feedback: string[], more: Partial<Parameters<typeof draftPost>[0]> = {}) =>
    draftPost({
      employee: { id: 'w', name: 'Qalam', role: 'content-writer', title: 'Writer', instructions: '' } as Employee,
      settings: DEFAULT_SETTINGS, format: 'post', angle: 'fares', plan: null, facts: {}, research: null, seo: null, recentHooks: ['The same old line'], feedback, ...more,
    });

  it('outlives the second pass of the checks', async () => {
    const model = answers({ hook: 'The same old line', overlay: 'x' }, { hook: 'Something fresh', overlay: 'y' });
    const { script } = await draft(['on screen:\n1. Pehli line\n2. Dusri line']);
    expect(model).toHaveBeenCalledTimes(2);
    expect(script.hook).toBe('Something fresh');
    expect(script.frames.map((f) => f.overlay)).toEqual(['Pehli line', 'Dusri line']);
  });

  it('is put into the version they saw, and no check sends it back', async () => {
    const model = answers({ hook: 'The same old line', overlay: 'x' });
    const current = { script: { hook: 'Before', hookVariants: [], frames: [{ scene: 'a gate', overlay: 'Subah' }], voiceover: '', cta: 'Order now', rationale: '', viralHook: '' }, caption: 'Before, and more' };
    expect((await draft(['Make the first line exactly: The same old line'], { current })).script.hook).toBe('The same old line');
    expect(model).toHaveBeenCalledTimes(1);
    expect(model.mock.calls[0][0].prompt).toMatch(/LOOKING AT\..*\n.*"hook":"Before".*"scene":"a gate".*"cta":"Order now".*"caption":"Before, and more"/);
  });
});
