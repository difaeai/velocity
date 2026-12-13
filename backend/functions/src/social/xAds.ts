/**
 * Ads on X, through X's own Ads API — no third party in the chain.
 *
 * X's ad model is not Meta's: you do not upload a creative, you **promote a
 * post that already exists** on the account. So this file takes a piece the
 * desk has already published to X and puts money behind it: campaign → line
 * item → targeting → promoted tweet, four calls, then the numbers come back on
 * the same row the Ads page already draws for YouTube and TikTok (`x-<id>`).
 *
 * Money rules are `ads.ts`'s, not this file's: the owner's daily limit is
 * converted into the ad account's currency and sent as the campaign's daily
 * budget, and the campaign carries a total budget of a day's money times the
 * days, so the worst case is bounded even if nothing here ever runs again.
 *
 * ⚠️ Two things stand between this and a live ad, and neither is code:
 *
 * 1. **X must approve the app for the Ads API.** It is a form per developer
 *    app (console.x.com → the Ads API access form, Standard Access), up to
 *    three business days, and every user token has to be regenerated after
 *    approval. Until then every call here comes back 403 and the console says
 *    so in X's own words.
 * 2. **The customer's X ad account needs a funding source**, registered at
 *    business.x.com. The Ads API cannot add one.
 *
 * Read against X's own documentation on 2026-12-13, since the call itself
 * cannot be tried yet: new apps authenticate the Ads API with OAuth 2.0 user
 * context (`Authorization: Bearer`) and the `ads.read`/`ads.write` scopes —
 * OAuth 1.0a is closed to new apps and retires on 2027-03-31; the base is
 * `https://ads-api.x.com/12/`; money is integer micros of the funding
 * instrument's currency ($5.50 → 5500000) and PKR is a currency X recognises;
 * `entity_status` is ACTIVE | DRAFT | PAUSED; a line item needs
 * `campaign_id`, `start_time`, `end_time`, `objective`, `product_type` and
 * `placements`; `promoted_tweets` takes `line_item_id` and `tweet_ids` and
 * cannot be updated, only deleted; the synchronous stats endpoint allows at
 * most a seven-day window and twenty entity ids at a time.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';

import { loadCredentials } from './accounts';
import { metricsFrom, type AdMetrics } from './adsExpert';
import { inCurrency } from './googleAds';
import { xAccessToken } from './platforms';
import { sdb } from './workspace';

const X_ADS = 'https://ads-api.x.com/12';
const CONFIG_PATH = 'system/socialAds';

/** The ad account the desk runs X campaigns on. Beside `tiktok` on the same document. */
export interface XAdsLink {
  accountId: string;
  name: string;
  currency: string;
  connectedBy: string;
  connectedAtMs: number;
  lastError: string | null;
}

/**
 * One Ads API call. X answers an error with an `errors` array and its own
 * sentence, which is what the console shows: "the campaign was refused" helps
 * nobody, "FUNDING_INSTRUMENT_NOT_FOUND" is actionable.
 */
export async function xAds<T>(
  token: string,
  path: string,
  init?: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; query?: Record<string, string>; form?: Record<string, string> },
): Promise<T> {
  const url = new URL(`${X_ADS}${path}`);
  for (const [k, v] of Object.entries(init?.query ?? {})) url.searchParams.set(k, v);
  const method = init?.method ?? (init?.form ? 'POST' : 'GET');
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        // By hand, because fetch would add a charset to a URLSearchParams body.
        ...(init?.form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: init?.form ? new URLSearchParams(init.form).toString() : undefined,
      signal: AbortSignal.timeout(60_000),
    });
  } catch (e) {
    throw new Error(`X Ads could not be reached: ${(e as Error).message}`);
  }
  const body = (await res.json().catch(() => null)) as
    | { data?: T; errors?: { code?: string; message?: string }[]; request?: unknown }
    | null;
  if (!res.ok || body?.errors?.length) {
    const first = body?.errors?.[0];
    const said = [first?.code, first?.message].filter(Boolean).join(': ');
    if (res.status === 403 && !said) {
      throw new Error('X has not approved this app for the Ads API yet. Submit the Ads API access form on console.x.com.');
    }
    throw new Error(said || `X Ads returned HTTP ${res.status}.`);
  }
  return body?.data as T;
}

/** The customer's X token, renewed. The Ads API uses the same user token the X card holds. */
async function xToken(): Promise<string> {
  const credentials = await loadCredentials('x');
  if (!credentials) throw new HttpsError('failed-precondition', 'Connect X first, on Connected accounts.');
  return xAccessToken(credentials);
}

/** The ad accounts this X user can run campaigns on, for the console to pick from. */
export async function xAdAccounts(): Promise<{ accountId: string; name: string; currency: string }[]> {
  const token = await xToken();
  const accounts = await xAds<{ id: string; name?: string; deleted?: boolean }[]>(token, '/accounts', { query: { count: '50' } });
  const live = (accounts ?? []).filter((a) => !a.deleted);
  // The account itself does not carry a currency; its funding instrument does.
  return Promise.all(
    live.map(async (a) => ({
      accountId: a.id,
      name: a.name || a.id,
      currency: (await fundingInstrument(token, a.id).catch(() => null))?.currency ?? 'USD',
    })),
  );
}

/** The ad account the desk was told to use, with a fresh token. */
async function xAccess(): Promise<{ link: XAdsLink; token: string }> {
  const cfg = await sdb.doc(CONFIG_PATH).get();
  const link = cfg.get('x') as XAdsLink | null | undefined;
  if (!link?.accountId) {
    throw new HttpsError('failed-precondition', 'No X ad account is connected. Choose one on Connected accounts.');
  }
  return { link, token: await xToken() };
}

/** The account's money source. Without one, X refuses every campaign. */
async function fundingInstrument(token: string, accountId: string): Promise<{ id: string; currency: string }> {
  const list = await xAds<{ id: string; currency?: string; able_to_fund?: boolean; deleted?: boolean }[]>(
    token,
    `/accounts/${accountId}/funding_instruments`,
    { query: { count: '20' } },
  );
  const usable = (list ?? []).find((f) => f.able_to_fund !== false && !f.deleted) ?? (list ?? [])[0];
  if (!usable) {
    throw new Error('That X ad account has no funding source. Add a payment method on business.x.com first.');
  }
  return { id: usable.id, currency: usable.currency ?? 'USD' };
}

/** Money as X wants it: integer micros of the account's own currency. Pure. */
export const micros = (amount: number): string => String(Math.round(amount * 1_000_000));

/** X's clock: whole-hour ISO 8601 in UTC, which is all its scheduling accepts. Pure. */
export const xTime = (ms: number): string => `${new Date(ms).toISOString().slice(0, 13)}:00:00Z`;

/**
 * A day's money, the days it may run, and nothing else: the campaign's total is
 * the day times the days, so this cannot outspend the owner's limit even if the
 * desk never looks at it again. Pure.
 */
export function xCampaignBody(p: { name: string; fundingInstrumentId: string; dailyBudget: number; days: number; launch: boolean }) {
  return {
    name: p.name.slice(0, 255),
    funding_instrument_id: p.fundingInstrumentId,
    daily_budget_amount_local_micro: micros(p.dailyBudget),
    total_budget_amount_local_micro: micros(p.dailyBudget * Math.max(1, p.days)),
    entity_status: p.launch ? 'ACTIVE' : 'PAUSED',
  };
}

/**
 * Engagements on a promoted post, on X's own timeline only, bidding left to X,
 * ending on the last day. Pure.
 *
 * ENGAGEMENTS rather than REACH because the piece is asking people to do
 * something, and PROMOTED_TWEETS because that is the product type for putting
 * money behind a post that exists. PUBLISHER_NETWORK is deliberately out: it
 * would show the ad on other people's apps.
 */
export function xLineItemBody(p: { campaignId: string; name: string; startMs: number; endMs: number; launch: boolean }) {
  return {
    campaign_id: p.campaignId,
    name: p.name.slice(0, 255),
    objective: 'ENGAGEMENTS',
    product_type: 'PROMOTED_TWEETS',
    placements: 'TWITTER_TIMELINE',
    bid_strategy: 'AUTO',
    start_time: xTime(p.startMs),
    end_time: xTime(p.endMs),
    entity_status: p.launch ? 'ACTIVE' : 'PAUSED',
  };
}

/** The id X uses for a whole country, looked up by its name. */
async function countryId(token: string, market: string): Promise<string> {
  const found = await xAds<{ targeting_value: string; name?: string }[]>(token, '/targeting_criteria/locations', {
    query: { location_type: 'COUNTRIES', q: market, count: '10' },
  });
  const id = (found ?? [])[0]?.targeting_value;
  if (!id) throw new Error(`X does not list ${market} as a country it can target.`);
  return id;
}

/**
 * Put money behind a post that is already on X.
 *
 * The campaign is removed again if a later step fails, so a half-made campaign
 * never sits in the account spending nothing and confusing whoever opens
 * ads.x.com. Returns the desk's row id.
 */
export async function promoteOnX(input: {
  tweetId: string;
  budget: number;
  currency: string;
  days: number;
  launch: boolean;
  name: string;
  market: string;
}): Promise<string> {
  const { link, token } = await xAccess();
  const funding = await fundingInstrument(token, link.accountId);
  const budget = inCurrency(input.budget, input.currency, funding.currency);
  if (budget == null) throw new Error(`Your limit is in ${input.currency} and this X ad account bills in ${funding.currency}.`);

  const campaign = await xAds<{ id: string }>(token, `/accounts/${link.accountId}/campaigns`, {
    form: xCampaignBody({ name: input.name, fundingInstrumentId: funding.id, dailyBudget: budget, days: input.days, launch: input.launch }),
  });
  try {
    const lineItem = await xAds<{ id: string }>(token, `/accounts/${link.accountId}/line_items`, {
      form: xLineItemBody({
        campaignId: campaign.id,
        name: input.name,
        startMs: Date.now() + 10 * 60_000,
        endMs: Date.now() + Math.max(1, input.days) * 86_400_000,
        launch: input.launch,
      }),
    });
    await xAds(token, `/accounts/${link.accountId}/targeting_criteria`, {
      form: {
        line_item_id: lineItem.id,
        operator_type: 'EQ',
        targeting_type: 'LOCATION',
        targeting_value: await countryId(token, input.market),
      },
    });
    await xAds(token, `/accounts/${link.accountId}/promoted_tweets`, {
      form: { line_item_id: lineItem.id, tweet_ids: input.tweetId },
    });
  } catch (e) {
    await xAds(token, `/accounts/${link.accountId}/campaigns/${campaign.id}`, { method: 'DELETE' }).catch(() => undefined);
    throw e;
  }
  logger.info('ads: promoted a post on X', { campaignId: campaign.id, tweetId: input.tweetId, launched: input.launch });
  return `x-${campaign.id}`;
}

/** Switch one on or off, or end it for good. A deleted campaign shows as paused in X's own UI. */
export async function setXAdStatus(campaignId: string, what: 'run' | 'pause' | 'end'): Promise<void> {
  const { link, token } = await xAccess();
  const path = `/accounts/${link.accountId}/campaigns/${campaignId}`;
  if (what === 'end') {
    await xAds(token, path, { method: 'DELETE' });
    return;
  }
  await xAds(token, path, { method: 'PUT', form: { entity_status: what === 'run' ? 'ACTIVE' : 'PAUSED' } });
}

interface Numbers {
  spend: number;
  clicks: number;
  impressions: number;
}

/** X's stats row for one campaign, in the desk's currency. Pure. */
export function xRowNumbers(
  row: { id?: string; id_data?: { metrics?: Record<string, number[] | null> }[] } | undefined,
  from: string,
  to: string,
): Numbers {
  const m = row?.id_data?.[0]?.metrics ?? {};
  const one = (key: string) => Number(m[key]?.[0] ?? 0);
  const spendLocal = one('billed_charge_local_micro') / 1_000_000;
  return {
    spend: inCurrency(spendLocal, from, to) ?? spendLocal,
    clicks: one('url_clicks') || one('clicks') || one('engagements'),
    impressions: one('impressions'),
  };
}

/** A network's numbers as the card the Ads page already draws. Pure. */
export const xMetrics = (n: Numbers | undefined): AdMetrics =>
  metricsFrom({ spend: String(n?.spend ?? 0), impressions: String(n?.impressions ?? 0), inline_link_clicks: String(n?.clicks ?? 0) }, 'link_click');

/**
 * The last seven days, by campaign id.
 *
 * Seven days is X's own ceiling on the synchronous endpoint, and twenty ids a
 * call; lifetime would need its asynchronous job endpoint, so the desk's
 * lifetime column is left alone rather than filled with a week pretending to be
 * one. Spend is final within three days, so today's figure moves.
 */
export async function xNumbers(ids: string[], currency: string): Promise<Map<string, Numbers>> {
  const { link, token } = await xAccess();
  const funding = await fundingInstrument(token, link.accountId);
  const end = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  const out = new Map<string, Numbers>();
  for (let from = 0; from < ids.length; from += 20) {
    const batch = ids.slice(from, from + 20);
    const rows = await xAds<{ id?: string; id_data?: { metrics?: Record<string, number[] | null> }[] }[]>(
      token,
      `/stats/accounts/${link.accountId}`,
      {
        query: {
          entity: 'CAMPAIGN',
          entity_ids: batch.join(','),
          metric_groups: 'BILLING,ENGAGEMENT',
          granularity: 'TOTAL',
          placement: 'ALL_ON_TWITTER',
          start_time: xTime(end - 7 * 86_400_000),
          end_time: xTime(end),
        },
      },
    );
    for (const row of rows ?? []) if (row.id) out.set(row.id, xRowNumbers(row, funding.currency, currency));
  }
  return out;
}

/** X ad spend over the last seven days, for blended ROAS. Null when nothing is connected. */
export async function xAdsSpend(currency: string, campaignIds: string[]): Promise<number | null> {
  const cfg = await sdb.doc(CONFIG_PATH).get();
  if (!(cfg.get('x') as XAdsLink | null | undefined)?.accountId || !campaignIds.length) return null;
  try {
    const week = await xNumbers(campaignIds, currency);
    return [...week.values()].reduce((sum, n) => sum + n.spend, 0);
  } catch (e) {
    logger.warn('ads: could not read X spend for blended ROAS', { error: (e as Error).message });
    return null;
  }
}
