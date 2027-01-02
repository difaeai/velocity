/**
 * The plans Vexa actually sells, as the server defines them.
 *
 * A straight mirror of `backend/functions/src/studio/plans.ts` and the web's
 * `lib/studio.ts` — same ids, same prices, same words. The app used to sell
 * Starter, Pro and Business, which do not exist: nothing could have charged for
 * them, and a customer who paid on the web would have come back to a plan name
 * this app had never heard of.
 *
 * Change one of these, change all three.
 */

export type PlanId = 'research' | 'content' | 'all';
/** Plans no longer sold, kept because a workspace already on one keeps working. */
export type AnyPlanId = PlanId | 'sales' | 'ads';

export const PLAN_IDS: PlanId[] = ['research', 'content', 'all'];

export const PLANS: Record<AnyPlanId, { name: string; short: string; usd: number; tagline: string; includes: string[] }> = {
  research: {
    name: 'Research Assistant for Social Media',
    short: 'Research Assistant',
    usd: 20,
    tagline: 'Researches your market and tests every campaign for free, before you spend.',
    includes: [
      'I read your market and your competitors',
      'I study your Instagram, Facebook, LinkedIn and X',
      'I audit your website’s SEO and hand you the fixes to paste in',
      'I test every campaign on a simulated audience',
      'You see what works before you spend',
    ],
  },
  content: {
    name: 'Content',
    short: 'Content',
    usd: 26,
    tagline: 'Your social media team, posting every day.',
    includes: [
      'I plan thirty days ahead',
      'I make your reels, posts and stories',
      'I post them to Instagram, Facebook, LinkedIn and X at your time every day',
      'I answer your comments',
    ],
  },
  all: {
    name: 'Social Media Manager + Meta & Google Ad Expert',
    short: 'The whole team',
    usd: 32,
    tagline: 'The whole team: research, content, Meta & Google ads, and sales by email and phone.',
    includes: [
      'I analyse your product',
      'I study your competition',
      'I plan your campaigns',
      'I make your content and videos, and post them to Instagram, Facebook, LinkedIn and X every day',
      'I run your Facebook and Instagram ads inside your daily limit',
      'I read your Google ads beside them',
      'I audit your website’s SEO and write the search-ads plan for you to run',
      'I reply to the comments on your posts',
      'I find new buyers, email each one from your own mailbox, and follow up',
      'All on my own, with no human intervention',
    ],
  },
  sales: { name: 'Sales agents', short: 'Sales agents', usd: 17, tagline: 'No longer sold.', includes: [] },
  ads: { name: 'Meta Ad Expert (ads only)', short: 'Ad Expert', usd: 24, tagline: 'No longer sold.', includes: [] },
};

export type Billing = 'month' | 'year';

/** What a year takes off the monthly rate, in dollars (`YEAR_SAVING_USD`). */
export const YEAR_SAVING = 3;
/** The rate a dollar is asked for in rupees (`PKR_PER_USD`). */
export const PKR_PER_USD = 280;
/** The first day, and what the server grants on it. It is free until a store lists `TRIAL_PRODUCT`, and then that store's price. */
export const TRIAL_HOURS = 24;
/** What the website takes for it; a store's own figure is the one the app shows. */
export const TRIAL_USD = 1;
export const TRIAL_PLAN: PlanId = 'all';
/** Credits: a dollar each, on top of a plan. One carries her on when the five hours are used up, or the team for a day. */
export const CREDIT_DAY_USD = 1;
export const CREDIT_PACKS = [5, 10, 20] as const;

/* ───────────────── what the app stores call these, product by product ───────────────── */

/**
 * Apple and Google sell each plan and each credit pack as a product of its own,
 * and the ids must match `backend/functions/src/studio/iap.ts` exactly — the
 * backend reads what was bought off the id the store hands back. The owner
 * creates these same eleven in App Store Connect and Play Console.
 */
export const productIdFor = (plan: PlanId, billing: Billing): string => `vexa.${plan}.${billing}`;
export const creditsProductId = (days: number): string => `vexa.credits.${days}`;

/** Every product the app may ask a store about. */
export const VIRAL_PRODUCT = 'vexa.viral.50';
export const TRIAL_PRODUCT = 'vexa.trial.day';
export const IAP_PRODUCT_IDS: string[] = [
  VIRAL_PRODUCT,
  TRIAL_PRODUCT,
  ...PLAN_IDS.flatMap((plan) => (['month', 'year'] as Billing[]).map((billing) => productIdFor(plan, billing))),
  ...CREDIT_PACKS.map(creditsProductId),
];

/** The monthly rate of a plan on this cycle, what one payment charges, and the days it buys. */
export function planPrice(plan: AnyPlanId, billing: Billing) {
  const month = Math.max(1, PLANS[plan].usd - (billing === 'year' ? YEAR_SAVING : 0));
  return {
    month,
    charged: billing === 'year' ? Math.round(month * 12 * 100) / 100 : month,
    days: billing === 'year' ? 365 : 30,
  };
}

/** A dollar figure in rupees, rounded up so a quoted saving is never exceeded. */
export const pkr = (usd: number) => Math.ceil((Math.round(usd * 100) * PKR_PER_USD) / 100);

/** Dollars, written the way the console writes them. */
export const usd = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
