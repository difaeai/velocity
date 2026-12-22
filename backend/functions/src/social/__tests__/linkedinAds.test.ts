import { describe, expect, it } from 'vitest';

import { linkedinCampaignBody, linkedinCreativeBody, linkedinRowNumbers } from '../linkedinAds';

/**
 * These three are the whole of what decides money and what gets promoted, so
 * they are pure and pinned here. A campaign that came back ACTIVE, a budget in
 * the wrong currency, or a creative pointing at the wrong post would each spend
 * the advertiser's money without anybody approving it.
 */
describe('a LinkedIn sponsored-post campaign', () => {
  const start = Date.UTC(2026, 11, 23, 12);
  const body = linkedinCampaignBody({
    accountId: '512345678',
    groupId: '98765',
    name: 'Riders on your way · Islamabad',
    dailyBudget: 999,
    currency: 'PKR',
    days: 3,
    geo: 'urn:li:geo:104305776',
    startMs: start,
  });

  it('is created paused, so approval is what starts the spending', () => {
    expect(body.status).toBe('PAUSED');
    expect(linkedinCreativeBody({ accountId: '512345678', campaignId: '42', postUrn: 'urn:li:share:7' }).intendedStatus).toBe(
      'PAUSED',
    );
  });

  it('caps the spend at the daily budget, in the account’s own currency', () => {
    expect(body.dailyBudget).toEqual({ amount: '999.00', currencyCode: 'PKR' });
    // The bid never exceeds the cap, so the auction cannot outrun the budget.
    expect(Number(body.unitCost.amount)).toBeLessThanOrEqual(Number(body.dailyBudget.amount));
    expect(body.unitCost.currencyCode).toBe('PKR');
  });

  it('runs for the days asked for and targets the market by URN', () => {
    expect(body.runSchedule).toEqual({ start, end: start + 3 * 86_400_000 });
    expect(body.targetingCriteria.include.and[0]!.or['urn:li:adTargetingFacet:locations']).toEqual([
      'urn:li:geo:104305776',
    ]);
  });

  it('hangs off the account and group it was given, as sponsored URNs', () => {
    expect(body.account).toBe('urn:li:sponsoredAccount:512345678');
    expect(body.campaignGroup).toBe('urn:li:sponsoredCampaignGroup:98765');
    expect(body.type).toBe('SPONSORED_UPDATES');
  });

  it('points the creative at the post that is already up', () => {
    const creative = linkedinCreativeBody({ accountId: '512345678', campaignId: '42', postUrn: 'urn:li:share:7215' });
    expect(creative.inlineContent).toBe('urn:li:share:7215');
    expect(creative.campaign).toBe('urn:li:sponsoredCampaign:42');
  });
});

describe('reading LinkedIn’s analytics row', () => {
  it('finds the campaign id in the pivot and keeps the spend', () => {
    expect(
      linkedinRowNumbers({
        pivotValues: ['urn:li:sponsoredCampaign:778899'],
        costInLocalCurrency: '2500.75',
        clicks: 31,
        impressions: 4200,
      }),
    ).toEqual({ id: '778899', numbers: { spend: 2500.75, clicks: 31, impressions: 4200 } });
  });

  it('ignores a row that names no campaign rather than counting it as zero', () => {
    expect(linkedinRowNumbers({ pivotValues: ['urn:li:sponsoredAccount:1'], costInLocalCurrency: '99' })).toBeNull();
  });

  it('treats a missing metric as nothing spent, not as NaN', () => {
    expect(linkedinRowNumbers({ pivotValues: ['urn:li:sponsoredCampaign:5'] })).toEqual({
      id: '5',
      numbers: { spend: 0, clicks: 0, impressions: 0 },
    });
  });
});
