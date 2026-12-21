/**
 * What a campaign idea promises has to be arithmetic, not a model's guess.
 *
 * Three things are worth being sure of: the figures under an idea come from the
 * campaign's own budget and the yardstick (and say "unknown" rather than zero
 * when the campaign has no week yet), "the competition is not running this" is
 * only ever said about ads we have actually read, and the model's answer is
 * taken apart safely — a missing hook drops the idea rather than padding the
 * list with a blank one.
 */
import { describe, expect, it } from 'vitest';

import { competitorsRunning, ideaNumbers, normaliseIdeas, IDEA_COUNT } from '../campaignIdeas';
import { marketBenchmarks, type AdMetrics } from '../adsExpert';
import type { CompetitorAd } from '../competitorAds';

const bench = marketBenchmarks('PKR')!;

const week = (over: Partial<AdMetrics> = {}): AdMetrics => ({
  spend: 7000,
  impressions: 60_000,
  reach: 40_000,
  frequency: 1.5,
  linkClicks: 700,
  ctr: 1.1,
  cpc: 10,
  cpm: 116,
  results: 700,
  costPerResult: 10,
  ...over,
});

const ad = (over: Partial<CompetitorAd> = {}): CompetitorAd => ({
  atMs: Date.now(),
  competitor: 'Rival',
  text: 'Free delivery across Lahore',
  startedOn: null,
  daysRunning: 40,
  versions: null,
  libraryId: null,
  hook: 'Free delivery in Lahore',
  offer: 'Free delivery',
  angle: 'convenience',
  lesson: 'Delivery promise answers the one worry',
  source: 'library',
  engine: 'test',
  ...over,
});

describe('what an idea could buy', () => {
  it('turns a daily budget into reach and results at the yardstick', () => {
    const n = ideaNumbers({ objective: 'traffic', dailyBudget: 999, bench, currency: 'PKR', week: week() });
    // Rs 999 a day at a typical CPM of 120 is about 8,325 people.
    expect(n.reachPerDay).toBe(Math.round((999 / 120) * 1000));
    // Traffic is bid per click: Rs 999 at Rs 9 a click.
    expect(n.resultsPerDay).toBe(111);
    expect(n.costPerResult).toBe(9);
    expect(n.resultLabel).toBe('link clicks');
    expect(n.campaignCostPerResult).toBe(10);
  });

  it('prices awareness per person and engagement per engagement', () => {
    expect(ideaNumbers({ objective: 'awareness', dailyBudget: 1200, bench, currency: 'PKR' }).costPerResult).toBe(0.12);
    expect(ideaNumbers({ objective: 'engagement', dailyBudget: 1200, bench, currency: 'PKR' }).costPerResult).toBe(1.2);
  });

  it('says it does not know what the campaign pays rather than Rs 0', () => {
    expect(ideaNumbers({ objective: 'traffic', dailyBudget: 500, bench, currency: 'PKR' }).campaignCostPerResult).toBeNull();
    expect(
      ideaNumbers({ objective: 'traffic', dailyBudget: 500, bench, currency: 'PKR', week: week({ results: 0, costPerResult: 0 }) })
        .campaignCostPerResult,
    ).toBeNull();
  });
});

describe('whether the competition already runs it', () => {
  it('counts an ad that shares the angle, and names who', () => {
    const out = competitorsRunning({ angle: 'convenience delivery', hook: 'Delivered in Lahore today' }, [ad()]);
    expect(out.running).toBe(1);
    expect(out.examples).toEqual(['Rival']);
    expect(out.seen).toBe(1);
  });

  it('does not count a single shared word as a match', () => {
    const out = competitorsRunning({ angle: 'wedding season', hook: 'Lahore brides book early' }, [ad()]);
    expect(out.running).toBe(0);
  });

  it('says nothing either way when no competitor ad has been read', () => {
    const out = competitorsRunning({ angle: 'price', hook: 'Half the fare tonight' }, []);
    expect(out).toEqual({ running: 0, examples: [], seen: 0 });
  });
});

describe('reading the model back', () => {
  const numbers = ideaNumbers({ objective: 'traffic', dailyBudget: 999, bench, currency: 'PKR' });
  const none = () => ({ running: 0, examples: [], seen: 0 });

  it('keeps at most ten, numbered in order', () => {
    const raw = Array.from({ length: 14 }, (_, i) => ({ hook: `Hook ${i}`, angle: 'price' }));
    const out = normaliseIdeas(raw, none, numbers, 'Winter drop');
    expect(out).toHaveLength(IDEA_COUNT);
    expect(out.map((i) => i.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('drops an idea with no hook instead of inventing one', () => {
    const out = normaliseIdeas([{ hook: '' }, { angle: 'price' }, { hook: 'Real hook' }], none, numbers, 'Winter drop');
    expect(out).toHaveLength(1);
    expect(out[0].hook).toBe('Real hook');
  });

  it('writes a brief that could be run from when the model left one out', () => {
    const [idea] = normaliseIdeas([{ hook: 'Two days only', angle: 'urgency', audience: 'brides' }], none, numbers, 'Winter drop');
    expect(idea.brief).toContain('Winter drop');
    expect(idea.brief).toContain('Two days only');
    expect(idea.brief).toContain('brides');
  });

  it('refuses a format it does not know and survives rubbish', () => {
    const [idea] = normaliseIdeas([{ hook: 'A hook', format: 'hologram' }], none, numbers, 'X');
    expect(idea.format).toBe('image');
    expect(normaliseIdeas('not a list', none, numbers, 'X')).toEqual([]);
    expect(normaliseIdeas([null, 7], none, numbers, 'X')).toEqual([]);
  });

  it('carries the figures onto every idea, so none is shown without them', () => {
    const out = normaliseIdeas([{ hook: 'A' }, { hook: 'B' }], none, numbers, 'X');
    expect(out.every((i) => i.numbers.costPerResult === 9)).toBe(true);
  });
});
