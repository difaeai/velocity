/**
 * LinkedIn ads for the current Vexa workspace.
 *
 * LinkedIn's Marketing API is a REST API, not an MCP server like X's, but the
 * shape the desk needs is the same: list the ad accounts a sign-in reaches,
 * put money behind a post that is already up, and read back what it cost.
 *
 * Two LinkedIn rules drive everything here:
 *
 * 1. **The token carries the ads scopes or nothing does.** They are fixed when
 *    the token is issued, so an account connected before the Advertising API
 *    grant cannot run ads however many times the desk retries — it has to be
 *    connected again. That is why every refusal here says so plainly.
 * 2. **Nothing starts spending by itself.** Every object is created PAUSED and
 *    only `setLinkedinAdStatus` moves it, so an approval step always sits
 *    between the desk and the money, exactly as it does for Meta and X.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';

import { loadCredentials } from './accounts';
import { sdb } from './workspace';

/** Pinned on purpose: LinkedIn dates its API and rejects an unknown version. */
const VERSION = '202411';
const REST = 'https://api.linkedin.com/rest';
const CONFIG_PATH = 'system/socialAds';

/** The ad account the desk runs LinkedIn campaigns on. Beside `x` on the same document. */
export interface LinkedInAdsLink {
  accountId: string;
  name: string;
  currency: string;
  connectedBy: string;
  connectedAtMs: number;
  lastError: string | null;
}

async function linkedinToken(): Promise<string> {
  const credentials = await loadCredentials('linkedin');
  if (!credentials?.accessToken) {
    throw new HttpsError('failed-precondition', 'Connect LinkedIn first, on Connected accounts.');
  }
  return credentials.accessToken;
}

async function li<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${REST}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'LinkedIn-Version': VERSION,
      'X-Restli-Protocol-Version': '2.0.0',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  const raw = await res.text();
  if (!res.ok) {
    // 403 on an ads path is almost always the scopes, not the account.
    const hint =
      res.status === 403
        ? ' Reconnect LinkedIn: this token was issued before the Advertising API was granted, and its scopes are fixed.'
        : '';
    const message = (() => {
      try { return (JSON.parse(raw) as { message?: string }).message ?? raw; } catch { return raw; }
    })();
    throw new HttpsError('failed-precondition', `LinkedIn refused this (${res.status}): ${message.slice(0, 300)}${hint}`);
  }
  return raw ? (JSON.parse(raw) as T) : ({} as T);
}

/** An id out of a write, which LinkedIn returns in a header rather than the body. */
const createdId = (res: { id?: string | number }): string => String(res.id ?? '');

/** The ad accounts this LinkedIn member can run campaigns on, for the console to pick from. */
export async function linkedinAdAccounts(): Promise<{ accountId: string; name: string; currency: string }[]> {
  const token = await linkedinToken();
  const answer = await li<{ elements?: { id?: number; name?: string; currency?: string; status?: string }[] }>(
    token,
    'adAccounts?q=search&search=(status:(values:List(ACTIVE,DRAFT)))',
  );
  return (answer.elements ?? [])
    .filter((a) => a.id)
    .map((a) => ({ accountId: String(a.id), name: a.name || String(a.id), currency: a.currency ?? '' }));
}

/** The ad account the desk was told to use, with a fresh token. */
async function linkedinAccess(): Promise<{ link: LinkedInAdsLink; token: string }> {
  const cfg = await sdb.doc(CONFIG_PATH).get();
  const link = cfg.get('linkedin') as LinkedInAdsLink | null | undefined;
  if (!link?.accountId) {
    throw new HttpsError('failed-precondition', 'No LinkedIn ad account is connected. Choose one on Connected accounts.');
  }
  return { link, token: await linkedinToken() };
}

/**
 * The geo URN for a market name. LinkedIn targets by URN, never by name, and
 * guessing one silently targets the wrong country, so it is always looked up.
 */
export async function linkedinGeo(token: string, market: string): Promise<string> {
  const answer = await li<{ elements?: { urn?: string; name?: { value?: string } }[] }>(
    token,
    `adTargetingEntities?q=typeahead&query=${encodeURIComponent(market)}&facet=${encodeURIComponent(
      'urn:li:adTargetingFacet:locations',
    )}`,
  );
  const hit = (answer.elements ?? []).find((e) => e.urn?.startsWith('urn:li:geo:'));
  if (!hit?.urn) throw new HttpsError('failed-precondition', `LinkedIn does not know the market "${market}".`);
  return hit.urn;
}

/**
 * The body of a sponsored-post campaign. Pure, and exported for its test:
 * everything that decides what gets spent lives here.
 *
 * `unitCost` is the bid LinkedIn needs for a manual-bid campaign; the daily
 * budget is the real cap, so the bid is set to the daily budget and LinkedIn
 * never spends past the cap whatever the auction does.
 */
export function linkedinCampaignBody(p: {
  accountId: string;
  groupId: string;
  name: string;
  dailyBudget: number;
  currency: string;
  days: number;
  geo: string;
  startMs: number;
}) {
  return {
    account: `urn:li:sponsoredAccount:${p.accountId}`,
    campaignGroup: `urn:li:sponsoredCampaignGroup:${p.groupId}`,
    name: p.name.slice(0, 200),
    type: 'SPONSORED_UPDATES',
    objectiveType: 'ENGAGEMENT',
    costType: 'CPM',
    creativeSelection: 'OPTIMIZED',
    // Paused, always: approval is what starts the spending.
    status: 'PAUSED',
    dailyBudget: { amount: p.dailyBudget.toFixed(2), currencyCode: p.currency },
    unitCost: { amount: p.dailyBudget.toFixed(2), currencyCode: p.currency },
    locale: { country: 'US', language: 'en' },
    runSchedule: { start: p.startMs, end: p.startMs + p.days * 86_400_000 },
    targetingCriteria: { include: { and: [{ or: { 'urn:li:adTargetingFacet:locations': [p.geo] } }] } },
  };
}

/** The creative that points a campaign at a post that is already up. Pure. */
export function linkedinCreativeBody(p: { accountId: string; campaignId: string; postUrn: string }) {
  return {
    account: `urn:li:sponsoredAccount:${p.accountId}`,
    campaign: `urn:li:sponsoredCampaign:${p.campaignId}`,
    inlineContent: p.postUrn,
    intendedStatus: 'PAUSED',
  };
}

/**
 * Put money behind a LinkedIn post that is already up. Everything it creates is
 * PAUSED, so this prepares a campaign and never starts one.
 */
export async function promoteOnLinkedIn(input: {
  accountId: string;
  postUrn: string;
  budget: number;
  currency: string;
  days: number;
  name: string;
  market: string;
}) {
  const { link, token } = await linkedinAccess();
  if (input.accountId !== link.accountId) {
    throw new HttpsError('failed-precondition', 'The selected LinkedIn ad account changed. Review the campaign again.');
  }
  if (link.currency && link.currency !== input.currency) {
    throw new HttpsError(
      'failed-precondition',
      `This LinkedIn ad account bills in ${link.currency}, not ${input.currency}. LinkedIn cannot convert a budget.`,
    );
  }
  const geo = await linkedinGeo(token, input.market);
  const startMs = Math.ceil(Date.now() / 3_600_000) * 3_600_000;

  const groupId = createdId(
    await li<{ id?: string | number }>(token, 'adCampaignGroups', {
      method: 'POST',
      body: JSON.stringify({
        account: `urn:li:sponsoredAccount:${link.accountId}`,
        name: input.name.slice(0, 200),
        status: 'PAUSED',
        runSchedule: { start: startMs, end: startMs + input.days * 86_400_000 },
      }),
    }),
  );
  if (!groupId) throw new HttpsError('failed-precondition', 'LinkedIn created no campaign group.');

  const campaignId = createdId(
    await li<{ id?: string | number }>(token, 'adCampaigns', {
      method: 'POST',
      body: JSON.stringify(
        linkedinCampaignBody({
          accountId: link.accountId, groupId, name: input.name,
          dailyBudget: input.budget, currency: input.currency, days: input.days, geo, startMs,
        }),
      ),
    }),
  );
  if (!campaignId) throw new HttpsError('failed-precondition', 'LinkedIn created no campaign.');

  await li(token, 'creatives', {
    method: 'POST',
    body: JSON.stringify(linkedinCreativeBody({ accountId: link.accountId, campaignId, postUrn: input.postUrn })),
  });

  return {
    docId: `li-${campaignId}`,
    accountId: link.accountId,
    groupId,
    postUrn: input.postUrn,
    endMs: startMs + input.days * 86_400_000,
  };
}

/** Run, pause or end a LinkedIn campaign and the group that holds it. */
export async function setLinkedinAdStatus(campaignId: string, what: 'run' | 'pause' | 'end', groupId?: string): Promise<void> {
  const token = await linkedinToken();
  const status = what === 'run' ? 'ACTIVE' : what === 'pause' ? 'PAUSED' : 'COMPLETED';
  const patch = (value: string) => ({
    method: 'POST',
    headers: { 'X-RestLi-Method': 'PARTIAL_UPDATE' },
    body: JSON.stringify({ patch: { $set: { status: value } } }),
  });
  // The group gates the campaign: a paused group never spends, whatever the
  // campaign says, so running means running both.
  if (groupId && what !== 'pause') await li(token, `adCampaignGroups/${groupId}`, patch(status)).catch((e) => {
    logger.info('linkedin ads: the campaign group would not move', { error: (e as Error).message });
  });
  await li(token, `adCampaigns/${campaignId}`, patch(status));
  if (groupId && what === 'pause') await li(token, `adCampaignGroups/${groupId}`, patch('PAUSED')).catch(() => undefined);
}

interface Numbers {
  spend: number;
  clicks: number;
  impressions: number;
}

/** LinkedIn's analytics row, in the desk's currency. Pure. */
export function linkedinRowNumbers(row: {
  pivotValues?: string[];
  costInLocalCurrency?: string | number;
  clicks?: number;
  impressions?: number;
}): { id: string; numbers: Numbers } | null {
  const urn = (row.pivotValues ?? []).find((v) => v.startsWith('urn:li:sponsoredCampaign:'));
  if (!urn) return null;
  return {
    id: urn.split(':').pop()!,
    numbers: {
      spend: Number(row.costInLocalCurrency ?? 0) || 0,
      clicks: Number(row.clicks ?? 0) || 0,
      impressions: Number(row.impressions ?? 0) || 0,
    },
  };
}

/** What each campaign has cost so far, by campaign id. */
export async function linkedinNumbers(ids: string[]): Promise<Map<string, Numbers>> {
  const out = new Map<string, Numbers>();
  if (!ids.length) return out;
  const token = await linkedinToken();
  const start = new Date(Date.now() - 90 * 86_400_000);
  const range =
    `(start:(year:${start.getUTCFullYear()},month:${start.getUTCMonth() + 1},day:${start.getUTCDate()}))`;
  const list = `List(${ids.map((id) => `urn%3Ali%3AsponsoredCampaign%3A${id}`).join(',')})`;
  const answer = await li<{ elements?: Parameters<typeof linkedinRowNumbers>[0][] }>(
    token,
    `adAnalytics?q=analytics&pivot=CAMPAIGN&timeGranularity=ALL&dateRange=${range}&campaigns=${list}` +
      '&fields=costInLocalCurrency,clicks,impressions,pivotValues',
  ).catch((e) => {
    logger.info('linkedin ads: analytics unavailable', { error: (e as Error).message });
    return {} as { elements?: Parameters<typeof linkedinRowNumbers>[0][] };
  });
  for (const row of answer.elements ?? []) {
    const read = linkedinRowNumbers(row);
    if (read) out.set(read.id, read.numbers);
  }
  return out;
}

/** Total LinkedIn spend across the given campaigns, for the cost dashboard. */
export async function linkedinAdsSpend(campaignIds: string[]): Promise<number | null> {
  if (!campaignIds.length) return null;
  const numbers = await linkedinNumbers(campaignIds);
  if (!numbers.size) return null;
  return [...numbers.values()].reduce((sum, n) => sum + n.spend, 0);
}
