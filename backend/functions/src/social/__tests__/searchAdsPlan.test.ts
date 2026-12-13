/**
 * The search-ads plan Vexa hands over — it must never break the two limits a
 * real Google ad is rejected for, and it must say so when the page gave it
 * nothing to work from.
 */
import { describe, expect, it } from 'vitest';

import { searchAdsPlan } from '../seoAgent';

const PAGE = `<!doctype html><html lang="en"><head>
<title>Bridal lehenga tailoring in Lahore | Noor Couture</title>
<meta name="description" content="Hand-stitched bridal lehenga and sharara tailoring in Gulberg, Lahore. Fittings in three weeks, delivery across Punjab.">
</head><body>
<h1>Bridal lehenga tailoring in Lahore</h1>
<h2>Sharara and gharara stitching</h2>
<h2>Fittings in three weeks</h2>
<p>We have stitched bridal wear in Gulberg since 2009. Every piece is cut to your own measurements and fitted twice before it leaves the shop.</p>
</body></html>`;

describe('searchAdsPlan', () => {
  it('pulls keywords and ad text from the page, inside Google’s limits', () => {
    const plan = searchAdsPlan({ url: 'https://noorcouture.pk/bridal', html: PAGE });

    expect(plan.keywords.length).toBeGreaterThanOrEqual(4);
    expect(plan.keywords).toContain('bridal lehenga tailoring in lahore');
    // Stopwords are trimmed off the ends, never left dangling.
    expect(plan.keywords.every((k) => !/^(in|and|the) | (in|and|the)$/.test(k))).toBe(true);

    expect(plan.headlines.length).toBeGreaterThanOrEqual(3);
    expect(plan.headlines.every((h) => h.length <= 30)).toBe(true);
    expect(plan.descriptions.length).toBeGreaterThan(0);
    expect(plan.descriptions.every((d) => d.length <= 90)).toBe(true);

    expect(plan.negatives).toContain('free');
    expect(plan.landing).toBe('https://noorcouture.pk/bridal');
    // A deep landing page is right, so it is not flagged.
    expect(plan.gaps.join(' ')).not.toContain('home page');
  });

  it('says what a bare page did not give it, instead of inventing ad copy', () => {
    const plan = searchAdsPlan({ url: 'https://example.com/', html: '<html><body><p>Hi.</p></body></html>' });

    expect(plan.keywords.length).toBe(0);
    const gaps = plan.gaps.join(' ');
    expect(gaps).toContain('no title');
    expect(gaps).toContain('meta description');
    expect(gaps).toContain('too little text');
    expect(gaps).toContain('home page');
    // Still inside the limits, whatever it managed to salvage.
    expect(plan.headlines.every((h) => h.length <= 30)).toBe(true);
  });
});
