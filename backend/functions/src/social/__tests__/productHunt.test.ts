/**
 * Product Hunt's pure half.
 *
 * Everything the search does is network, but nothing the search does decides
 * what the owner is told is a winner: `scoreProduct` does, over numbers a page
 * actually stated, and `readVendor` / `readProduct` decide which of those
 * numbers are allowed to count at all. Those are the honesty of the feature, so
 * those are what is tested.
 *
 * What would fail quietly in production if these regressed, in the order it
 * would cost somebody money:
 *
 *  - a five-star rating from three reviews scoring like a five-star rating from
 *    fifty thousand, which is the exact trap a first-time seller falls into;
 *  - a star average with no review count behind it being shown as evidence;
 *  - a product sourced for more than it sells for scoring as a healthy margin;
 *  - "nobody sells this here" being read as an opportunity rather than a warning;
 *  - a made-up vendor address appearing beside a real price;
 *  - a score built on one check reading identically to one built on four.
 */
import { describe, expect, it } from 'vitest';

import {
  believableListing,
  currencyFor,
  isSupplySource,
  num,
  priceCeiling,
  rankProducts,
  readVendor,
  scoreProduct,
  type HuntProduct,
  type ProductSignals,
} from '../productHunt';

const signals = (over: Partial<ProductSignals> = {}): ProductSignals => ({
  rating: null,
  reviews: null,
  retail: null,
  cost: null,
  sellers: null,
  ...over,
});

describe('scoreProduct — proof that people buy it', () => {
  it('counts a big review pile at a good rating as real evidence', () => {
    const s = scoreProduct(signals({ rating: 4.6, reviews: 12_000 }), 3);
    expect(s.known).toBe(2); // the reviews check and the sources check
    expect(s.score).toBeGreaterThan(70);
    expect(s.reasons[0]).toContain('12,000 ratings');
  });

  it('does not let five stars from three reviews look like a business', () => {
    const few = scoreProduct(signals({ rating: 5, reviews: 3 }), 3);
    const many = scoreProduct(signals({ rating: 4.3, reviews: 20_000 }), 3);
    expect(few.score).toBeLessThan(many.score);
  });

  it('refuses a rating with no review count, and says so in the gaps', () => {
    const s = scoreProduct(signals({ rating: 4.9 }), 2);
    expect(s.known).toBe(1); // only the sources check
    expect(s.gaps.join(' ')).toContain('review count');
  });
});

describe('scoreProduct — the margin', () => {
  it('scores a wide margin above a thin one', () => {
    const wide = scoreProduct(signals({ retail: 2500, cost: 1000 }), 1);
    const thin = scoreProduct(signals({ retail: 2500, cost: 2300 }), 1);
    expect(wide.score).toBeGreaterThan(thin.score);
  });

  it('calls a product that costs more than it sells for what it is', () => {
    const s = scoreProduct(signals({ retail: 1000, cost: 1600 }), 1);
    expect(s.reasons.join(' ')).toContain('no margin in it');
    // A loss is a zero on that check, never a negative dragging the whole score below nothing.
    expect(s.score).toBeGreaterThanOrEqual(0);
  });

  it('leaves the margin unscored when only one of the two prices was found', () => {
    // A retail price with no wholesale price behind it is the common case in
    // Pakistan, and it gets the specific gap rather than the vague one.
    expect(scoreProduct(signals({ retail: 2500 }), 1).gaps.join(' ')).toContain('two shop prices do not make a margin');
    expect(scoreProduct(signals({ cost: 900 }), 1).gaps.join(' ')).toContain('margin is unknown');
  });
});

describe('isSupplySource — what may be used as a source price', () => {
  it('recognises the words a page uses for selling to a reseller', () => {
    for (const kind of ['wholesaler', 'wholesale market', 'importer', 'Importers', 'distributor', 'manufacturer', 'factory', 'supplier', 'bulk dealer', 'Shah Alam Market']) {
      expect(isSupplySource(kind), kind).toBe(true);
    }
  });

  it('treats a shop as a shop, which is the safe way round', () => {
    // Mistaking a shop for a wholesaler invents a margin; mistaking a
    // wholesaler for a shop only loses one.
    for (const kind of ['retail shop', 'marketplace listing', 'online store', 'brand website', '']) {
      expect(isSupplySource(kind), kind).toBe(false);
    }
  });
});

describe('readVendor — a source price must come from a supply source', () => {
  const vendor = (kind: string, price: number) =>
    readVendor({ name: 'V', url: 'https://example.pk/item.html', price, kind }, 100_000_000);

  it('marks a wholesaler as supply and a shop as not', () => {
    expect(vendor('wholesale market', 900)?.supply).toBe(true);
    expect(vendor('retail shop', 2400)?.supply).toBe(false);
  });

  it('does not let two retail prices become a margin', () => {
    // This is the bug a live search on 18 Dec 2026 would have shipped: Pakistani
    // retail prices are everywhere and wholesale prices are nowhere, so every
    // product would have shown a healthy margin against another shop's price.
    const shops = [vendor('retail shop', 2400)!, vendor('marketplace listing', 2200)!];
    const quoted = shops.filter((v) => v.supply).map((v) => v.price);
    expect(quoted).toHaveLength(0);
  });
});

describe('scoreProduct — room to get in', () => {
  it('treats nobody selling it as a warning, not an opening', () => {
    const none = scoreProduct(signals({ sellers: 0 }), 1);
    const some = scoreProduct(signals({ sellers: 3 }), 1);
    expect(none.score).toBeLessThan(some.score);
    expect(none.reasons.join(' ')).toContain('as often a reason as an opening');
  });

  it('marks a crowded market down', () => {
    expect(scoreProduct(signals({ sellers: 40 }), 1).score).toBeLessThan(scoreProduct(signals({ sellers: 5 }), 1).score);
  });
});

describe('scoreProduct — what the score rests on', () => {
  it('reports how many checks it could make, so one check never reads like four', () => {
    const one = scoreProduct(signals({ rating: 4.6, reviews: 9000 }), 0);
    const four = scoreProduct(signals({ rating: 4.6, reviews: 9000, retail: 2000, cost: 800, sellers: 4 }), 5);
    expect(one.known).toBe(1);
    expect(four.known).toBe(4);
  });

  it('scores nothing at all as zero rather than inventing a middle', () => {
    const s = scoreProduct(signals(), 0);
    expect(s).toMatchObject({ score: 0, known: 0 });
    expect(s.gaps).toHaveLength(4);
  });

  it('warns when a single page is the whole evidence', () => {
    expect(scoreProduct(signals({ rating: 4.4, reviews: 500 }), 1).reasons.join(' ')).toContain('Only one page');
  });
});

describe('rankProducts', () => {
  const p = (name: string, score: number, known: number): HuntProduct =>
    ({ name, score: { score, known, reasons: [], gaps: [] } }) as unknown as HuntProduct;

  it('puts the better-evidenced product first, even over a higher score', () => {
    const ranked = rankProducts([p('thin', 95, 1), p('solid', 72, 4)]);
    expect(ranked.map((x) => x.name)).toEqual(['solid', 'thin']);
  });

  it('sorts by score among equally evidenced products, and does not mutate its input', () => {
    const input = [p('b', 60, 3), p('a', 80, 3)];
    expect(rankProducts(input).map((x) => x.name)).toEqual(['a', 'b']);
    expect(input.map((x) => x.name)).toEqual(['b', 'a']);
  });
});

describe('believableListing', () => {
  it('takes a real product or supplier page', () => {
    expect(believableListing('https://www.daraz.pk/products/some-thing-i123456789.html')).toBe(true);
    expect(believableListing('https://alibaba.com/product-detail/x.html')).toBe(true);
  });

  it('refuses what is not a page somebody can read a price on', () => {
    expect(believableListing('http://daraz.pk/x')).toBe(false); // not https
    expect(believableListing('daraz.pk/x')).toBe(false);
    expect(believableListing('https://daraz')).toBe(false);
    // A search result is the model handing back its own query, not a vendor.
    expect(believableListing('https://www.google.com/search?q=cheap+blender')).toBe(false);
    expect(believableListing('https://www.daraz.pk/catalog/?q=blender')).toBe(false);
  });
});

describe('readVendor', () => {
  it('reads a local vendor with its price', () => {
    expect(
      readVendor({ name: 'Hall Road importer', url: 'https://example.pk/item-1.html', price: 1100, where: 'local', kind: 'importer', city: 'Lahore' }, 100_000_000),
    ).toMatchObject({ name: 'Hall Road importer', price: 1100, where: 'local', city: 'Lahore' });
  });

  it('drops a vendor whose address nobody could open', () => {
    expect(readVendor({ name: 'Somebody', url: 'not-a-url', price: 500 }, 1_000_000)).toBeNull();
    expect(readVendor({ name: '', url: 'https://example.pk/x' }, 1_000_000)).toBeNull();
  });

  it('keeps a vendor that quoted no price, and says the price is unknown', () => {
    expect(readVendor({ name: 'Wholesaler', url: 'https://example.pk/x' }, 1_000_000)).toMatchObject({ price: null });
  });

  it('defaults an unmarked vendor to local, and honours import', () => {
    expect(readVendor({ name: 'A', url: 'https://example.pk/x' }, 1_000_000)?.where).toBe('local');
    expect(readVendor({ name: 'A', url: 'https://example.cn/x', where: 'IMPORT' }, 1_000_000)?.where).toBe('import');
  });
});

describe('num', () => {
  it('reads a price out of what a page wrote', () => {
    expect(num('Rs 2,499', 1, 100_000_000)).toBe(2499);
    expect(num(1200, 1, 100_000_000)).toBe(1200);
  });

  it('refuses nonsense and anything outside the range, rather than clamping it into a margin', () => {
    expect(num('', 1, 100)).toBeNull();
    expect(num('free', 1, 100)).toBeNull();
    expect(num(500, 1, 100)).toBeNull();
    expect(num(-5, 1, 100)).toBeNull();
  });
});

describe('currencyFor and priceCeiling', () => {
  it('quotes a country in its own money, case and spacing aside', () => {
    expect(currencyFor('Pakistan')).toBe('PKR');
    expect(currencyFor('  united arab emirates ')).toBe('AED');
    expect(currencyFor('Narnia')).toBe('USD');
  });

  it('allows the bigger numbers the low-unit currencies really use', () => {
    expect(priceCeiling('PKR')).toBeGreaterThan(priceCeiling('USD'));
  });
});
