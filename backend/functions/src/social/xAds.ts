/**
 * Ads on X, through X's own Ads MCP server — no third party in the chain.
 *
 * X's ad model is not Meta's: you do not upload a creative, you **promote a
 * post that already exists** on the account. So this file takes a piece the
 * desk has already published to X and puts money behind it: campaign → line
 * item → targeting → promoted post, then activate; the numbers come back on
 * the same row the Ads page already draws for YouTube and TikTok (`x-<id>`).
 *
 * **Why MCP and not REST.** X's REST Ads API (ads-api.x.com/12) is still gated
 * behind the Ads API access form, up to three business days. The same account's
 * console offers the Ads product *now* on its default plan, "MCP access only",
 * and X documents that road as a normal HTTP endpoint: a remote MCP server at
 * `https://ads-api.x.com/mcp`, JSON-RPC over POST, SSE-framed replies,
 * authorised with the customer's own OAuth 2.0 token and the `ads.read` /
 * `ads.write` scopes. 74 tools, writes included. A backend can hold that token
 * and call it, which is what this does — nothing here needs a person in a chat
 * window, and no ad ever reaches an account the signed-in person cannot
 * already spend on.
 *
 * Money rules are `ads.ts`'s, not this file's: the owner's daily limit is
 * converted into the ad account's currency and sent as the campaign's daily
 * budget, and the campaign carries a total budget of a day's money times the
 * days, so the worst case is bounded even if nothing here ever runs again.
 * X helps: it creates every campaign and line item PAUSED, and only
 * `activate_*` lets one spend, so "ask me first" mode is simply never
 * activating.
 *
 * ⚠️ Two things stand between this and a live ad, and neither is code:
 *
 * 1. **The app must be enrolled.** console.x.com → the app → Project Access →
 *    MANAGE → Ads Project, with Read and Write permissions. Until then every
 *    call comes back 403 ("app isn't enrolled yet") and the console says so in
 *    X's own words. The X sign-in also has to be done again afterwards, because
 *    the ads scopes are only asked for once an admin says the app has them.
 * 2. **The customer's X ad account needs a funding source**, registered at
 *    business.x.com. No API can add one.
 *
 * Read against X's own documentation on 2026-12-13 (docs.x.com/x-ads-api/mcp),
 * since the call itself cannot be tried until the app is enrolled. The tool
 * names below are X's; only some of their arguments are documented, so the
 * field names here follow the REST Ads API the gateway sits on — money as
 * integer micros of the funding instrument's currency ($5.50 → 5500000, and
 * PKR is a currency X recognises), `placements` as a comma-separated string,
 * budget and schedule on the line item.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';

import { loadCredentials } from './accounts';
import { metricsFrom, type AdMetrics } from './adsExpert';
import { inCurrency } from './googleAds';
import { xAccessToken } from './platforms';
import { sdb } from './workspace';

const ADS_MCP = 'https://ads-api.x.com/mcp';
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
 * One JSON-RPC answer out of an MCP reply.
 *
 * X frames the reply as SSE even for a single call — `event: message` and a
 * `data:` line — so the body is not plain JSON. A tool that refused comes back
 * as a *successful* HTTP 200 with `isError`, and its sentence is inside the
 * content, which is the sentence worth showing. Pure, and exported for the one
 * test that proves this parsing, because everything else here depends on it.
 */
export function parseMcp(raw: string): unknown {
  const text = raw.includes('data:')
    ? raw
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('')
    : raw.trim();
  let body: {
    error?: { message?: string };
    result?: { isError?: boolean; structuredContent?: unknown; content?: { type?: string; text?: string }[] };
  };
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    throw new Error(`X Ads answered with something that is not JSON: ${raw.slice(0, 200)}`);
  }
  if (body.error) throw new Error(body.error.message || 'X Ads refused the call.');
  const said = body.result?.content?.find((c) => c.text)?.text ?? '';
  if (body.result?.isError) throw new Error(said || 'X Ads refused the call.');
  if (body.result?.structuredContent !== undefined) return body.result.structuredContent;
  if (!said) return null;
  try {
    return JSON.parse(said);
  } catch {
    // A tool that answers in words rather than JSON: hand the words back.
    return said;
  }
}

/** Call one of X's ads tools. */
export async function xAdsTool<T>(token: string, name: string, args: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(ADS_MCP, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        // Both, because the reply is SSE-framed.
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name, arguments: args } }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (e) {
    throw new Error(`X Ads could not be reached: ${(e as Error).message}`);
  }
  const raw = await res.text();
  if (res.status === 403) {
    throw new Error(
      'X has not enrolled this app for ads yet. On console.x.com open the app, then Project Access → MANAGE → Ads Project.',
    );
  }
  if (res.status === 401) throw new Error('X refused the ads token. Connect X again — the ads scopes need a fresh sign-in.');
  if (!res.ok) throw new Error(`X Ads returned HTTP ${res.status}: ${raw.slice(0, 200)}`);
  return parseMcp(raw) as T;
}

/** The customer's X token, renewed. The ads tools use the same user token the X card holds. */
async function xToken(): Promise<string> {
  const credentials = await loadCredentials('x');
  if (!credentials) throw new HttpsError('failed-precondition', 'Connect X first, on Connected accounts.');
  return xAccessToken(credentials);
}

/** X answers a list tool with either a bare array or `{ data: [...] }`. Pure. */
const rows = <T>(answer: unknown): T[] => {
  if (Array.isArray(answer)) return answer as T[];
  const data = (answer as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? (data as T[]) : [];
};

/** The ad accounts this X user can run campaigns on, for the console to pick from. */
export async function xAdAccounts(): Promise<{ accountId: string; name: string; currency: string }[]> {
  const token = await xToken();
  const live = rows<{ id: string; name?: string; deleted?: boolean }>(await xAdsTool(token, 'list_ads_accounts', {})).filter(
    (a) => !a.deleted,
  );
  // An account does not carry a currency; its funding instrument does.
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
  const list = rows<{ id: string; currency?: string; able_to_fund?: boolean; deleted?: boolean }>(
    await xAdsTool(token, 'list_funding_instruments', { account_id: accountId }),
  );
  const usable = list.find((f) => f.able_to_fund !== false && !f.deleted) ?? list[0];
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
export function xCampaignArgs(p: { accountId: string; name: string; fundingInstrumentId: string; dailyBudget: number; days: number }) {
  return {
    account_id: p.accountId,
    name: p.name.slice(0, 255),
    funding_instrument_id: p.fundingInstrumentId,
    daily_budget_amount_local_micro: micros(p.dailyBudget),
    total_budget_amount_local_micro: micros(p.dailyBudget * Math.max(1, p.days)),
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
export function xLineItemArgs(p: { accountId: string; campaignId: string; name: string; startMs: number; endMs: number }) {
  return {
    account_id: p.accountId,
    campaign_id: p.campaignId,
    name: p.name.slice(0, 255),
    objective: 'ENGAGEMENTS',
    product_type: 'PROMOTED_TWEETS',
    placements: 'TWITTER_TIMELINE',
    bid_strategy: 'AUTO',
    start_time: xTime(p.startMs),
    end_time: xTime(p.endMs),
  };
}

/** The id X uses for a whole country, looked up by its name. */
async function countryId(token: string, market: string): Promise<string> {
  const found = rows<{ targeting_value?: string; id?: string; name?: string }>(
    await xAdsTool(token, 'search_targeting_locations', { q: market, location_type: 'COUNTRIES', count: 10 }),
  );
  const id = found[0]?.targeting_value ?? found[0]?.id;
  if (!id) throw new Error(`X does not list ${market} as a country it can target.`);
  return id;
}

const idOf = (answer: unknown): string => {
  const id = (answer as { id?: string; data?: { id?: string } } | null)?.id ?? (answer as { data?: { id?: string } } | null)?.data?.id;
  if (!id) throw new Error('X made it but did not say what its id is.');
  return id;
};

/**
 * Put money behind a post that is already on X.
 *
 * Everything is created paused — X's own default, and the reason a failure
 * halfway through cannot cost anything — and only the last two calls let it
 * spend. In "ask me first" mode those two never happen until somebody presses
 * Approve. Returns the desk's row id.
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

  const campaignId = idOf(
    await xAdsTool(token, 'create_campaign', xCampaignArgs({ accountId: link.accountId, name: input.name, fundingInstrumentId: funding.id, dailyBudget: budget, days: input.days })),
  );
  const lineItemId = idOf(
    await xAdsTool(
      token,
      'create_line_item',
      xLineItemArgs({
        accountId: link.accountId,
        campaignId,
        name: input.name,
        startMs: Date.now() + 10 * 60_000,
        endMs: Date.now() + Math.max(1, input.days) * 86_400_000,
      }),
    ),
  );
  await xAdsTool(token, 'add_targeting_criterion', {
    account_id: link.accountId,
    line_item_id: lineItemId,
    operator_type: 'EQ',
    targeting_type: 'LOCATION',
    targeting_value: await countryId(token, input.market),
  });
  await xAdsTool(token, 'promote_post', { account_id: link.accountId, line_item_id: lineItemId, post_id: input.tweetId });
  if (input.launch) {
    await xAdsTool(token, 'activate_line_item', { account_id: link.accountId, line_item_id: lineItemId });
    await xAdsTool(token, 'activate_campaign', { account_id: link.accountId, campaign_id: campaignId });
  }
  logger.info('ads: promoted a post on X', { campaignId, tweetId: input.tweetId, launched: input.launch });
  return `x-${campaignId}`;
}

/**
 * Switch one on or off.
 *
 * X's ads tools have no delete for a campaign, so ending one is pausing it —
 * which is what ends the spending. Its line item already carries an end time
 * and the campaign a total budget, so an ended campaign stays ended.
 */
export async function setXAdStatus(campaignId: string, what: 'run' | 'pause' | 'end'): Promise<void> {
  const { link, token } = await xAccess();
  const args = { account_id: link.accountId, campaign_id: campaignId };
  if (what === 'run') {
    await xAdsTool(token, 'activate_campaign', args);
    return;
  }
  await xAdsTool(token, 'update_campaign', { ...args, entity_status: 'PAUSED' });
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
 * Seven days is X's own ceiling on the synchronous read, and twenty ids a call;
 * a lifetime would need its asynchronous job, so the desk's lifetime column is
 * left alone rather than filled with a week pretending to be one. Spend is
 * final within three days, so today's figure moves.
 */
export async function xNumbers(ids: string[], currency: string): Promise<Map<string, Numbers>> {
  const { link, token } = await xAccess();
  const funding = await fundingInstrument(token, link.accountId);
  const end = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  const out = new Map<string, Numbers>();
  for (let from = 0; from < ids.length; from += 20) {
    const read = await xAdsTool<{ id?: string; id_data?: { metrics?: Record<string, number[] | null> }[] }[]>(
      token,
      'get_account_stats',
      {
        account_id: link.accountId,
        entity: 'CAMPAIGN',
        entity_ids: ids.slice(from, from + 20).join(','),
        metric_groups: 'BILLING,ENGAGEMENT',
        granularity: 'TOTAL',
        placement: 'ALL_ON_TWITTER',
        start_time: xTime(end - 7 * 86_400_000),
        end_time: xTime(end),
      },
    );
    for (const row of rows<{ id?: string; id_data?: { metrics?: Record<string, number[] | null> }[] }>(read)) {
      if (row.id) out.set(row.id, xRowNumbers(row, funding.currency, currency));
    }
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
