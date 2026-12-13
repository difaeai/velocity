/**
 * Ads on X.
 *
 * X's ad product is a promoted post, so the whole job is four calls in the
 * right order against an account whose money source has to be found first —
 * and every one of them spends real money, which is why these are checked
 * before X has ever seen them.
 *
 * Three things here would cost the owner money or confuse an account:
 * budgets are integer micros of the *ad account's* currency (not the desk's),
 * a campaign must carry a total as well as a daily budget or a stuck desk is
 * an open tap, and a half-made campaign must be removed again rather than left
 * sitting in ads.x.com.
 */
import { describe, expect, it } from 'vitest';

import { micros, parseMcp, xCampaignArgs, xLineItemArgs, xRowNumbers, xTime } from '../xAds';

describe('what X is told', () => {
  it('sends money as integer micros, and a total that is the day times the days', () => {
    const body = xCampaignArgs({ accountId: 'acc1', name: 'Pehli ride muft', fundingInstrumentId: 'fi1', dailyBudget: 999, days: 3 });
    expect(body.daily_budget_amount_local_micro).toBe('999000000');
    expect(body.total_budget_amount_local_micro).toBe('2997000000');
    // X's own example: $5.50 is 5500000.
    expect(micros(5.5)).toBe('5500000');
    expect(micros(0.0000004)).toBe('0');
  });

  it('never asks for a campaign without an end, on whole hours', () => {
    const line = xLineItemArgs({ accountId: 'acc1', campaignId: 'c1', name: 'n', startMs: Date.UTC(2026, 11, 13, 9, 41), endMs: Date.UTC(2026, 11, 16, 9, 41) });
    // Whole hours, which is all X's scheduling takes.
    expect(line.start_time).toBe('2026-12-13T09:00:00Z');
    expect(line.end_time).toBe('2026-12-16T09:00:00Z');
    expect(xTime(Date.UTC(2026, 11, 13, 23, 59, 59))).toBe('2026-12-13T23:00:00Z');
  });

  it('promotes the post on X itself, never on other people’s apps', () => {
    const line = xLineItemArgs({ accountId: 'acc1', campaignId: 'c1', name: 'n', startMs: 0, endMs: 86_400_000 });
    expect(line.product_type).toBe('PROMOTED_TWEETS');
    expect(line.objective).toBe('ENGAGEMENTS');
    expect(line.placements).toBe('TWITTER_TIMELINE');
    expect(line.placements).not.toContain('PUBLISHER_NETWORK');
    expect(line.bid_strategy).toBe('AUTO');
  });
});

describe('what X reports back', () => {
  it('reads spend out of micros and converts it into the desk’s currency', () => {
    const row = {
      id: 'c1',
      id_data: [{ metrics: { billed_charge_local_micro: [1_500_000], impressions: [4200], url_clicks: [37], engagements: [90] } }],
    };
    expect(xRowNumbers(row, 'USD', 'PKR')).toEqual({ spend: 1.5 * 280, clicks: 37, impressions: 4200 });
    // Same currency, nothing converted.
    expect(xRowNumbers(row, 'PKR', 'PKR').spend).toBe(1.5);
  });

  it('counts engagements as the result when X reports no clicks, and nothing at all as zero', () => {
    const noClicks = { id: 'c1', id_data: [{ metrics: { impressions: [10], engagements: [4] } }] };
    expect(xRowNumbers(noClicks, 'PKR', 'PKR').clicks).toBe(4);
    expect(xRowNumbers(undefined, 'PKR', 'PKR')).toEqual({ spend: 0, clicks: 0, impressions: 0 });
    // A metric X returns as null is not a crash.
    expect(xRowNumbers({ id: 'c1', id_data: [{ metrics: { impressions: null } }] }, 'PKR', 'PKR').impressions).toBe(0);
  });
});

/**
 * X frames an MCP reply as SSE even for one call, and a tool that refused comes
 * back as a *successful* HTTP 200 with `isError` and its sentence inside the
 * content. Both would otherwise read as "it worked".
 */
describe('reading what X said', () => {
  const sse = (body: unknown) => `event: message\ndata: ${JSON.stringify(body)}\n\n`;

  it('reads the tool answer out of the SSE frame, whether it is structured or text', () => {
    expect(
      parseMcp(sse({ jsonrpc: '2.0', id: 1, result: { structuredContent: { id: 'camp1' } } })),
    ).toEqual({ id: 'camp1' });
    expect(
      parseMcp(sse({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '{"id":"line1"}' }] } })),
    ).toEqual({ id: 'line1' });
    // Plain JSON, no SSE framing: also fine.
    expect(parseMcp('{"jsonrpc":"2.0","id":1,"result":{"structuredContent":[{"id":"a"}]}}')).toEqual([{ id: 'a' }]);
  });

  it('treats a refusal as a failure, with X’s own words, even at HTTP 200', () => {
    expect(() =>
      parseMcp(sse({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: 'FUNDING_INSTRUMENT_NOT_FOUND' }] } })),
    ).toThrow(/FUNDING_INSTRUMENT_NOT_FOUND/);
    expect(() => parseMcp(sse({ jsonrpc: '2.0', id: 1, error: { message: 'tool not found' } }))).toThrow(/tool not found/);
    expect(() => parseMcp('<html>bad gateway</html>')).toThrow(/not JSON/);
  });
});
