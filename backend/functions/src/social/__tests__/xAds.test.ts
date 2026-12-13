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

import { micros, xCampaignBody, xLineItemBody, xRowNumbers, xTime } from '../xAds';

describe('what X is told', () => {
  it('sends money as integer micros, and a total that is the day times the days', () => {
    const body = xCampaignBody({ name: 'Pehli ride muft', fundingInstrumentId: 'fi1', dailyBudget: 999, days: 3, launch: true });
    expect(body.daily_budget_amount_local_micro).toBe('999000000');
    expect(body.total_budget_amount_local_micro).toBe('2997000000');
    expect(body.entity_status).toBe('ACTIVE');
    // X's own example: $5.50 is 5500000.
    expect(micros(5.5)).toBe('5500000');
    expect(micros(0.0000004)).toBe('0');
  });

  it('starts paused when the desk was told to ask first, and never without an end', () => {
    expect(xCampaignBody({ name: 'n', fundingInstrumentId: 'fi1', dailyBudget: 300, days: 1, launch: false }).entity_status).toBe('PAUSED');
    const line = xLineItemBody({ campaignId: 'c1', name: 'n', startMs: Date.UTC(2026, 11, 13, 9, 41), endMs: Date.UTC(2026, 11, 16, 9, 41), launch: false });
    expect(line.entity_status).toBe('PAUSED');
    // Whole hours, which is all X's scheduling takes.
    expect(line.start_time).toBe('2026-12-13T09:00:00Z');
    expect(line.end_time).toBe('2026-12-16T09:00:00Z');
    expect(xTime(Date.UTC(2026, 11, 13, 23, 59, 59))).toBe('2026-12-13T23:00:00Z');
  });

  it('promotes the post on X itself, never on other people’s apps', () => {
    const line = xLineItemBody({ campaignId: 'c1', name: 'n', startMs: 0, endMs: 86_400_000, launch: true });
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
