/**
 * What a customer asks for is let in five hours at a time, a credit carries on
 * where that ends, and however much they ask, the calendar keeps its own month.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { inWorkspace } from '../../social/workspace';
import { PLANS, type PlanId } from '../../studio/plans';
import { askedMonth, calendarSafe, monthKey, noteSpend, overBudget, paceAllows, resetAiCache, usageId, warmAi } from '../config';
import { WINDOW_MS, fitsAtMs, letIn, sessionNow, sessionOf, windowUsd } from '../fiveHours';
import { recordAi } from '../usage';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 1 January 2027, midnight in Pakistan: a month of 31 days. */
const JAN = Date.UTC(2026, 11, 31, 19);

describe('what five hours hold', () => {
  it('is a busy afternoon at most, and shrinks before the month runs out', () => {
    // $2 a month: at most $0.12 at once, from the first day on.
    expect(windowUsd(2, 0, JAN)).toBeCloseTo(0.12, 6);
    // Day 11, and everything that is open by then is used: a small window, not none.
    expect(windowUsd(2, 1, JAN + 10 * DAY)).toBeCloseTo(0.016, 6);
    // The last cents of the month, and then nothing.
    expect(windowUsd(2, 1.99, JAN + 30 * DAY)).toBeCloseTo(0.01, 6);
    expect(windowUsd(2, 2.05, JAN + 30 * DAY)).toBe(0);
  });

  it('says when a big job fits again: later than a small one, and at the latest on the 1st', () => {
    const at = JAN + 10 * DAY;
    expect(fitsAtMs(at, 2, 0.5, 0.03)).toBe(at);
    const later = fitsAtMs(at, 2, 0.9, 0.03);
    expect(later).toBeGreaterThan(at);
    expect(later).toBeLessThan(at + 2 * DAY);
    expect(monthKey(fitsAtMs(at, 2, 2, 0.03))).toBe('2027-02');
  });
});

describe('a whole month', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => {
    vi.useRealTimers();
    resetAiCache();
  });

  // Every hour of the day they ask for all that is let in, the most a person can do; the desk works beside them.
  it.each(['all', 'content'] as PlanId[])('of asking without a pause stops no day’s post on plan %s, and stays inside its AI', async (plan) => {
    vi.setSystemTime(JAN);
    await clearFirestore();
    await db().doc('workspaces/busy').set({ ownerUid: 'busy', plan });
    await warmAi('busy');
    let window = { endsAtMs: 0, leftUsd: 0 };
    let longestWait = 0;
    let lastAsk = JAN;
    for (let hour = 0; hour < 31 * 24; hour++) {
      const now = JAN + hour * HOUR;
      vi.setSystemTime(now);
      if (hour % 24 === 9) {
        expect(overBudget('busy'), `day ${hour / 24}`).toBe(false);
        expect(paceAllows('busy', now), `day ${hour / 24}`).toBe(true);
        // A dear day: more than any that was measured.
        noteSpend('busy', 0.07);
        for (let picture = 0; picture < 2 && calendarSafe(0.0336, 'busy', now); picture++) noteSpend('busy', 0.0336);
      }
      const { shareUsd, usedUsd } = askedMonth('busy', now);
      if (now >= window.endsAtMs) window = { endsAtMs: now + WINDOW_MS, leftUsd: windowUsd(shareUsd, usedUsd, now) };
      while (window.leftUsd >= 0.004 / 2) {
        window.leftUsd -= 0.004;
        noteSpend('busy', 0.004, true);
        longestWait = Math.max(longestWait, now - lastAsk);
        lastAsk = now;
      }
    }
    const { usedUsd, shareUsd } = askedMonth('busy');
    expect(usedUsd).toBeGreaterThan(shareUsd * 0.95);
    expect(usedUsd).toBeLessThan(shareUsd + 0.01);
    // Nobody is sent away for a week: she is back within half a day, even on the 31st.
    expect(longestWait).toBeLessThanOrEqual(12 * HOUR);
    expect(PLANS[plan].aiUsd).toBeLessThanOrEqual(5);
  });
});

describe('the door', () => {
  const month = async () => (await db().doc(`aiUsage/${usageId('shop')}`).get()).data() ?? {};
  const spend = async (usd: number, asked: Awaited<ReturnType<typeof letIn>>) => inWorkspace('shop', () => recordAi({ model: 'm', usd, what: 'test' }), asked);

  beforeEach(async () => {
    await clearFirestore();
    resetAiCache();
    await db().doc('workspaces/shop').set({ ownerUid: 'shop', plan: 'all', creditDays: 0, brand: {} });
    await warmAi('shop');
  });

  it('starts with the first thing asked, counts what it cost, and is fresh five hours later', async () => {
    const now = Date.now();
    expect(await sessionNow('shop')).toBeNull();
    const first = await letIn('shop', 0.002, now);
    expect(first).toMatchObject({ endsAtMs: now + WINDOW_MS });
    expect(sessionOf(first!)).toEqual({ usedPct: 0, endsAtMs: now + WINDOW_MS });
    await spend(first!.holdsUsd / 2, first);
    expect(first!.leftUsd).toBeCloseTo(first!.holdsUsd / 2, 6);
    expect(await sessionNow('shop', now + HOUR)).toEqual({ usedPct: 50, endsAtMs: now + WINDOW_MS });
    expect(await month()).toMatchObject({ usd: first!.holdsUsd / 2, askedUsd: first!.holdsUsd / 2 });

    await spend(first!.holdsUsd / 2, first);
    await expect(letIn('shop', 0.002, now + 2 * HOUR)).rejects.toMatchObject({
      code: 'resource-exhausted',
      message: expect.stringContaining('She can do it in 3 h, or now with credits'),
      details: { fitsAtMs: now + WINDOW_MS },
    });
    // The desk's own work is not held up by it, nor are the calls that only save, stop or approve.
    expect(overBudget('shop')).toBe(false);
    expect(await sessionNow('shop', now + WINDOW_MS)).toBeNull();
    expect(await letIn('shop', 0.002, now + WINDOW_MS)).toMatchObject({ endsAtMs: now + 2 * WINDOW_MS });
  });

  it('opens a credit when the five hours are used up, says so once, and keeps what is left of it', async () => {
    const now = Date.now();
    await db().doc('workspaces/shop').update({ creditDays: 2 });
    const first = await letIn('shop', 0.002, now);
    await spend(first!.leftUsd, first);
    const second = await letIn('shop', 0.002, now + HOUR);
    expect(second).toMatchObject({ creditsLeft: 1, endsAtMs: now + WINDOW_MS });
    expect(second!.leftUsd).toBeCloseTo(0.2, 6);
    expect((await db().doc('workspaces/shop').get()).get('creditDays')).toBe(1);
    expect(await month()).toMatchObject({ extraUsd: 0.2, askedExtraUsd: 0.2, creditDays: 1 });
    expect((await db().collection('workspaces/shop/creditLog').get()).docs.map((d) => d.data())).toMatchObject([{ days: -1, usd: -1, why: 'asked' }]);

    await spend(0.05, second);
    expect(sessionOf((await letIn('shop', 0.002, now + HOUR))!)).not.toHaveProperty('creditsLeft');
    // Five hours later: a new window of the plan, and the $0.15 of the credit on top. The last credit stays.
    const third = await letIn('shop', 0.002, now + WINDOW_MS);
    expect(third!.leftUsd).toBeCloseTo(windowUsd(2, first!.holdsUsd, now + WINDOW_MS) + 0.15, 6);
    expect((await db().doc('workspaces/shop').get()).get('creditDays')).toBe(1);
  });

  it('counts nobody on Velocity’s own desk, and nobody an admin has uncapped', async () => {
    expect(await letIn('velocity', 0.06)).toBeUndefined();
    await db().doc('adminConfig/aiKeys').set({ budgets: { perWorkspace: { shop: 0 } } });
    resetAiCache();
    await warmAi('shop');
    expect(await letIn('shop', 0.06)).toBeUndefined();
  });
});
