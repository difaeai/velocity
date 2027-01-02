import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, clearFirestore } from '../../travelMate/__tests__/helpers';
import { publishTo } from '../../social/platforms';
import { storeVideo } from '../../social/video';
import { vexaViralRender, vexaViralReview, vexaViralCancel, vexaViralPreview, vexaViralInsights } from '../viral';

vi.mock('../../social/engine', async (orig) => ({
  ...(await orig<typeof import('../../social/engine')>()),
  generateJson: vi.fn(async () => ({
    data: {
      hook: 'Summer starts here',
      frames: [
        { scene: 'cotton fabric', overlay: 'A lighter weave' },
        { scene: 'summer dress', overlay: 'Made for summer' },
      ],
      caption: 'Discover the summer collection.',
      voiceover: '',
      cta: 'See our collection',
      rationale: 'Open with the fabric detail.',
    },
  })),
}));
vi.mock('../../social/footage', async (orig) => ({
  ...(await orig<typeof import('../../social/footage')>()),
  underlay: async () => ({ clips: [], music: null, voice: null, cleanup: async () => {} }),
}));
/** The look at the film is tested in `safetyRun.test.ts`; here only what becomes of its answer. */
const { inspectVideo } = vi.hoisted(() => ({ inspectVideo: vi.fn(async () => undefined) }));
vi.mock('../../social/safety', async (orig) => ({
  ...(await orig<typeof import('../../social/safety')>()),
  assertTextSafe: async () => undefined,
  inspectVideo,
}));
vi.mock('../../social/video', async (orig) => ({
  ...(await orig<typeof import('../../social/video')>()),
  storeVideo: vi.fn(async () => ({
    path: 'test/video.mp4',
    url: 'https://storage.example.test/video.mp4',
    expiresAtMs: Date.now() + 3600000,
  })),
}));
vi.mock('../../social/accounts', async (orig) => ({
  ...(await orig<typeof import('../../social/accounts')>()),
  loadCredentials: async (_platform: string, externalId: string) => ({ externalId, accessToken: 'test-only' }),
}));
vi.mock('../../social/platforms', async (orig) => ({
  ...(await orig<typeof import('../../social/platforms')>()),
  publishTo: vi.fn(async () => ({ id: 'media-123', url: 'https://www.instagram.com/reel/Result123/' })),
}));
const run = (fn: unknown, uid: string, data: object, token: object) =>
  (fn as { run: (r: unknown) => Promise<any> }).run({ data, auth: { uid, token } });
const ref = () => db().doc('studioUsers/customer/desks/shop/viralCampaigns/campaign-one');
const args = { uid: 'customer', wid: 'shop', campaign: 'campaign-one', variant: 'variant-one' };
const admin = { role: 'admin' };
beforeEach(async () => {
  vi.restoreAllMocks();
  await clearFirestore();
  vi.clearAllMocks();
});
/** One reel of a paid campaign, waiting to be drawn. */
async function queued() {
  await db()
    .doc('workspaces/shop')
    .set({ ownerUid: 'customer', brand: { name: 'Test collection', what: 'Summer clothing' } });
  const parent = ref(),
    variant = parent.collection('variants').doc(args.variant);
  const before = await variant.get();
  await parent.set({
    uid: 'customer',
    wid: 'shop',
    at: 1,
    brief: 'Our summer cotton collection',
    url: 'https://www.instagram.com/reel/Source123/',
    sandbox: false,
    results: { [args.variant]: { platform: 'instagram', name: 'Alternate profile', state: 'queued' } },
  });
  await variant.set({
    platform: 'instagram',
    name: 'Alternate profile',
    externalId: 'account-two',
    state: 'queued',
    index: 0,
    attempt: 1,
  });
  return { parent, variant, event: { data: { before, after: await variant.get() }, params: args } };
}
describe('Viral distribution', () => {
  it('keeps a reel the safety check refused out of the queue', async () => {
    const { variant, event } = await queued();
    inspectVideo.mockRejectedValueOnce(new Error('refused'));
    await (vexaViralRender as unknown as { run: (event: unknown) => Promise<void> }).run(event);
    expect((await variant.get()).get('state')).toBe('failed');
    expect(storeVideo).not.toHaveBeenCalled();
  }, 90000);
  it('renders a real MP4, previews the saved output, publishes once to the pinned profile, and reads reported reach', async () => {
    const { parent, variant, event } = await queued();
    await (vexaViralRender as unknown as { run: (event: unknown) => Promise<void> }).run(event);
    expect((await variant.get()).get('state')).toBe('ready');
    const mp4 = vi.mocked(storeVideo).mock.calls[0][1];
    expect(mp4.toString('ascii', 4, 8)).toBe('ftyp');
    expect(mp4.length).toBeGreaterThan(10000);
    await (vexaViralRender as unknown as { run: (event: unknown) => Promise<void> }).run(event);
    expect(storeVideo).toHaveBeenCalledTimes(1);
    expect(await run(vexaViralPreview, 'customer', args, { ws: 'shop' })).toMatchObject({
      url: 'https://storage.example.test/video.mp4',
    });
    expect(await run(vexaViralReview, 'admin', { ...args, action: 'preview' }, admin)).toMatchObject({
      caption: 'Discover the summer collection.',
    });
    await parent.update({ sandbox: true });
    await expect(run(vexaViralReview, 'admin', { ...args, action: 'publish' }, admin)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    await parent.update({ sandbox: false });
    await run(vexaViralReview, 'admin', { ...args, action: 'publish' }, admin);
    await expect(run(vexaViralReview, 'admin', { ...args, action: 'publish' }, admin)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(publishTo).toHaveBeenCalledTimes(1);
    expect(publishTo).toHaveBeenCalledWith(
      'instagram',
      expect.objectContaining({ externalId: 'account-two' }),
      expect.objectContaining({ format: 'reel' }),
    );
    await expect(run(vexaViralCancel, 'customer', { campaign: args.campaign }, { ws: 'shop' })).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ data: [{ name: 'reach', values: [{ value: 123 }] }] }),
    );
    expect(await run(vexaViralInsights, 'customer', args, { ws: 'shop' })).toMatchObject({ reach: 123 });
    expect((await parent.get()).get('results')[args.variant]).toMatchObject({ state: 'published', reach: 123 });
  }, 90000);
});
