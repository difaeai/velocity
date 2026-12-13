/** X Ads MCP client for the current Vexa workspace. */
import { db } from '../lib/firebase';
import { HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';

import { loadCredentials } from './accounts';
import { metricsFrom, type AdMetrics } from './adsExpert';
import { inCurrency } from './googleAds';
import { captionForX, xAccessToken } from './platforms';
import { open, seal, type SealedSecret } from './secrets';
import { sdb } from './workspace';

const ADS_MCP = 'https://ads-api.x.com/mcp';
const CONFIG_PATH = 'system/socialAds';
export const X_ADS_SECRET = 'system/socialAds/secret/xOAuth';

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
  const events = raw.trim().split(/\r?\n\r?\n/);
  const text = /^data:/m.test(raw)
    ? events.map((frame) => frame.split(/\r?\n/).filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart()).join('\n'))
      .find((data) => {
        try { const msg = JSON.parse(data); return msg.result !== undefined || msg.error !== undefined; } catch { return false; }
      }) ?? ''
    : raw.trim();
  let body: {
    error?: { message?: string };
    result?: { tools?: XTool[]; nextCursor?: string; isError?: boolean; structuredContent?: unknown; content?: { type?: string; text?: string }[] };
  };
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    throw new Error(`X Ads answered with something that is not JSON: ${raw.slice(0, 200)}`);
  }
  if (body.error) throw new Error(body.error.message || 'X Ads refused the call.');
  if (!body.result) throw new Error('X Ads returned no result.');
  if (body.result.tools) return body.result;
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
async function rpc<T>(token: string, method: string, params: Record<string, unknown>): Promise<T> {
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
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (e) {
    throw new Error(`X Ads could not be reached: ${(e as Error).message}`);
  }
  const raw = await res.text();
  if (res.status === 403) {
    throw new Error(
      'X denied ads access. Reconnect X with ads permissions and check your ad account role. The Vexa administrator can check Ads Project enrollment.',
    );
  }
  if (res.status === 401) throw new Error('X refused the ads token. Connect X again — the ads scopes need a fresh sign-in.');
  if (!res.ok) throw new Error(`X Ads returned HTTP ${res.status}: ${raw.slice(0, 200)}`);
  return parseMcp(raw) as T;
}

export function xAdsTool<T>(token: string, name: string, args: Record<string, unknown>): Promise<T> {
  return rpc(token, 'tools/call', { name, arguments: args });
}

interface XTool {
  name: string;
  inputSchema: { properties?: Record<string, { type?: string }>; required?: string[] };
}

// The gateway publishes the accepted arguments for this grant at runtime.
async function discoverTools(token: string): Promise<Map<string, XTool>> {
  const tools = new Map<string, XTool>();
  let cursor: string | undefined;
  do {
    const page = await rpc<{ tools: XTool[]; nextCursor?: string }>(token, 'tools/list', cursor ? { cursor } : {});
    for (const tool of page.tools) tools.set(tool.name, tool);
    cursor = page.nextCursor;
  } while (cursor);
  return tools;
}

export function toolArgs(tool: XTool, values: Record<string, unknown>): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(tool.inputSchema.properties ?? {})) {
    const value = values[key];
    if (value === undefined) continue;
    // Post IDs are 64-bit and must never be rounded by JavaScript.
    if (prop.type === 'integer' || prop.type === 'number') {
      const n = Number(value);
      if (!Number.isSafeInteger(n)) throw new Error(`X requires an unsupported numeric value for ${key}.`);
      args[key] = n;
    } else {
      args[key] = prop.type === 'array' && !Array.isArray(value) ? [value] : value;
    }
  }
  for (const key of tool.inputSchema.required ?? []) {
    if (!(key in args)) throw new Error(`X requires ${key} for ${tool.name}.`);
  }
  return args;
}

/** New ads-only desks use their own Ads grant. Existing social connections reuse their workspace token. */
async function xToken(): Promise<string> {
  const ref = sdb.doc(X_ADS_SECRET);
  const snap = await ref.get();
  if (snap.exists) {
    if (snap.get('expiresMs') > Date.now() + 60_000) return open(snap.get('access') as SealedSecret);
    const lease = Date.now() + 90_000;
    const grant = await db.runTransaction(async (tx) => {
      const current = await tx.get(ref);
      if (!current.exists) throw new Error('Reconnect X Ads.');
      if (current.get('expiresMs') > Date.now() + 60_000) return { access: open(current.get('access') as SealedSecret) };
      if (current.get('refreshUntil') > Date.now()) throw new Error('X Ads is renewing this connection. Try again in a moment.');
      tx.update(ref, { refreshUntil: lease });
      return { refresh: open(current.get('refresh') as SealedSecret), id: current.get('clientId') as string, secret: open(current.get('secret') as SealedSecret) };
    });
    if (grant.access !== undefined) return grant.access;
    return xAccessToken({ accessToken: grant.refresh!, clientId: grant.id, clientSecret: grant.secret }, async (renewed) => {
      await db.runTransaction(async (tx) => {
        const current = await tx.get(ref);
        if (current.get('refreshUntil') !== lease) throw new Error('The X Ads connection changed. Try again.');
        tx.update(ref, { access: seal(renewed.access), refresh: seal(renewed.replacement || grant.refresh!),
          expiresMs: renewed.expiresMs, refreshUntil: 0 });
      });
    });
  }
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
      currency: (await fundingInstrument(token, a.id).catch(() => null))?.currency ?? '',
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
  const usable = list.find((f) => f.able_to_fund !== false && !f.deleted && f.id && f.currency);
  if (!usable) {
    throw new Error('That X ad account has no funding source. Add a payment method on business.x.com first.');
  }
  return { id: usable.id, currency: usable.currency! };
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
  const match = found.find((r) => r.name?.trim().toLowerCase() === market.trim().toLowerCase());
  const id = match?.targeting_value ?? match?.id;
  if (!id) throw new Error(`X does not list ${market} as a country it can target.`);
  return id;
}

const idOf = (answer: unknown): string => {
  const root = answer as { id?: unknown; id_str?: string; data?: { id?: unknown; id_str?: string } } | null;
  const row = root?.data ?? root;
  const id = row?.id_str || row?.id;
  if (typeof id === 'string' && /^[a-zA-Z0-9]+$/.test(id)) return id;
  if (typeof id === 'number' && Number.isSafeInteger(id)) return String(id);
  throw new Error('X did not return a usable identifier.');
};

/** Prepare a paused campaign and return the identifiers needed for approval. */
export async function promoteOnX(input: {
  tweetId?: string; adText?: string; authorId?: string; budget: number; currency: string; days: number;
  name: string; market: string; accountId: string;
}) {
  if (input.adText && (/\b(?:https?:\/\/|www\.|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/|\b))/i.test(input.adText))) {
    throw new Error('Remove the link from the X ad text.');
  }
  const { link, token } = await xAccess();
  if (input.accountId !== link.accountId) throw new Error('The selected X ad account changed. Review the campaign again.');
  const funding = await fundingInstrument(token, link.accountId);
  const budget = inCurrency(input.budget, input.currency, funding.currency);
  if (budget == null) throw new Error(`Cannot convert ${input.currency} to ${funding.currency}.`);
  const location = await countryId(token, input.market);
  const tools = await discoverTools(token);
  function prepare(name: string, values: Record<string, unknown>) {
    const tool = tools.get(name);
    if (!tool) throw new Error(`X did not grant access to ${name}. Reconnect X Ads.`);
    return toolArgs(tool, values);
  }
  const account = { account_id: link.accountId };
  const limits = xCampaignArgs({ accountId: link.accountId, name: input.name, fundingInstrumentId: funding.id, dailyBudget: budget, days: input.days });
  const startMs = Math.ceil(Date.now() / 3_600_000) * 3_600_000;
  const endMs = startMs + input.days * 86_400_000;
  const line = xLineItemArgs({ accountId: link.accountId, campaignId: '', name: input.name, startMs, endMs });
  const campaignArgs = prepare('create_campaign', { ...line, ...limits, entity_status: 'PAUSED' });
  const lineArgs = prepare('create_line_item', { ...limits, ...line, entity_status: 'PAUSED' });
  for (const field of ['daily_budget_amount_local_micro', 'total_budget_amount_local_micro', 'end_time']) {
    if (!(field in campaignArgs || field in lineArgs)) throw new Error(`X cannot enforce ${field} for this campaign.`);
  }
  let creative: Record<string, unknown> | undefined;
  if (!input.tweetId) {
    const profile = await sdb.doc('socialAccounts/x').get();
    const author = input.authorId ?? (profile.get('status') === 'connected' ? profile.get('externalId') : undefined);
    if (!author && tools.get('create_ad_post')?.inputSchema.required?.includes('as_user_id')) {
      throw new Error('Enter the advertiser’s numeric X user ID under Ad text, or select an existing X post.');
    }
    creative = prepare('create_ad_post', { ...account, text: captionForX(input.adText ?? ''), as_user_id: author, nullcast: true });
    if (!creative.text) throw new Error('X cannot create the requested ad text.');
  }
  const campaignId = idOf(await xAdsTool(token, 'create_campaign', campaignArgs));
  const lineItemId = idOf(await xAdsTool(token, 'create_line_item', { ...lineArgs, campaign_id: campaignId }));
  const targetArgs = prepare('add_targeting_criterion', {
    ...account, line_item_id: lineItemId, operator_type: 'EQ', targeting_type: 'LOCATION', targeting_value: location,
  });
  if (!('targeting_value' in targetArgs)) throw new Error('X cannot apply the requested country.');
  await xAdsTool(token, 'add_targeting_criterion', targetArgs);
  const tweetId = input.tweetId ?? idOf(await xAdsTool(token, 'create_ad_post', creative!));
  const args = prepare('promote_post', { ...account, line_item_id: lineItemId, post_id: tweetId, tweet_id: tweetId, tweet_ids: tweetId, post_ids: tweetId });
  if (!['tweet_id', 'tweet_ids', 'post_id', 'post_ids'].some((k) => k in args)) throw new Error('X did not identify the post field for promotion.');
  await xAdsTool(token, 'promote_post', args);
  return { docId: `x-${campaignId}`, accountId: link.accountId, lineItemId, tweetId, endMs };
}

export async function setXAdStatus(campaignId: string, what: 'run' | 'pause' | 'end', accountId?: string, lineItemId?: string): Promise<void> {
  const token = await xToken();
  const selectedId = accountId ?? (await sdb.doc(CONFIG_PATH).get()).get('x.accountId');
  if (!selectedId) throw new Error('Reconnect the X ad account that owns this campaign.');
  const account = { account_id: selectedId };
  const args = { ...account, campaign_id: campaignId };
  if (what === 'run') {
    // Older rows did not store the line item. Only adopt an unambiguous match.
    if (!lineItemId) {
      const items = rows<{ id: string; campaign_id: string; deleted?: boolean }>(
        await xAdsTool(token, 'list_line_items', { ...account, campaign_ids: campaignId }),
      ).filter((item) => item.campaign_id === campaignId && !item.deleted);
      if (items.length !== 1) throw new Error('Cannot identify the line item to activate on X.');
      lineItemId = items[0].id;
    }
    await xAdsTool(token, 'activate_line_item', { ...account, line_item_id: lineItemId });
    await xAdsTool(token, 'activate_campaign', args);
  } else {
    await xAdsTool(token, 'update_campaign', { ...args, entity_status: 'PAUSED' });
  }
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
