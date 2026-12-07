/**
 * Velocity Ambassador Program — the targets and the pay (pure, no emulator).
 *
 * This decides whether a real person is paid PKR 20,000 or PKR 50,000, so every
 * rule the owner gave on 2026-12-07 is pinned here by name:
 *
 *   • 75 active users pays PKR 20,000 a month — the primary target;
 *   • 150 active users pays PKR 50,000 a month;
 *   • below 75 there is nothing: no salary, and no commission any more;
 *   • the rungs never add up — the salary is the best rung reached, once.
 */
import { describe, it, expect } from 'vitest';

import { DEFAULT_AMBASSADOR_SETTINGS as S, progress } from '../config';

describe('the owner’s ladder', () => {
  it('is 75 users for PKR 20,000 and 150 for PKR 50,000', () => {
    expect(S.tier1Users).toBe(75);
    expect(S.tier1SalaryPkr).toBe(20_000);
    expect(S.tier2Users).toBe(150);
    expect(S.tier2SalaryPkr).toBe(50_000);
  });

  it('counts down the way the dashboard reads: 74, 73, …', () => {
    expect(progress({ activeUsers: 1 }, S).usersRemaining).toBe(74);
    expect(progress({ activeUsers: 3 }, S).usersRemaining).toBe(72);
    // Past the first rung it counts down to the second one, not to nothing.
    expect(progress({ activeUsers: 75 }, S).usersRemaining).toBe(75);
    expect(progress({ activeUsers: 149 }, S).usersRemaining).toBe(1);
  });

  it('never counts below zero, or past the top rung', () => {
    const over = progress({ activeUsers: 400 }, S);
    expect(over.usersRemaining).toBe(0);
    expect(over.nextTargetUsers).toBe(null);
    expect(over.nextSalaryPkr).toBe(null);
    // A count derived from half-corrected documents must not show a minus.
    const under = progress({ activeUsers: -5 }, S);
    expect(under.activeUsers).toBe(0);
    expect(under.usersRemaining).toBe(75);
  });
});

describe('the salary', () => {
  it('pays nothing below the primary target', () => {
    const p = progress({ activeUsers: 74 }, S);
    expect(p.tier).toBe(0);
    expect(p.salaryPkr).toBe(0);
    expect(p.nextTargetUsers).toBe(75);
    expect(p.nextSalaryPkr).toBe(20_000);
  });

  it('pays 20,000 from exactly 75 active users', () => {
    const p = progress({ activeUsers: 75 }, S);
    expect(p.tier).toBe(1);
    expect(p.salaryPkr).toBe(20_000);
    expect(p.nextTargetUsers).toBe(150);
  });

  it('pays 50,000 from exactly 150, and not 70,000', () => {
    const p = progress({ activeUsers: 150 }, S);
    expect(p.tier).toBe(2);
    // The rungs replace each other. 20,000 + 50,000 is not a thing.
    expect(p.salaryPkr).toBe(50_000);
  });

  it('does not pay more for overshooting', () => {
    expect(progress({ activeUsers: 5_000 }, S).salaryPkr).toBe(50_000);
  });

  it('pays one figure at every count, never two added together', () => {
    for (const n of [0, 1, 74, 75, 76, 149, 150, 151, 900]) {
      const p = progress({ activeUsers: n }, S);
      const expected = n >= 150 ? 50_000 : n >= 75 ? 20_000 : 0;
      expect(p.salaryPkr).toBe(expected);
      expect(p.tier).toBe(n >= 150 ? 2 : n >= 75 ? 1 : 0);
    }
  });
});

describe('an admin typing the targets in the wrong boxes', () => {
  it('still pays the best rung actually reached, never less for more work', () => {
    // The bigger user target typed into the smaller salary's box. Somebody on
    // 200 users must not be paid 20,000 because the rungs came out of order.
    const muddled = { ...S, tier1Users: 150, tier1SalaryPkr: 20_000, tier2Users: 75, tier2SalaryPkr: 50_000 };
    expect(progress({ activeUsers: 200 }, muddled).salaryPkr).toBe(50_000);
    expect(progress({ activeUsers: 100 }, muddled).salaryPkr).toBe(50_000);
    expect(progress({ activeUsers: 10 }, muddled).salaryPkr).toBe(0);
  });
});
