/**
 * Pinterest ads for the current Vexa workspace.
 *
 * Same shape as LinkedIn's: list the ad accounts a sign-in reaches, put money
 * behind a Pin that is already up, and read back what it cost. Four Pinterest
 * rules drive everything here, and all four come from Pinterest's own OpenAPI
 * description (`pinterest/api-description`, v5.32.0) rather than a guess:
 *
 * 1. **Every write is a bulk write.** `POST /campaigns`, `/ad_groups` and
 *    `/ads` all take an ARRAY and answer `200` with `items[].exceptions` — a
 *    refusal arrives inside a success, so `created()` reads the exceptions
 *    before it trusts the id.
 * 2. **Money is micro currency.** A budget of 999 is sent as 999000000.
 * 3. **The campaign holds the budget.** Campaign budget optimization is on by
 *    default, and with it the daily cap belongs to the campaign while the ad
 *    group must carry no budget at all.
 * 4. **Pinterest targets by ISO-2 country code**, never by name, so the market
 *    is resolved to a code and a market it cannot resolve is refused rather
 *    than quietly targeting everywhere.
 *
 * And the house rule: nothing starts spending by itself. Every object is
 * created PAUSED and only `setPinterestAdStatus` moves it, so an approval step
 * always sits between the desk and the money, as it does for Meta, X and
 * LinkedIn.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';

import { loadCredentials } from './accounts';
import { pinterestAccessToken } from './platforms';
import { sdb } from './workspace';

const API = 'https://api.pinterest.com/v5';
const CONFIG_PATH = 'system/socialAds';

/** The ad account the desk runs Pinterest campaigns on. Beside `x` and `linkedin` on the same document. */
export interface PinterestAdsLink {
  accountId: string;
  name: string;
  currency: string;
  connectedBy: string;
  connectedAtMs: number;
  lastError: string | null;
}

async function pinterestToken(): Promise<string> {
  const credentials = await loadCredentials('pinterest');
  if (!credentials?.accessToken) {
    throw new HttpsError('failed-precondition', 'Connect Pinterest first, on Connected accounts.');
  }
  return pinterestAccessToken(credentials);
}

async function pin<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  const raw = await res.text();
  if (!res.ok) {
    // 403 on an ads path is the scopes, not the account: a Pinterest token
    // carries the scopes it was minted with and cannot gain ads:write later.
    const hint =
      res.status === 401 || res.status === 403
        ? ' Connect Pinterest again: this token was issued before the ads scopes were asked for, and a token keeps the scopes it was minted with.'
        : '';
    const message = (() => {
      try { return (JSON.parse(raw) as { message?: string }).message ?? raw; } catch { return raw; }
    })();
    throw new HttpsError('failed-precondition', `Pinterest refused this (${res.status}): ${message.slice(0, 300)}${hint}`);
  }
  return raw ? (JSON.parse(raw) as T) : ({} as T);
}

/** What Pinterest's bulk writes answer with: a success envelope that can hold a refusal. */
type Bulk = { items?: { data?: { id?: string } | null; exceptions?: { message?: string }[] | { message?: string } | null }[] };

/**
 * The id out of a bulk write. Pinterest answers 200 even when it created
 * nothing, putting the reason in `exceptions`, so this is the only place an id
 * is trusted — anything else and the desk would record a campaign that does
 * not exist.
 */
function created(answer: Bulk, what: string): string {
  const first = (answer.items ?? [])[0];
  const raised = first?.exceptions;
  const problems = (Array.isArray(raised) ? raised : raised ? [raised] : [])
    .map((e) => e?.message)
    .filter((m): m is string => !!m);
  if (problems.length) throw new HttpsError('failed-precondition', `Pinterest would not make the ${what}: ${problems.join('; ').slice(0, 300)}`);
  const id = first?.data?.id;
  if (!id) throw new HttpsError('failed-precondition', `Pinterest made no ${what} and gave no reason.`);
  return String(id);
}

/** Micro currency: Pinterest takes every amount multiplied by a million, as a whole number. */
export const microCurrency = (amount: number): number => Math.round(amount * 1_000_000);

/**
 * The ISO-2 country code for a market name. Pure.
 *
 * Pinterest targets by code and has no name lookup, so a name is resolved from
 * ICU's own region names — Node carries them, so there is no table to go stale
 * — and an unresolvable market is refused rather than silently targeting the
 * whole world.
 */
export function countryCode(market: string): string {
  const want = market.trim().toLowerCase();
  if (!want) throw new HttpsError('failed-precondition', 'Which country should the Pinterest ad run in?');
  if (/^[a-z]{2}$/.test(want)) return want.toUpperCase();
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  for (let first = 65; first <= 90; first += 1) {
    for (let second = 65; second <= 90; second += 1) {
      const code = String.fromCharCode(first, second);
      if (names.of(code)?.toLowerCase() === want) return code;
    }
  }
  throw new HttpsError('failed-precondition', `Pinterest targets by country, and "${market}" is not one it knows.`);
}

/** The ad accounts this Pinterest account can run campaigns on, for the console to pick from. */
export async function pinterestAdAccounts(): Promise<{ accountId: string; name: string; currency: string }[]> {
  const token = await pinterestToken();
  const answer = await pin<{ items?: { id?: string; name?: string; currency?: string }[] }>(
    token,
    'ad_accounts?page_size=25',
  );
  return (answer.items ?? [])
    .filter((a) => a.id)
    .map((a) => ({ accountId: String(a.id), name: a.name || String(a.id), currency: a.currency ?? '' }));
}

/** The ad account the desk was told to use, with a fresh token. */
async function pinterestAccess(): Promise<{ link: PinterestAdsLink; token: string }> {
  const cfg = await sdb.doc(CONFIG_PATH).get();
  const link = cfg.get('pinterest') as PinterestAdsLink | null | undefined;
  if (!link?.accountId) {
    throw new HttpsError('failed-precondition', 'No Pinterest ad account is connected. Choose one on Connected accounts.');
  }
  return { link, token: await pinterestToken() };
}

/**
 * The body of a traffic campaign. Pure, and exported for its test: everything
 * that decides what gets spent lives here.
 *
 * `CONSIDERATION` is Pinterest's traffic objective — the one that buys clicks
 * to a link — and the daily cap sits on the campaign because campaign budget
 * optimization is left on, which is also why the ad group below carries no
 * budget of its own.
 */
export function pinterestCampaignBody(p: { name: string; dailyBudget: number; days: number; startMs: number }) {
  return [{
    name: p.name.slice(0, 255),
    objective_type: 'CONSIDERATION',
    // Paused, always: approval is what starts the spending.
    status: 'PAUSED',
    daily_spend_cap: microCurrency(p.dailyBudget),
    start_time: Math.floor(p.startMs / 1000),
    end_time: Math.floor((p.startMs + p.days * 86_400_000) / 1000),
  }];
}

/**
 * The ad group that carries the targeting. Pure.
 *
 * No budget and no bid: the campaign's cap feeds this group, and an automatic
 * bid lets Pinterest price each click inside that cap rather than the desk
 * guessing a number it has no figures for.
 */
export function pinterestAdGroupBody(p: { campaignId: string; name: string; country: string; days: number; startMs: number }) {
  return [{
    campaign_id: p.campaignId,
    name: p.name.slice(0, 255),
    status: 'PAUSED',
    billable_event: 'CLICKTHROUGH',
    bid_strategy_type: 'AUTOMATIC_BID',
    auto_targeting_enabled: true,
    targeting_spec: { LOCATION: [p.country] },
    start_time: Math.floor(p.startMs / 1000),
    end_time: Math.floor((p.startMs + p.days * 86_400_000) / 1000),
  }];
}

/** The ad that points an ad group at a Pin that is already up. Pure. */
export function pinterestAdBody(p: { adGroupId: string; pinId: string; name: string; creativeType: string }) {
  return [{
    ad_group_id: p.adGroupId,
    pin_id: p.pinId,
    creative_type: p.creativeType,
    name: p.name.slice(0, 255),
    status: 'PAUSED',
  }];
}

/**
 * The Pin, and the creative type it already is.
 *
 * An ad's `creative_type` has to match the Pin or Pinterest refuses it, and the
 * Pin itself answers with the right one — so it is read rather than inferred
 * from whatever the desk thinks it posted.
 */
async function pinterestCreativeType(token: string, pinId: string): Promise<string> {
  const found = await pin<{ creative_type?: string }>(token, `pins/${encodeURIComponent(pinId)}`);
  if (!found.creative_type) {
    throw new HttpsError('failed-precondition', 'Pinterest does not recognise that Pin, or it is not yours to promote.');
  }
  return found.creative_type;
}

/**
 * Put money behind a Pin that is already up. Everything it creates is PAUSED,
 * so this prepares a campaign and never starts one.
 */
export async function promoteOnPinterest(input: {
  accountId: string;
  pinId: string;
  budget: number;
  currency: string;
  days: number;
  name: string;
  market: string;
}) {
  const { link, token } = await pinterestAccess();
  if (input.accountId !== link.accountId) {
    throw new HttpsError('failed-precondition', 'The selected Pinterest ad account changed. Review the campaign again.');
  }
  if (link.currency && link.currency !== input.currency) {
    throw new HttpsError(
      'failed-precondition',
      `This Pinterest ad account bills in ${link.currency}, not ${input.currency}. Pinterest cannot convert a budget.`,
    );
  }
  const country = countryCode(input.market);
  const creativeType = await pinterestCreativeType(token, input.pinId);
  const startMs = Math.ceil(Date.now() / 3_600_000) * 3_600_000;
  const send = (path: string, body: unknown) =>
    pin<Bulk>(token, `ad_accounts/${encodeURIComponent(link.accountId)}/${path}`, { method: 'POST', body: JSON.stringify(body) });

  const campaignId = created(
    await send('campaigns', pinterestCampaignBody({ name: input.name, dailyBudget: input.budget, days: input.days, startMs })),
    'campaign',
  );
  const adGroupId = created(
    await send('ad_groups', pinterestAdGroupBody({ campaignId, name: input.name, country, days: input.days, startMs })),
    'ad group',
  );
  created(
    await send('ads', pinterestAdBody({ adGroupId, pinId: input.pinId, name: input.name, creativeType })),
    'ad',
  );

  return {
    docId: `pn-${campaignId}`,
    accountId: link.accountId,
    adGroupId,
    country,
    creativeType,
    endMs: startMs + input.days * 86_400_000,
  };
}

/** Run, pause or end a Pinterest campaign and the ad group under it. */
export async function setPinterestAdStatus(campaignId: string, what: 'run' | 'pause' | 'end', adGroupId?: string): Promise<void> {
  const { link, token } = await pinterestAccess();
  const status = what === 'run' ? 'ACTIVE' : what === 'pause' ? 'PAUSED' : 'ARCHIVED';
  const patch = (path: string, body: unknown) =>
    pin<Bulk>(token, `ad_accounts/${encodeURIComponent(link.accountId)}/${path}`, { method: 'PATCH', body: JSON.stringify(body) });
  // The ad group gates the campaign: a paused group never spends, whatever the
  // campaign says, so running means running both.
  if (adGroupId && what !== 'pause') {
    await patch('ad_groups', [{ id: adGroupId, status }]).catch((e) => {
      logger.info('pinterest ads: the ad group would not move', { error: (e as Error).message });
    });
  }
  created(await patch('campaigns', [{ id: campaignId, status }]), 'change');
  if (adGroupId && what === 'pause') await patch('ad_groups', [{ id: adGroupId, status: 'PAUSED' }]).catch(() => undefined);
}

interface Numbers {
  spend: number;
  clicks: number;
  impressions: number;
}

/** Pinterest's analytics row, in the ad account's own currency. Pure. */
export function pinterestRowNumbers(row: Record<string, unknown>): { id: string; numbers: Numbers } | null {
  const id = row.CAMPAIGN_ID;
  if (id === undefined || id === null || id === '') return null;
  return {
    id: String(id),
    numbers: {
      // Pinterest reports spend in micro currency, so it is divided back.
      spend: (Number(row.SPEND_IN_MICRO_DOLLAR ?? 0) || 0) / 1_000_000,
      clicks: Number(row.CLICKTHROUGH_1 ?? 0) || 0,
      impressions: Number(row.IMPRESSION_1 ?? 0) || 0,
    },
  };
}

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** What each campaign has cost so far, by campaign id. */
export async function pinterestNumbers(ids: string[]): Promise<Map<string, Numbers>> {
  const out = new Map<string, Numbers>();
  if (!ids.length) return out;
  const { link, token } = await pinterestAccess();
  // Pinterest's analytics window is bounded; 90 days matches what LinkedIn reads.
  const query = new URLSearchParams({
    start_date: day(Date.now() - 90 * 86_400_000),
    end_date: day(Date.now()),
    campaign_ids: ids.join(','),
    columns: 'CAMPAIGN_ID,SPEND_IN_MICRO_DOLLAR,CLICKTHROUGH_1,IMPRESSION_1',
    granularity: 'TOTAL',
  }).toString();
  const rows = await pin<Record<string, unknown>[]>(
    token,
    `ad_accounts/${encodeURIComponent(link.accountId)}/campaigns/analytics?${query}`,
  ).catch((e) => {
    logger.info('pinterest ads: analytics unavailable', { error: (e as Error).message });
    return [] as Record<string, unknown>[];
  });
  for (const row of Array.isArray(rows) ? rows : []) {
    const read = pinterestRowNumbers(row);
    if (read) out.set(read.id, read.numbers);
  }
  return out;
}

/** Total Pinterest spend across the given campaigns, for the cost dashboard. */
export async function pinterestAdsSpend(campaignIds: string[]): Promise<number | null> {
  if (!campaignIds.length) return null;
  const numbers = await pinterestNumbers(campaignIds);
  if (!numbers.size) return null;
  return [...numbers.values()].reduce((sum, n) => sum + n.spend, 0);
}
