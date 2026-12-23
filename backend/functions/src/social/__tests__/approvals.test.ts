import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The gate decides whether a paying customer can connect a platform at all, so
 * the two rules that matter are pinned here: a flag nobody has written must
 * leave the connector open (deploying this file cannot take away a connector
 * that works today), and Velocity's own desk is never held back.
 */
const { stored, house } = vi.hoisted(() => ({ stored: new Map<string, unknown>(), house: { is: false } }));

vi.mock('../../lib/firebase', () => ({
  db: {
    doc: () => ({
      get: async () => ({ get: (key: string) => stored.get(key) }),
      set: async (value: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(value)) stored.set(k, v);
      },
    }),
  },
}));
vi.mock('../scope', () => ({ isHouse: () => house.is }));

const { assertLive, liveNow, setLive } = await import('../approvals');

beforeEach(() => {
  stored.clear();
  house.is = false;
});

describe('letting a customer at a connector', () => {
  it('leaves a connector nobody has ruled on open', async () => {
    await expect(assertLive('tiktok')).resolves.toBeUndefined();
    expect((await liveNow()).tiktok).toBe(true);
  });

  it('refuses one that is waiting on a review, and says nothing is needed from them', async () => {
    await setLive('instagram', false, 'admin1');
    await expect(assertLive('instagram')).rejects.toThrow(/Instagram has not finished its review/);
    await expect(assertLive('instagram')).rejects.toThrow(/Nothing is needed from you/);
    expect((await liveNow()).instagram).toBe(false);
  });

  it('never holds back Velocity’s own desk — that is how a reviewer is shown it working', async () => {
    await setLive('instagram', false, 'admin1');
    house.is = true;
    await expect(assertLive('instagram')).resolves.toBeUndefined();
  });

  it('opens it again on the day the review clears', async () => {
    await setLive('threads', false, 'admin1');
    await expect(assertLive('threads')).rejects.toThrow();
    await setLive('threads', true, 'admin1');
    await expect(assertLive('threads')).resolves.toBeUndefined();
    expect((await liveNow()).threads).toBe(true);
  });

  it('blocking one connector leaves the rest alone', async () => {
    await setLive('google-ads', false, 'admin1');
    const live = await liveNow();
    expect(live['google-ads']).toBe(false);
    expect(live.linkedin).toBe(true);
    expect(live['linkedin-ads']).toBe(true);
    expect(Object.values(live).filter((v) => v === false)).toHaveLength(1);
  });
});
