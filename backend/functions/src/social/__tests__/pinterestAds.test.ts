import { describe, expect, it } from 'vitest';

import {
  countryCode,
  microCurrency,
  pinterestAdBody,
  pinterestAdGroupBody,
  pinterestCampaignBody,
  pinterestRowNumbers,
} from '../pinterestAds';

/**
 * These are the whole of what decides money and what gets promoted, so they are
 * pure and pinned here. The two that would cost real money silently are the
 * micro-currency multiplier — a budget of 999 sent as 999 instead of 999000000
 * would run the campaign for a thousandth of a penny, and sent twice over would
 * run it for a million times the cap — and the country code, because Pinterest
 * targets by code and an unresolved market would otherwise mean everywhere.
 */
describe('a Pinterest Promoted Pin campaign', () => {
  const start = Date.UTC(2026, 11, 25, 12);
  const [campaign] = pinterestCampaignBody({ name: 'Riders on your way · Islamabad', dailyBudget: 999, days: 3, startMs: start });

  it('is created paused, so approval is what starts the spending', () => {
    expect(campaign!.status).toBe('PAUSED');
    expect(pinterestAdGroupBody({ campaignId: '1', name: 'n', country: 'PK', days: 3, startMs: start })[0]!.status).toBe('PAUSED');
    expect(pinterestAdBody({ adGroupId: '1', pinId: '7', name: 'n', creativeType: 'VIDEO' })[0]!.status).toBe('PAUSED');
  });

  it('caps the daily spend in micro currency, on the campaign', () => {
    expect(campaign!.daily_spend_cap).toBe(999_000_000);
    expect(microCurrency(0.5)).toBe(500_000);
    // Campaign budget optimization feeds the ad group, so a second budget there
    // would be a second cap: Pinterest refuses one, and it must not appear.
    expect(pinterestAdGroupBody({ campaignId: '1', name: 'n', country: 'PK', days: 3, startMs: start })[0]).not.toHaveProperty(
      'budget_in_micro_currency',
    );
  });

  it('runs for the days asked for, in whole seconds as Pinterest wants them', () => {
    expect(campaign!.start_time).toBe(start / 1000);
    expect(campaign!.end_time).toBe((start + 3 * 86_400_000) / 1000);
    expect(Number.isInteger(campaign!.start_time)).toBe(true);
  });

  it('buys clicks, and targets the country it was given', () => {
    expect(campaign!.objective_type).toBe('CONSIDERATION');
    const [group] = pinterestAdGroupBody({ campaignId: '552', name: 'n', country: 'PK', days: 3, startMs: start });
    expect(group!.billable_event).toBe('CLICKTHROUGH');
    expect(group!.campaign_id).toBe('552');
    expect(group!.targeting_spec).toEqual({ LOCATION: ['PK'] });
  });

  it('points the ad at the Pin that is already up, as the type that Pin really is', () => {
    const [ad] = pinterestAdBody({ adGroupId: '77', pinId: '248683279363458465', name: 'n', creativeType: 'REGULAR' });
    expect(ad!.pin_id).toBe('248683279363458465');
    expect(ad!.ad_group_id).toBe('77');
    expect(ad!.creative_type).toBe('REGULAR');
  });
});

describe('the country Pinterest will target', () => {
  it('takes a name and gives the ISO-2 code', () => {
    expect(countryCode('Pakistan')).toBe('PK');
    expect(countryCode('united kingdom')).toBe('GB');
  });

  it('takes a code as it stands', () => {
    expect(countryCode('pk')).toBe('PK');
  });

  it('refuses a market it cannot resolve rather than targeting everywhere', () => {
    expect(() => countryCode('Islamabad')).toThrow(/not one it knows/);
    expect(() => countryCode('  ')).toThrow(/Which country/);
  });
});

describe('reading Pinterest’s analytics row', () => {
  it('divides the micro-dollar spend back and keeps the counts', () => {
    expect(
      pinterestRowNumbers({ CAMPAIGN_ID: 778899, SPEND_IN_MICRO_DOLLAR: 2_500_750_000, CLICKTHROUGH_1: 31, IMPRESSION_1: 4200 }),
    ).toEqual({ id: '778899', numbers: { spend: 2500.75, clicks: 31, impressions: 4200 } });
  });

  it('ignores a row that names no campaign rather than counting it as zero', () => {
    expect(pinterestRowNumbers({ SPEND_IN_MICRO_DOLLAR: 99_000_000 })).toBeNull();
  });

  it('treats a missing metric as nothing spent, not as NaN', () => {
    expect(pinterestRowNumbers({ CAMPAIGN_ID: '5' })).toEqual({ id: '5', numbers: { spend: 0, clicks: 0, impressions: 0 } });
  });
});
