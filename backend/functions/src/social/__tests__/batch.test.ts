/**
 * The calendar is made in batches: thirty days in one go, then nothing but
 * posting until it runs low. The owner watched the AI being called every day
 * once the month was already made — a rolling window made one new day every
 * day — and asked for exactly this instead.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Vision and the model judge both call out, and neither is reachable from a
// test. What they refuse is tested in social/__tests__/safety.test.ts.
vi.mock('../safety', async (load) => ({
  ...(await load<typeof import('../safety')>()),
  assertTextSafe: async () => undefined,
  assertSocialPostTextSafe: async () => undefined,
  inspectImage: async () => undefined,
  inspectVideo: async () => undefined,
}));

import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { BATCH_SHARE, resetAiCache } from '../../ai/config';
import { startTerms } from '../../studio/plans';
import { seedTeam } from '../employees';
import { batchStep, dayPieces, REFILL_DAYS, socialDailyContent } from '../pipeline';
import type { PlannedSlot } from '../strategy';
import { inWorkspace } from '../workspace';

const slot = (format: PlannedSlot['format']): PlannedSlot => ({ format, topic: 't', hook: '', pillar: 'p' });

describe('batchStep', () => {
  it('starts a batch of the next thirty days when nothing is made yet', () => {
    expect(batchStep({ today: '2026-10-27', until: null, filling: null, makeAheadDays: 30 })).toEqual({ fill: '2026-11-26' });
  });

  it('makes nothing while the made calendar still has days to post — only posting', () => {
    for (const until of ['2026-11-26', '2026-11-10', '2026-10-30']) {
      expect(batchStep({ today: '2026-10-27', until, filling: null, makeAheadDays: 30 })).toEqual({ fill: null });
    }
  });

  it('starts the next batch once the calendar runs low, from today', () => {
    const lowOn = (days: number) => new Date(Date.parse('2026-11-26T12:00:00Z') - days * 86_400_000).toISOString().slice(0, 10);
    // REFILL_DAYS before the end and closer.
    expect(batchStep({ today: lowOn(REFILL_DAYS - 1), until: '2026-11-26', filling: null, makeAheadDays: 30 }).fill).not.toBeNull();
    expect(batchStep({ today: lowOn(REFILL_DAYS), until: '2026-11-26', filling: null, makeAheadDays: 30 }).fill).toBeNull();
    // A calendar that ran out altogether.
    expect(batchStep({ today: '2026-12-01', until: '2026-11-26', filling: null, makeAheadDays: 30 })).toEqual({ fill: '2026-12-31' });
  });

  it('keeps filling a batch in progress to its end, whatever is made so far', () => {
    expect(batchStep({ today: '2026-10-28', until: '2026-11-26', filling: '2026-11-26', makeAheadDays: 30 })).toEqual({
      fill: '2026-11-26',
    });
  });
});

describe('dayPieces', () => {
  it('is the day’s planned pieces and its story', () => {
    expect(dayPieces([slot('reel')], 1, true).map((p) => p.format)).toEqual(['reel', 'story']);
  });

  it('never makes a second story on a day the plan already gave one', () => {
    expect(dayPieces([slot('story')], 1, true).map((p) => p.format)).toEqual(['story']);
  });

  it('holds the plan to the pieces a day, and leaves the story out when it is off', () => {
    expect(dayPieces([slot('reel'), slot('post'), slot('carousel')], 2, false).map((p) => p.format)).toEqual(['reel', 'post']);
  });
});

describe('a capped month', () => {
  it('keeps a share back for the month’s replies and changes', () => {
    expect(BATCH_SHARE).toBeGreaterThan(0.5);
    expect(BATCH_SHARE).toBeLessThan(1);
  });
});

/**
 * The hourly job itself, through a whole trial. The model is refused on purpose: a piece that fails keeps its
 * place on the calendar, so what is counted is every piece the job set out to make.
 */
describe('on the $1 trial day', () => {
  const HOUR = 3_600_000;
  /** 25 December 2026, two in the afternoon in Pakistan. */
  const START = Date.UTC(2026, 11, 25, 9);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: START });
    resetAiCache();
    await clearFirestore();
    vi.stubEnv('GEMINI_KEY_RESEARCH', 'test-key');
    vi.stubEnv('FREE_MODEL_KEY', '');
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    vi.stubGlobal('fetch', async () => new Response('{"error":{"message":"refused"}}', { status: 400 }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    resetAiCache();
  });

  it('makes the first three days and waits, then goes on to thirty the hour after a plan is paid for', async () => {
    const shop = db().doc('workspaces/shop');
    await shop.set({
      name: 'Shop',
      ownerUid: 'u1',
      plan: 'content',
      ...startTerms({ plan: 'content', billing: 'month', paymentId: 'p1', atMs: START, trial: true }, START),
      createdAtMs: START,
      brand: { name: 'Shop', what: 'things', audience: 'people', market: 'Lahore', language: 'English', differences: '', website: '' },
    });
    const settings = shop.collection('system').doc('socialAutomation');
    await settings.set({ enabled: true, makeAheadDays: 30, formats: ['post'] });
    await inWorkspace('shop', () => seedTeam('u1'));

    const hour = async (h: number) => {
      vi.setSystemTime(START + h * HOUR);
      await socialDailyContent.run({} as never);
    };
    const made = async () => (await shop.collection('socialPosts').get()).docs.map((d) => d.id);
    const piecesOf = (days: number[]) => days.flatMap((d) => [`2026-12-${d}-post`, `2026-12-${d}-story`]);

    // Through the afternoon, past midnight (11) and at the desk's own hour (20), to the last hour of the day.
    for (const h of [1, 2, 3, 4, 11, 20, 23]) await hour(h);
    expect(await made()).toEqual(piecesOf([26, 27, 28]));

    await shop.update({ paidUntilMs: START + 720 * HOUR, accessUntilMs: START + 720 * HOUR });
    await hour(24);
    expect(await made()).toEqual(piecesOf([26, 27, 28, 29]));
    expect((await settings.get()).get('batchUntil')).toBe('2027-01-24');
  });
});
