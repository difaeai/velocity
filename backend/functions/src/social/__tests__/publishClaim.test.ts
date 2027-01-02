/**
 * The one property publishing must never lose: a piece is never posted twice.
 *
 * Three things can try to post the same piece at once — a double-click, the
 * approve call, and the five-minute sweep — and "Post again" after a partial
 * failure is pressed on purpose. `claimForPublish` decides, inside one
 * transaction on the document as it is at that instant, whether this caller
 * may post and to which networks. Against the emulator, because the property
 * lives in the transaction.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import * as admin from 'firebase-admin';

import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { claimForPublish, needsMedia, postSafetyFingerprint, socialPublishSweep } from '../pipeline';
import { SAFETY_POLICY_VERSION } from '../safety';

const ID = '2026-10-21-post';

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

const ok = { ok: true, id: '1789', url: 'https://www.instagram.com/p/x', error: null, atMs: 1 };

async function seed(over: Record<string, unknown> = {}) {
  const post: Record<string, unknown> = {
    id: ID,
    date: '2026-10-21',
    format: 'post',
    status: 'ready',
    targets: ['instagram', 'facebook'],
    results: {},
    media: [image],
    ...over,
  };
  if (!Object.prototype.hasOwnProperty.call(over, 'safety')) {
    post.safety = {
      status: 'approved',
      policyVersion: SAFETY_POLICY_VERSION,
      fingerprint: postSafetyFingerprint(post as never),
      reviewedAtMs: 1,
    };
  }
  await db().doc(`socialPosts/${ID}`).set(post);
}

const status = async () => (await db().doc(`socialPosts/${ID}`).get()).get('status') as string;

describe('claimForPublish', () => {
  beforeEach(clearFirestore);

  it('takes the piece and names every network it still has to reach', async () => {
    await seed();
    const { targets } = await claimForPublish(ID);
    expect(targets).toEqual(['instagram', 'facebook']);
    expect(await status()).toBe('publishing');
  });

  it('sends out nothing the rules refuse, whoever wrote it', async () => {
    await seed({ caption: 'Eid sale', captions: { facebook: 'A nude picture of this actress' } });
    await expect(claimForPublish(ID)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(await status()).toBe('ready');
  });

  it('turns away a second publisher while the first is posting', async () => {
    await seed();
    await claimForPublish(ID);
    await expect(claimForPublish(ID)).rejects.toMatchObject({ code: 'already-exists' });
  });

  it('frees a claim whose function died', async () => {
    await seed({ status: 'publishing', publishingSinceMs: Date.now() - 60 * 60_000 });
    await expect(claimForPublish(ID)).resolves.toMatchObject({ targets: ['instagram', 'facebook'] });
  });

  it('skips a network that already has it, so "Post again" retries only the rest', async () => {
    await seed({ status: 'partial', results: { instagram: ok } });
    const { targets } = await claimForPublish(ID);
    expect(targets).toEqual(['facebook']);
  });

  it('refuses outright once it is live everywhere — the case that would double-post', async () => {
    await seed({ status: 'published', results: { instagram: ok, facebook: ok } });
    await expect(claimForPublish(ID)).rejects.toThrow(/already live everywhere/);
    expect(await status()).toBe('published');
  });

  it('writes nothing when there is nothing to post', async () => {
    await seed({ media: [] });
    await expect(claimForPublish(ID)).rejects.toThrow(/nothing to publish/);
    expect(await status()).toBe('ready');
  });

  it('knows an approved piece again in whatever order the database gives its fields back', () => {
    const post = { format: 'post', media: [image], captions: { facebook: 'f', instagram: 'i' }, script: { hook: 'h', cta: 'c', frames: ['a', 'b'] } };
    const again = { ...post, captions: { instagram: 'i', facebook: 'f' }, script: { frames: ['a', 'b'], cta: 'c', hook: 'h' } };
    const edited = { ...post, script: { ...post.script, frames: ['b', 'a'] } };
    expect(postSafetyFingerprint(again as never)).toBe(postSafetyFingerprint(post as never));
    expect(postSafetyFingerprint(edited as never)).not.toBe(postSafetyFingerprint(post as never));
  });

  it('refuses pieces without current approval under the safety policy', async () => {
    await seed({ safety: null });
    await expect(claimForPublish(ID)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(await status()).toBe('ready');
  });
});

describe('socialPublishSweep — a piece the team never finished', () => {
  beforeEach(clearFirestore);

  it('frees a piece stuck "being made" after its run died, and leaves a live run alone', async () => {
    const old = admin.firestore.Timestamp.fromMillis(Date.now() - 60 * 60_000);
    await db().doc('socialPosts/stuck').set({ id: 'stuck', status: 'rendering', script: { hook: 'h' }, updatedAt: old });
    await db().doc('socialPosts/fresh').set({ id: 'fresh', status: 'designing', updatedAt: admin.firestore.Timestamp.now() });

    await socialPublishSweep.run({} as never);

    const stuck = (await db().doc('socialPosts/stuck').get()).data()!;
    expect(stuck.status).toBe('failed');
    expect(stuck.error).toMatch(/ran out of time/);
    expect((await db().doc('socialPosts/fresh').get()).get('status')).toBe('designing');
  });
});

describe('needsMedia — what the sweep makes without anyone pressing a button', () => {
  const script = { hook: 'h' };

  it('wants the file a written piece is missing, and nothing for an unwritten one', () => {
    expect(needsMedia({ format: 'reel', script } as never)).toBe(true);
    expect(needsMedia({ format: 'reel' } as never)).toBe(false);
  });

  it('is satisfied only by the kind of file the format posts', () => {
    expect(needsMedia({ format: 'reel', script, media: [image] } as never)).toBe(true);
    expect(needsMedia({ format: 'post', script, media: [image] } as never)).toBe(false);
  });

  it('stops after three tries, so a render that keeps failing is not retried forever', () => {
    expect(needsMedia({ format: 'post', script, renderTries: 3 } as never)).toBe(false);
  });
});
