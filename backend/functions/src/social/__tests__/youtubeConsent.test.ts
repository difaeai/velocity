/**
 * Nothing reaches YouTube that a person did not approve for that piece.
 *
 * The YouTube API Services Developer Policies (III.C.3, III.E.3.d, III.I)
 * require prior specific and express consent for every upload and every comment
 * posted to a user's channel, and leave them final control over what lands
 * there. A desk on autopilot is exactly what that forbids, so "post everything
 * automatically" and "send those replies without me reading them" both stop at
 * YouTube — and nowhere else, because the other networks are not under these
 * rules and the owner chose autopilot for them deliberately.
 *
 * Google raised this on 2026-11-29, having read the homepage and our privacy
 * policy against each other.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { claimForPublish, needsExpressApproval } from '../pipeline';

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

const seed = (over: Record<string, unknown> = {}) =>
  db()
    .doc(`socialPosts/${ID}`)
    .set({
      id: ID,
      date: '2026-11-30',
      format: 'reel',
      status: 'ready',
      targets: ['youtube', 'facebook', 'instagram'],
      results: {},
      media: [image],
      approvedBy: null,
      ...over,
    });

describe('needsExpressApproval', () => {
  it('holds a piece bound for YouTube', () => {
    expect(needsExpressApproval(['youtube'])).toBe(true);
    expect(needsExpressApproval(['facebook', 'youtube'])).toBe(true);
  });

  it('leaves every other piece alone', () => {
    expect(needsExpressApproval(['facebook', 'instagram', 'tiktok'])).toBe(false);
    expect(needsExpressApproval([])).toBe(false);
    expect(needsExpressApproval(null)).toBe(false);
    expect(needsExpressApproval(undefined)).toBe(false);
  });
});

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

  it('asked for YouTube explicitly, it still needs the approval', async () => {
    await seed({ approvedBy: 'auto' });

    await expect(claimForPublish(ID, ['youtube'])).rejects.toMatchObject({ code: 'failed-precondition' });
  });
});
