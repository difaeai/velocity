/**
 * A person's own reel goes out at the minute they booked — not at the desk's
 * hour, and never early. Reaching the claim is the sign it was let through:
 * nothing is connected here, so a due piece fails and a held one is untouched.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Vision and the model judge both call out, and neither is reachable from a
// test. What they refuse is tested in social/__tests__/safety.test.ts.
vi.mock('../safety', async (load) => ({
  ...(await load<typeof import('../safety')>()),
  assertTextSafe: async () => undefined,
  assertSocialPostTextSafe: async () => undefined,
  inspectImage: async () => undefined,
  inspectVideo: async () => undefined,
}));

import { dayKey } from '../../analytics';
import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { captionFor } from '../manager';
import { adminReviewSocialPost, claimForPublish, goesOutAtMs, ownReelId, postSafetyFingerprint, socialPublishSweep } from '../pipeline';
import { SAFETY_POLICY_VERSION } from '../safety';
import type { SocialPost } from '../types';

const video = { kind: 'video', provider: 'manual', storagePath: 'social/x/video.mp4', url: 'https://storage.example/v.mp4', urlExpiresAtMs: Date.now() + 86_400_000, slide: 1, alt: '' };

const seed = (id: string, publishAtMs: number, media: unknown[] = [video]) => {
  const post = {
    id,
    date: dayKey(publishAtMs),
    format: 'reel',
    status: 'ready',
    script: null,
    caption: 'Sasti ride',
    media,
    targets: ['facebook', 'threads', 'youtube'],
    results: {},
    approvedBy: 'owner-uid',
    publishQueuedAtMs: Date.now() - 3 * 86_400_000,
    publishAtMs,
    scheduled: true,
  };
  return db().doc(`socialPosts/${id}`).set({
    ...post,
    safety: {
      status: 'approved',
      policyVersion: SAFETY_POLICY_VERSION,
      fingerprint: postSafetyFingerprint(post as never),
      reviewedAtMs: 1,
    },
  });
};

describe('a reel booked for its own minute', () => {
  beforeEach(clearFirestore);

  it('uses its own minute, and the desk hour only without one', () => {
    const at = Date.parse('2026-12-24T14:30:00+05:00');
    expect(goesOutAtMs({ date: '2026-12-24', publishAtMs: at }, 10)).toBe(at);
    expect(goesOutAtMs({ date: '2026-12-24' }, 10)).toBe(Date.parse('2026-12-24T10:00:00+05:00'));
  });

  it('names the slot in Pakistan time, so ten a day never share an id', () => {
    expect(ownReelId(Date.parse('2026-12-24T23:30:00+05:00'))).toBe('2026-12-24-own-2330');
    expect(ownReelId(Date.parse('2026-12-25T00:10:00+05:00'))).toBe('2026-12-25-own-0010');
  });

  it('sends the one whose minute has come and holds the later one', async () => {
    await seed('due', Date.now() - 60_000);
    await seed('later', Date.now() + 10 * 60_000);

    await socialPublishSweep.run({} as never);

    const due = (await db().doc('socialPosts/due').get()).data()!;
    expect(due.status).toBe('awaiting_approval');
    expect(due.error).toMatch(/unreviewed video uploads/i);
    const later = (await db().doc('socialPosts/later').get()).data()!;
    expect(later.status).toBe('ready');
    expect(later.results).toEqual({});
  });

  it('goes out with the words the person approved, on every network', async () => {
    const approve = async (id: string, caption: string) => {
      const request = { data: { postId: id, approve: true, caption }, auth: { uid: 'owner', token: { role: 'admin' } } };
      await (adminReviewSocialPost as unknown as { run: (r: unknown) => Promise<unknown> }).run(request);
      const post = (await db().doc(`socialPosts/${id}`).get()).data() as SocialPost;
      return { instagram: captionFor('instagram', post.caption, post.captions), facebook: captionFor('facebook', post.caption, post.captions), youtube: post.search?.youtube?.title };
    };
    // The words, not the film: approving a new caption changes the piece, which
    // re-opens its safety review, and a review downloads whatever media it
    // carries. These pieces carry none, so what is tested here is the wording.
    // That an upload is refused outright is the test below.
    const captions = { instagram: 'Sasti ride #islamabad', facebook: 'Sasti ride, har roz' };
    await seed('made', Date.now() + 10 * 60_000, []);
    await db().doc('socialPosts/made').update({ script: { hook: 'Sasti ride' }, captions, search: { youtube: { title: 'A cheap ride' } } });
    expect(await approve('made', 'Sasti ride')).toEqual({ ...captions, youtube: 'A cheap ride' });
    expect(await approve('made', 'Akelay kyun jana?')).toEqual({ instagram: 'Akelay kyun jana?', facebook: 'Akelay kyun jana?', youtube: 'A cheap ride' });
    // And the stamp is for the words as they now stand, or nothing would let it out.
    const made = (await db().doc('socialPosts/made').get()).data() as SocialPost;
    expect(made.safety).toMatchObject({ status: 'approved', fingerprint: postSafetyFingerprint(made) });
    // No per-network captions written: YouTube takes the caption's first line.
    await seed('own', Date.now() + 10 * 60_000, []);
    expect(await approve('own', 'Akelay kyun jana?\nSath jao')).toMatchObject({ instagram: 'Akelay kyun jana?\nSath jao', youtube: 'Akelay kyun jana?' });
  });

  it('refuses to publish a manually uploaded reel even if it has an approval stamp', async () => {
    await seed('due', Date.now() - 60_000);
    await expect(claimForPublish('due')).rejects.toMatchObject({ code: 'failed-precondition' });
  });
});
