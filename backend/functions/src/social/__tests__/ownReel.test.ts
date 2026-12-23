/**
 * A person's own reel goes out at the minute they booked — not at the desk's
 * hour, and never early. Reaching the claim is the sign it was let through:
 * nothing is connected here, so a due piece fails and a held one is untouched.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { dayKey } from '../../analytics';
import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { claimForPublish, goesOutAtMs, ownReelId, socialPublishSweep } from '../pipeline';

const video = { kind: 'video', provider: 'manual', storagePath: 'social/x/video.mp4', url: 'https://storage.example/v.mp4', urlExpiresAtMs: Date.now() + 86_400_000, slide: 1, alt: '' };

const seed = (id: string, publishAtMs: number) =>
  db().doc(`socialPosts/${id}`).set({
    id,
    date: dayKey(publishAtMs),
    format: 'reel',
    status: 'ready',
    script: null,
    caption: 'Sasti ride',
    media: [video],
    targets: ['facebook', 'threads', 'youtube'],
    results: {},
    approvedBy: 'owner-uid',
    publishQueuedAtMs: Date.now() - 3 * 86_400_000,
    publishAtMs,
    scheduled: true,
  });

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

    expect((await db().doc('socialPosts/due').get()).get('status')).toBe('failed');
    const later = (await db().doc('socialPosts/later').get()).data()!;
    expect(later.status).toBe('ready');
    expect(later.results).toEqual({});
  });

  it('carries the booking person’s approval to YouTube', async () => {
    await seed('due', Date.now() - 60_000);
    expect((await claimForPublish('due')).targets).toEqual(['facebook', 'threads', 'youtube']);
  });
});
