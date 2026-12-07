/**
 * Velocity Ambassador Program — the targets and the money.
 * ----------------------------------------------------------------------------
 * The owner's brief (2026-12-07) replaces the first one in full. There is ONE
 * thing an ambassador is measured on — active users — and it pays on a ladder:
 *
 *    75 active users  ->  PKR 20,000 a month   (the primary target)
 *   150 active users  ->  PKR 50,000 a month
 *
 * And nothing else. The old second target (recruits who bought an Earn with
 * Velocity plan) and the per-sale commission that paid an ambassador who missed
 * the targets are both GONE, not hidden: Earn with Velocity left the app on
 * 2026-12-03, the commission rate was never set, and the owner asked for the
 * two salaries alone. Below 75 there is no salary and no commission — the
 * screen says how many users are left, and that is the whole of it.
 *
 * WHAT COUNTS AS AN ACTIVE USER (the owner's words, 2026-12-07)
 * ------------------------------------------------------------
 * Three things, all of them:
 *
 *   1. they signed up with the ambassador's code,
 *   2. they saved a route in My Routes on the home screen,
 *   3. they have taken at least one ride.
 *
 * So this number is COMPUTED, never a counter. Only the first of the three is
 * true at the moment the code is typed; the other two happen days later and in
 * either order, and a `FieldValue.increment` at claim time could not know about
 * them. See `activeUserCount` in ./index.ts for how it is counted and what that
 * costs.
 *
 * A LADDER, NOT A SET OF CONDITIONS
 * ---------------------------------
 * `earnings` is the highest rung reached, so the two rungs can never both pay
 * and no arrangement of them pays twice. An ambassador on 150 users is paid
 * 50,000 — not 20,000 as well, and not 70,000.
 * ----------------------------------------------------------------------------
 */
import { db } from '../lib/firebase';

export interface AmbassadorSettings {
  /** Active users for the first salary. The primary target. */
  tier1Users: number;
  /** Paid monthly once `tier1Users` is reached, in rupees. */
  tier1SalaryPkr: number;
  /** Active users for the full salary. */
  tier2Users: number;
  /** Paid monthly once `tier2Users` is reached, in rupees. Replaces tier 1. */
  tier2SalaryPkr: number;
  /** Shown on the apply screen so nobody applies without knowing the deal. */
  currency: string;
}

export const DEFAULT_AMBASSADOR_SETTINGS: AmbassadorSettings = {
  tier1Users: 75,
  tier1SalaryPkr: 20_000,
  tier2Users: 150,
  tier2SalaryPkr: 50_000,
  currency: 'PKR',
};

function num(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? value
    : fallback;
}

/**
 * The admin-configured ladder, falling back field by field — a half-written
 * config document must still produce a usable set of targets, never a zero one.
 * A user target of zero would mean every ambassador has already met it.
 */
export async function getAmbassadorSettings(): Promise<AmbassadorSettings> {
  const d = DEFAULT_AMBASSADOR_SETTINGS;
  const snap = await db.doc('config/ambassadorSettings').get();
  if (!snap.exists) return d;
  return {
    tier1Users: Math.round(num(snap.get('tier1Users'), d.tier1Users, 1, 100_000)),
    tier1SalaryPkr: Math.round(num(snap.get('tier1SalaryPkr'), d.tier1SalaryPkr, 0, 100_000_000)),
    tier2Users: Math.round(num(snap.get('tier2Users'), d.tier2Users, 1, 100_000)),
    tier2SalaryPkr: Math.round(num(snap.get('tier2SalaryPkr'), d.tier2SalaryPkr, 0, 100_000_000)),
    currency: typeof snap.get('currency') === 'string' ? (snap.get('currency') as string) : d.currency,
  };
}

export interface AmbassadorProgress {
  /** Signed up on the code, saved a route, and has ridden. See the header. */
  activeUsers: number;
  /** 0 = below the primary target, 1 = first salary, 2 = full salary. */
  tier: 0 | 1 | 2;
  /** The monthly salary owed right now, in rupees. 0 below the first target. */
  salaryPkr: number;
  /** The next rung's user target, or null once the top one is reached. */
  nextTargetUsers: number | null;
  /** What that next rung pays, or null at the top. */
  nextSalaryPkr: number | null;
  /** Users still needed for that next rung. 0 at the top. */
  usersRemaining: number;
}

/**
 * Where an ambassador stands, and what they are owed.
 *
 * The count is clamped at zero rather than trusted: it is derived from live
 * documents and a half-corrected one can read oddly. "-3 active users" on
 * somebody's own dashboard is worse than a floor.
 *
 * The rungs are read as a list rather than as `if tier2 else if tier1`, so an
 * admin who types the bigger number into the smaller box cannot produce an
 * ambassador who is paid less for doing more: what is owed is the best rung
 * actually reached.
 */
export function progress(
  counts: { activeUsers?: number },
  s: AmbassadorSettings,
): AmbassadorProgress {
  const activeUsers = Math.max(0, Math.floor(counts.activeUsers ?? 0));
  const rungs = [
    { users: s.tier1Users, pay: s.tier1SalaryPkr, tier: 1 as const },
    { users: s.tier2Users, pay: s.tier2SalaryPkr, tier: 2 as const },
  ].sort((a, b) => a.users - b.users);

  const met = rungs.filter((r) => activeUsers >= r.users);
  const next = rungs.find((r) => activeUsers < r.users) ?? null;

  return {
    activeUsers,
    tier: met.length === 0 ? 0 : met[met.length - 1].tier,
    salaryPkr: met.length === 0 ? 0 : Math.max(...met.map((r) => r.pay)),
    nextTargetUsers: next?.users ?? null,
    nextSalaryPkr: next?.pay ?? null,
    usersRemaining: next ? Math.max(0, next.users - activeUsers) : 0,
  };
}
