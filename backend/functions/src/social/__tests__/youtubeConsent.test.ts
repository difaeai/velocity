/**
 * Nothing reaches YouTube that a person did not approve for that piece.
 *
 * The YouTube API Services Developer Policies (III.C.3, III.E.3.d, III.I)
 * require prior specific and express consent for every upload and every comment
 * posted to a user's channel, and leave them final control over what lands
 * there. A desk on autopilot is exactly what that forbids, so "post everything
 * automatically" and "send those replies without me reading them" both stop at
 * YouTube — and nowhere else, because the other networks are not under these
 * rules and the owner chose autopilot for them deliberately. A piece on
 * autopilot still reaches the others and lands as `partial`; pressing Approve
 * afterwards is the consent, and carries it to YouTube.
 *
 * Google raised this on 2026-11-29, having read the homepage and our privacy
 * policy against each other.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { claimForPublish, postSafetyFingerprint } from '../pipeline';
import { SAFETY_POLICY_VERSION } from '../safety';

const ID = '2026-11-30-reel';

const image = {
  kind: 'image',
  provider: 'velocity-render',
  model: null,
  jobId: null,
  storagePath: `social/${ID}/slide-1.jpg`,
  url: 'https://storage.example/slide-1.jpg',
  urlExpiresAtMs: 0,
  durationSec: null,
  aspect: '4:5',
  slide: 1,
  alt: '',
};

const seed = (over: Record<string, unknown> = {}) => {
  const post: Record<string, unknown> = {
      id: ID,
      date: '2026-11-30',
      format: 'reel',
      status: 'ready',
      targets: ['youtube', 'facebook', 'instagram'],
      results: {},
      media: [image],
      approvedBy: null,
      ...over,
  };
  post.safety = {
    status: 'approved',
    policyVersion: SAFETY_POLICY_VERSION,
    fingerprint: postSafetyFingerprint(post as never),
    reviewedAtMs: 1,
  };
  return db().doc(`socialPosts/${ID}`).set(post);
};

describe('claimForPublish, the last gate before anything leaves', () => {
  beforeEach(clearFirestore);

  it('will not post to YouTube on an approval nobody gave', async () => {
    await seed({ approvedBy: 'auto' });

    const { targets } = await claimForPublish(ID);

    expect(targets).not.toContain('youtube');
    expect(targets).toEqual(expect.arrayContaining(['facebook', 'instagram']));
  });

  it('posts to YouTube once a person has approved that piece', async () => {
    await seed({ approvedBy: 'uid-of-whoever-pressed-approve' });

    const { targets } = await claimForPublish(ID);

    expect(targets).toContain('youtube');
  });

  it('refuses outright when YouTube was the only target and nobody approved it', async () => {
    await seed({ targets: ['youtube'], approvedBy: 'auto' });

    await expect(claimForPublish(ID)).rejects.toMatchObject({ code: 'failed-precondition' });
    // Still waiting, not lost: a person can approve it afterwards.
    expect((await db().doc(`socialPosts/${ID}`).get()).get('status')).toBe('ready');
  });

  it('carries a piece the desk already posted elsewhere to YouTube, once approved', async () => {
    // What a desk on autopilot leaves behind: live on the others, `partial`,
    // YouTube still to go.
    await seed({
      status: 'partial',
      approvedBy: 'uid-of-whoever-pressed-approve',
      results: {
        facebook: { ok: true, id: '1789', url: 'https://facebook.com/p/x', error: null, atMs: 1 },
        instagram: { ok: true, id: '4242', url: 'https://instagram.com/p/y', error: null, atMs: 1 },
      },
    });

    const { targets } = await claimForPublish(ID);

    // Only the one still owed — never a second copy on a network that has it.
    expect(targets).toEqual(['youtube']);
  });

  it('asked for YouTube explicitly, it still needs the approval', async () => {
    await seed({ approvedBy: 'auto' });

    await expect(claimForPublish(ID, ['youtube'])).rejects.toMatchObject({ code: 'failed-precondition' });
  });
});
