/**
 * "Find your Customers" — what a radius costs, worked out on the phone.
 *
 * The owner's list (2026-12-03): one ad is Rs 300 A DAY and reaches a
 * kilometre, and every kilometre after that is Rs 60 once, for the whole run.
 * Four numbers, so the phone prices every radius itself as the slider moves —
 * no call per step, and the screen is priced on its first frame instead of
 * after a cold function answers.
 *
 * THE DAY IS THE UNIT (owner, 2026-12-03)
 * Rs 300 buys one day, two days cost Rs 600, thirty cost Rs 9,000. It used to
 * be the other way round — Rs 300 bought the whole `planDays` run and the days
 * picker only ever divided it, so a shopkeeper could pick 30 days and still be
 * charged Rs 300. Reach is charged once because it is the same map either way:
 * widening to 3 km adds Rs 120 to the bill, not Rs 120 to every day of it.
 *
 * The same numbers come back from `getBusinessAdPlans` and replace these the
 * moment they land, so a reprice still needs no new build. These are only what
 * the screen shows while that is in the air — and the server re-derives the
 * price when the application arrives, so this file can never set a price.
 * It is the deliberate twin of backend/functions/src/businessAds/config.ts:
 * change the ladder there and change it here.
 */
import type { BusinessAdPlans } from '../api/client';

/** What the app assumes until the server's own numbers arrive. */
export const AD_PRICE_DEFAULTS = {
  /** One day at `includedKm`. */
  basePkr: 300,
  /** Every kilometre past `includedKm`, charged once for the whole run. */
  perKmPkr: 60,
  includedKm: 1,
  maxRadiusKm: 300,
  planDays: 30,
  adSlots: 1,
  notifyCooldownHours: 12,
};

export type AdPricing = typeof AD_PRICE_DEFAULTS;

/** The server's ladder when it is here, this build's when it is not. */
export function adPricing(plans: BusinessAdPlans | null): AdPricing {
  return plans ? { ...AD_PRICE_DEFAULTS, ...plans } : AD_PRICE_DEFAULTS;
}

/** The radius picker's widest step. Past this the screen runs out, so a box takes a typed number. */
export const RADIUS_PICKER_MAX_KM = 50;

/** The shortest and longest run we sell. The twin of businessAds/config.ts. */
export const MIN_PLAN_DAYS = 1;
export const MAX_PLAN_DAYS = 365;

/** The day buttons. Anything else is typed into the box beside them. */
export const DAY_STEPS = [7, 15, 30, 60, 90] as const;

/**
 * What the screen opens on: one day, the price the owner quotes.
 *
 * Not `planDays` — that is the server's fallback for a client that sends no
 * days at all, and opening a shopkeeper on a month would show them Rs 9,000
 * before they had chosen anything.
 */
export const DEFAULT_PLAN_DAYS = 1;

/** `days` clamped to what we sell, as a whole number of days. */
export function clampPlanDays(days: number | undefined, fallback: number): number {
  if (typeof days !== 'number' || !Number.isFinite(days)) return fallback;
  return Math.min(MAX_PLAN_DAYS, Math.max(MIN_PLAN_DAYS, Math.round(days)));
}

/**
 * What one ad at this radius costs for this many days, in whole rupees.
 *
 * `basePkr` is a DAY, so the days multiply it; the reach is bought once and
 * added on top. Omitting `days` quotes one day, which is the rung every price
 * ladder on these screens shows.
 */
export function adPrice(p: AdPricing, radiusKm: number, days = DEFAULT_PLAN_DAYS): number {
  const ran = clampPlanDays(days, DEFAULT_PLAN_DAYS);
  return Math.max(0, Math.round(p.basePkr * ran + adExtraKmPkr(p, radiusKm)));
}

/**
 * The one-off charge for the reach past `includedKm`, in whole rupees.
 *
 * Its own function because both screens show it beside the daily rate — a
 * total that moves when the slider does, with nothing naming why, reads as the
 * price changing on its own.
 */
export function adExtraKmPkr(p: AdPricing, radiusKm: number): number {
  const km = Math.min(Math.max(radiusKm, 0.5), p.maxRadiusKm);
  return Math.max(0, Math.round(p.perKmPkr * Math.max(0, km - p.includedKm)));
}
