/**
 * What the desk learns from watching viral reels has to be measured, not felt.
 *
 * The things worth being sure of: the length it edits to is the middle of what
 * it watched rather than the average (one three-minute outlier must not stretch
 * every reel), the caption look is only claimed once enough reels agree, the
 * roll-up says nothing at all when nothing has been watched, and the search
 * words come from our own subject rather than from the brand's name.
 */
import { describe, expect, it, vi } from 'vitest';

import { isoSeconds } from '../platforms';
import { clearFirestore } from '../../travelMate/__tests__/helpers';
import { watchReference } from '../reference';
import { EMPTY_STYLE, learn, median, researchStudyViral, studyQuery, studyRef, studyViral, viralBlock, type ViralStudy } from '../viralStudy';
import { EMPTY_BRIEF, type SocialSettings } from '../types';

vi.mock('../reference', async (original) => ({ ...(await original<typeof import('../reference')>()), watchReference: vi.fn() }));

const beats = (n: number, onScreen: boolean) =>
  Array.from({ length: n }, (_, i) => ({ at: `${i}s`, what: `beat ${i}`, onScreen: onScreen ? `LINE ${i}` : '' }));

const study = (over: Partial<ViralStudy> & { seconds: number }): ViralStudy => ({
  atMs: 1_700_000_000_000,
  videoId: 'abc12345678',
  url: 'https://www.youtube.com/watch?v=abc12345678',
  title: 'a reel',
  channel: 'somebody',
  views: 100_000,
  likes: 1_000,
  publishedAtMs: 1_699_000_000_000,
  ...over,
  read: {
    atMs: 1_700_000_000_000,
    source: 'https://www.youtube.com/watch?v=abc12345678',
    summary: 'a reel',
    hook: 'The first three seconds',
    beats: beats(5, true),
    seconds: over.seconds,
    pacing: 'fast cuts every second',
    look: 'handheld',
    sound: 'voice over music',
    whyItWorks: ['it is short'],
    market: '',
    ourVersion: '',
    dontCopy: ['their footage'],
    sources: [],
    ...(over.read ?? {}),
  },
});

const settings = (about: string): SocialSettings =>
  ({ brief: { ...EMPTY_BRIEF, about } }) as unknown as SocialSettings;

describe('median', () => {
  it('takes the middle value, so one long outlier does not move it', () => {
    expect(median([14, 18, 22, 25, 180])).toBe(22);
  });

  it('averages the middle pair of an even count', () => {
    expect(median([10, 20, 30, 40])).toBe(25);
  });

  it('is null when there is nothing usable to measure', () => {
    expect(median([])).toBeNull();
    expect(median([0, -3, Number.NaN])).toBeNull();
  });
});

describe('learn', () => {
  it('says nothing at all before anything has been watched', () => {
    expect(learn([])).toEqual(EMPTY_STYLE);
  });

  it('edits to the middle length and beat count of what it watched', () => {
    const style = learn([study({ seconds: 15 }), study({ seconds: 21, videoId: 'b' }), study({ seconds: 45, videoId: 'c' })]);
    expect(style.studied).toBe(3);
    expect(style.seconds).toBe(21);
    expect(style.beats).toBe(5);
  });

  it('claims no caption look from fewer than three reels', () => {
    const style = learn([study({ seconds: 20 }), study({ seconds: 20, videoId: 'b' })]);
    expect(style.captionStyle).toBeNull();
    expect(style.withOnScreenText).toBe(2);
  });

  it('captions word by word when nearly all of them keep words on screen', () => {
    const style = learn([
      study({ seconds: 20 }),
      study({ seconds: 20, videoId: 'b' }),
      study({ seconds: 20, videoId: 'c' }),
      study({ seconds: 20, videoId: 'd' }),
    ]);
    expect(style.captionStyle).toBe('kinetic');
  });

  it('falls back to subtitles when only some of them do', () => {
    const bare = { read: { beats: beats(5, false) } } as Partial<ViralStudy>;
    const style = learn([
      study({ seconds: 20 }),
      study({ seconds: 20, videoId: 'b' }),
      study({ seconds: 20, videoId: 'c', ...bare }),
      study({ seconds: 20, videoId: 'd', ...bare }),
    ]);
    expect(style.withOnScreenText).toBe(2);
    expect(style.captionStyle).toBe('subtitle');
  });

  it('leaves the look to the desk when hardly any of them write on screen', () => {
    const bare = { read: { beats: beats(4, false) } } as Partial<ViralStudy>;
    const style = learn([
      study({ seconds: 20, ...bare }),
      study({ seconds: 20, videoId: 'b', ...bare }),
      study({ seconds: 20, videoId: 'c', ...bare }),
    ]);
    expect(style.captionStyle).toBeNull();
  });

  it('carries each hook with the views it earned, newest first', () => {
    const style = learn([
      study({ seconds: 20, atMs: 1, views: 10, read: { hook: 'older' } as ViralStudy['read'] }),
      study({ seconds: 20, videoId: 'b', atMs: 99, views: 500_000, read: { hook: 'newer' } as ViralStudy['read'] }),
    ]);
    expect(style.hooks.map((h) => h.hook)).toEqual(['newer', 'older']);
    expect(style.hooks[0].views).toBe(500_000);
  });

  it('pools what must never be reused, without repeating it', () => {
    const style = learn([study({ seconds: 20 }), study({ seconds: 20, videoId: 'b' })]);
    expect(style.dontCopy).toEqual(['their footage']);
  });
});

describe('a video the owner hands over', () => {
  it('is never swapped for others when it cannot be watched', async () => {
    const run = (researchStudyViral as unknown as { run: (r: object) => Promise<unknown> }).run;
    const links = ['https://www.instagram.com/reel/abc/'];
    await expect(run({ data: { links }, auth: { uid: 'owner', token: { role: 'admin' } } })).rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('is watched from the copy Chrome made of it, on any site, and the copy is not kept', async () => {
    await clearFirestore();
    const url = 'https://www.instagram.com/reel/abc/';
    const clip = Buffer.from('1a45dfa3', 'hex');
    // A feed shows the next video at the same address: the second copy is watched as well.
    for (const summary of ['A cobbler', 'A tailor']) {
      vi.mocked(watchReference).mockResolvedValueOnce({ ...study({ seconds: 20 }).read, source: url, summary });
      expect(await studyViral({ settings: settings('shoes'), links: [url], clip })).toMatchObject({ watched: 1 });
      expect(vi.mocked(watchReference).mock.lastCall![0]).toMatchObject({ file: { bytes: clip, name: url } });
    }
    const kept = await studyRef().get();
    expect(kept.docs.map((d) => [d.get('url'), d.get('read.summary')])).toEqual([[url, 'A tailor']]);
    expect(JSON.stringify(kept.docs[0].data())).not.toContain('Buffer');
  });

  it('says that nothing was learned when it could not be watched', async () => {
    await clearFirestore();
    vi.mocked(watchReference).mockRejectedValueOnce(new Error('429: You exceeded your current quota, please check your plan'));
    const { ok, watched, note } = await studyViral({ settings: settings('shoes'), links: ['https://youtu.be/abc12345678'] });
    expect(ok).toBe(false);
    expect(watched).toBe(0);
    expect(note).toMatch(/nothing was learned from it.*over its limit/);
    expect(note).not.toContain('plan');
  });

  it('is the newest lesson again when it was studied before', async () => {
    await clearFirestore();
    await studyRef().doc('abc12345678').set(study({ seconds: 20 }));
    const before = Date.now();
    expect(await studyViral({ settings: settings('shoes'), links: ['https://youtu.be/abc12345678'] })).toMatchObject({ ok: true, watched: 0 });
    expect((await studyRef().doc('abc12345678').get()).get('atMs')).toBeGreaterThanOrEqual(before);
  });

  it('is told without views nobody counted', () => {
    expect(viralBlock(learn([study({ seconds: 20, views: 0 })]))).not.toContain('views)');
    expect(viralBlock(learn([study({ seconds: 20 })]))).toContain('(100,000 views)');
  });
});

describe('studyQuery', () => {
  it('searches our own subject, not the filler words around it', () => {
    expect(studyQuery(settings('Velocity Rides is a ride-hailing app in Pakistan for daily commuters'))).toBe(
      'velocity rides ride-hailing pakistan daily commuters Pakistan',
    );
  });

  it('falls back to the market alone when nothing has been written about us', () => {
    expect(studyQuery(settings(''))).toBe('Pakistan');
  });
});

describe('isoSeconds', () => {
  it('reads YouTube durations', () => {
    expect(isoSeconds('PT47S')).toBe(47);
    expect(isoSeconds('PT1M3S')).toBe(63);
    expect(isoSeconds('PT1H2M3S')).toBe(3723);
  });

  it('is zero for anything it cannot read, so the reel is dropped rather than guessed at', () => {
    expect(isoSeconds('')).toBe(0);
    expect(isoSeconds('3 minutes')).toBe(0);
  });
});
