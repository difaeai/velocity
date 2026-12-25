import { STUDIO_CREDIT_DAY_USD, STUDIO_CREDIT_PACKS, STUDIO_PLAN_IDS, STUDIO_PLANS, STUDIO_TRIAL_USD, studioPriceUsd } from '@/lib/studio';

export const dynamic = 'force-static';

const prices = (raised: boolean) =>
  STUDIO_PLAN_IDS.map((id) => ({
    id,
    name: STUDIO_PLANS[id].name,
    tagline: STUDIO_PLANS[id].tagline,
    month: studioPriceUsd(id, 'month', raised),
    year: studioPriceUsd(id, 'year', raised),
  }));

/**
 * The plans on sale, for Vexa in Chrome (`apps/vexa/extension/api.js`). The extension carries no prices of its own: a new
 * version of it waits days for the store, and until then it would show what Stripe no longer charges. `raised` is what a
 * plan costs once a customer's own first days are over (`studioPriceClock`), `day` the one-day trial, `credits` what carries
 * her on when the five hours are used up.
 */
export const GET = () =>
  Response.json({
    day: STUDIO_TRIAL_USD,
    today: prices(false),
    raised: prices(true),
    credits: { usd: STUDIO_CREDIT_DAY_USD, packs: STUDIO_CREDIT_PACKS },
  });
