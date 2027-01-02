/** One refused clip makes way for another; the piece is not lost for it, and nothing refused is ever handed on as passed. */
import { HttpsError } from 'firebase-functions/v2/https';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { renderReel, inspectVideo } = vi.hoisted(() => ({ renderReel: vi.fn(), inspectVideo: vi.fn() }));
vi.mock('../reel', async (load) => ({ ...(await load<typeof import('../reel')>()), renderReel }));
vi.mock('../safety', async (load) => ({ ...(await load<typeof import('../safety')>()), inspectVideo }));

import { renderChecked } from '../footage';
import { planReel } from '../reel';

const plan = planReel({
  format: 'reel',
  script: {
    hook: 'Late again?',
    hookVariants: [],
    frames: ['Tap once', 'Pick a seat', 'Share the fare'].map((overlay) => ({ scene: overlay, overlay })),
    voiceover: '',
    cta: 'Book it tonight',
    rationale: '',
    viralHook: '',
  },
});
const clips = plan.beats.map((_, i) => `clip-${i}`);
const refusedAt = (second: number) => new HttpsError('permission-denied', 'no', { second });
const drawn = () => renderReel.mock.calls.map(([, opts]) => opts.localClips as string[]);
const draw = () => renderChecked(plan, { localClips: clips, localImages: ['picture'], music: 'track' });

beforeEach(() => {
  renderReel.mockReset().mockImplementation(async () => Buffer.from(`film ${renderReel.mock.calls.length}`));
  inspectVideo.mockReset().mockResolvedValue(undefined);
});

describe('renderChecked', () => {
  it('draws a clean reel once', async () => {
    expect(await draw()).toEqual({ bytes: Buffer.from('film 1'), clips, passed: true });
  });

  it('puts another clip where the refused one stood, and leaves the rest under their own words', async () => {
    const bad = 2;
    inspectVideo.mockRejectedValueOnce(refusedAt(plan.beats[bad].start + 0.5));
    const made = await draw();
    expect(made).toMatchObject({ bytes: Buffer.from('film 2'), passed: true });
    expect(made.clips).not.toContain(`clip-${bad}`);
    expect(made.clips.filter((c, i) => c !== clips[i])).toHaveLength(1);
    expect([made.clips[bad - 1], made.clips[bad + 1]]).not.toContain(made.clips[bad]);
    expect(renderReel.mock.calls[1][1]).toMatchObject({ music: 'track', localImages: ['picture'] });
  });

  it('stands on the picture when the second one is refused too', async () => {
    inspectVideo.mockRejectedValueOnce(refusedAt(1)).mockRejectedValueOnce(refusedAt(9));
    expect(await draw()).toMatchObject({ clips: [], passed: true });
    expect(drawn()).toHaveLength(3);
  });

  it('never says passed of a film that was refused, or that nobody could look at', async () => {
    inspectVideo.mockRejectedValue(refusedAt(1));
    expect(await draw()).toMatchObject({ clips: [], passed: false });
    expect(drawn()).toHaveLength(3);
    renderReel.mockClear();
    inspectVideo.mockRejectedValue(new HttpsError('unavailable', 'later'));
    expect(await draw()).toMatchObject({ clips, passed: false });
    expect(drawn()).toHaveLength(1);
  });
});
