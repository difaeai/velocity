/**
 * Product Hunt — what is worth selling, and where to buy it.
 *
 * Every other part of this desk assumes the owner already has something to
 * sell. This one runs before that: they name a category, or just say what they
 * are drawn to, and get back real products with the evidence that people are
 * buying them, what they retail for where the owner is, what they cost to
 * source there, and the actual vendors to buy from — with links and prices.
 *
 * WHAT IT IS ALLOWED TO CLAIM
 * ---------------------------
 * This is the part worth reading before changing anything, because it is the
 * whole honesty of the feature, and it is the same rule Vexa Booster runs on.
 *
 * Tools like Jungle Scout print an estimated monthly sales figure beside every
 * product. That number is derived from Amazon's own Best Sellers Rank through a
 * proprietary model fitted on seller-reported data. We have neither the rank
 * feed nor the model, so we cannot compute it, and a plausible-looking "1,400
 * units a month" would be the single most damaging thing on this page: it is
 * precisely the number somebody would spend their savings against.
 *
 * So nothing here is estimated. A row carries only what a page actually said:
 *
 *   rating + reviews — a star average AND the number of ratings it is from. A
 *                      rating with no count is not a rating, it is a rumour, and
 *                      it is dropped. 4.6 from 12,000 reviews is proof of sales
 *                      volume that needs no model behind it.
 *   retail           — what it sells for in the owner's own country, in their
 *                      own currency, as a listing stated it.
 *   cost             — the cheapest price a SELLER could buy at there:
 *                      wholesale, importer, factory, a named market. Never
 *                      another shop's retail price (`isSupplySource`), because
 *                      a margin computed from two retail prices is money nobody
 *                      can earn. A live check in December 2026 found Pakistani
 *                      retail prices everywhere and wholesale prices nowhere,
 *                      so this is the field most often absent — and absent is
 *                      what it then says.
 *   sellers          — how many distinct sellers the search actually turned up.
 *   vendors          — real, openable listing pages, local first.
 *
 * And the verdict over those numbers is `scoreProduct`, which is plain
 * arithmetic in this file, tested, and never the model's. A model asked to rank
 * products will rank them confidently whether or not it found anything, which is
 * the failure this split exists to prevent. The model searches and reports; the
 * code scores and refuses.
 *
 * `known` rides with every score and is the reason the page is readable: a
 * product scored on one of four checks and a product scored on four of four can
 * both come back as 80, and only one of them is worth money. The page prints
 * both numbers, and `gaps` says in words what the score is blind to.
 *
 * ONE SEARCH, ONE CALL
 * --------------------
 * A hunt is one grounded model call. Not two, because a second search is a
 * second bill against the workspace's AI month, and not zero, because there is
 * no local substitute: with no engine that can search, this refuses rather than
 * composing a market read out of nothing. An absent answer is usable; an
 * invented one is not. (`research.ts` takes the same position, for the same
 * reason, and is older than any of the engines.)
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import { z } from 'zod';

import { FieldValue } from '../lib/firebase';
import { requireAuth } from '../lib/guards';
import { rateLimit } from '../lib/ratelimit';
import { brandBlock, brandName, marketName } from './crew';
import { generateJson, modelReady } from './engine';
import { getSocialSettings } from './settings';
import { deskCall, sdb } from './workspace';

/** At most this many products a hunt. More is a list nobody reads, and a longer reply the model pads. */
const MAX_PRODUCTS = 8;
/** At most this many places to buy one product. */
const MAX_VENDORS = 6;

/**
 * The categories the page offers.
 *
 * A fixed list rather than free text alone, because "what should I sell?" is
 * the hardest question to start typing an answer to, and because each of these
 * has a different sourcing reality — electronics come from importers, apparel
 * from local stitching units — which the prompt is told about per category.
 */
export const HUNT_CATEGORIES = [
  { id: 'home', label: 'Home & kitchen', hint: 'storage, cookware, cleaning, small appliances' },
  { id: 'beauty', label: 'Beauty & personal care', hint: 'skincare, hair, grooming tools' },
  { id: 'fashion', label: 'Clothing & accessories', hint: 'everyday wear, bags, jewellery, watches' },
  { id: 'electronics', label: 'Phone & electronics accessories', hint: 'chargers, audio, cables, smart gadgets' },
  { id: 'baby', label: 'Baby & kids', hint: 'feeding, toys, safety, school' },
  { id: 'fitness', label: 'Fitness & outdoors', hint: 'home gym, sports, camping, cycling' },
  { id: 'pet', label: 'Pet supplies', hint: 'food accessories, grooming, toys' },
  { id: 'auto', label: 'Car & bike accessories', hint: 'interior, care, tools, safety' },
  { id: 'office', label: 'Office & stationery', hint: 'desk, study, printing, organisers' },
  { id: 'health', label: 'Health & wellness', hint: 'supplements, devices, mobility, sleep' },
] as const;

export type HuntCategory = (typeof HUNT_CATEGORIES)[number]['id'];

const CATEGORY_IDS = HUNT_CATEGORIES.map((c) => c.id) as [HuntCategory, ...HuntCategory[]];

/** Where one product can be bought, as a page actually listed it. */
export interface ProductVendor {
  name: string;
  /** The listing or the supplier's own page. Openable, or the row is dropped. */
  url: string;
  /** What this vendor asks, in the hunt's currency. Null when the page did not say. */
  price: number | null;
  /** 'local' is in the owner's own country; 'import' is abroad and lands with duty and freight. */
  where: 'local' | 'import';
  /** Retail shop, wholesale market, importer, manufacturer — as the page described it. */
  kind: string;
  /**
   * Whether this vendor sells to a *seller* rather than to a shopper, read off
   * `kind`. The margin check only counts a price from one of these: two retail
   * listings compared against each other produce a margin that does not exist
   * (a live check on 18 Dec 2026 found Pakistani retail prices everywhere and
   * wholesale prices nowhere, which is precisely how that bug would have
   * shipped).
   */
  supply: boolean;
  /** The city, when the page named one. */
  city: string;
}

/** The numbers a hunt actually found, before any judgement is passed on them. */
export interface ProductSignals {
  /** A star average, 0–5. Null unless a source stated one WITH its review count. */
  rating: number | null;
  /** How many ratings that average is from. */
  reviews: number | null;
  /** What it retails for where the owner sells, in the hunt's currency. */
  retail: number | null;
  /** The cheapest price a *seller* could buy at — wholesale, importer, factory. Never another shop's retail price. */
  cost: number | null;
  /** How many distinct sellers the search turned up for it. */
  sellers: number | null;
}

export interface HuntProduct {
  name: string;
  /** What it is, in a line a shopkeeper would use. */
  what: string;
  /** Who buys it and why — the owner's target market for this one thing. */
  buyer: string;
  category: HuntCategory;
  signals: ProductSignals;
  vendors: ProductVendor[];
  /** What a source said is travelling about it — the demand evidence, in words. */
  demand: string;
  /** What would go wrong: duty, breakage, returns, fakes, regulation, seasonality. */
  risks: string[];
  score: ProductScore;
  /** The pages this product's numbers came from. */
  sources: { title: string; url: string }[];
}

export interface ProductScore {
  /** 0–100, over the checks that could be made at all. */
  score: number;
  /** How many of the four checks had anything real behind them. */
  known: number;
  /** Why it scored what it did, strongest first. */
  reasons: string[];
  /** What nobody could find out — what this score is blind to. */
  gaps: string[];
}

export interface ProductHuntDoc {
  ask: string;
  category: HuntCategory | null;
  /** The country the hunt was run for, and the currency its prices are in. */
  country: string;
  currency: string;
  products: HuntProduct[];
  /** What the model read. Empty means it could not search, and then there are no products either. */
  sources: { title: string; url: string }[];
  atMs: number;
  by: string;
}

// ── the verdict, which is arithmetic and not the model's ────────────────────

/** 0–1 over a range, with anything outside it pinned to the end it is past. Pure. */
const band = (value: number, low: number, high: number): number =>
  high <= low ? 0 : Math.min(1, Math.max(0, (value - low) / (high - low)));

/**
 * What the numbers say, out of 100, and what they do not say.
 *
 * Four checks, each worth the same, each scored only when there is something
 * real behind it. The score is the mean of the checks that could be made — NOT
 * a mean over four with the unknowns counted as zero, which would punish a
 * product for a page being quiet, and not a mean with the unknowns counted as
 * average either, which would invent the very numbers this file refuses to
 * invent. `known` carries how many it rests on, and the page prints it.
 *
 * Pure, and the only thing in this file that decides anything.
 */
export function scoreProduct(s: ProductSignals, sourceCount: number): ProductScore {
  const parts: number[] = [];
  const reasons: string[] = [];
  const gaps: string[] = [];

  // 1 — proof that people are already buying it. Review COUNT is the volume
  // evidence and the rating only qualifies it: 4.6 from 12,000 is a business,
  // 5.0 from 3 is nothing. Log scale, because 200 → 2,000 reviews matters far
  // more than 20,000 → 200,000.
  if (s.reviews != null && s.rating != null) {
    const volume = band(Math.log10(Math.max(1, s.reviews)), 1.3, 4); // 20 reviews → 10,000
    const liked = band(s.rating, 3.2, 4.7);
    parts.push(volume * 0.65 + liked * 0.35);
    reasons.push(`${s.reviews.toLocaleString('en-US')} ratings at ${s.rating.toFixed(1)}★ — people are buying it and keeping it`);
  } else {
    gaps.push('No source gave a rating with its review count, so there is no proof of how many people buy it');
  }

  // 2 — the margin, from the two prices actually found. Below cost is a zero,
  // not a negative: the check is "is there room in this", and there is none.
  if (s.retail != null && s.cost != null && s.retail > 0) {
    const margin = (s.retail - s.cost) / s.retail;
    parts.push(band(margin, 0.15, 0.6));
    reasons.push(
      margin <= 0
        ? `It costs more to source than it sells for here — there is no margin in it at these prices`
        : `About ${Math.round(margin * 100)}% gross margin at the prices found (sells ${Math.round(s.retail)}, sourced ${Math.round(s.cost)})`,
    );
  } else if (s.retail != null) {
    gaps.push('No wholesale, importer or factory price was found — only shop prices, and two shop prices do not make a margin');
  } else {
    gaps.push('Either the selling price or the source price is missing, so the margin is unknown');
  }

  // 3 — room to get in. Fewer sellers is more room — but nobody selling it is a
  // warning, not an opportunity: in a real market an unsold product usually has
  // a reason. So zero and one score low, a handful scores best, a crowd scores low.
  if (s.sellers != null) {
    const n = s.sellers;
    const room = n <= 1 ? 0.25 : n <= 3 ? 0.9 : n <= 8 ? 0.7 : n <= 20 ? 0.4 : 0.15;
    parts.push(room);
    reasons.push(
      n <= 1
        ? 'Almost nobody is selling it here — which is as often a reason as an opening. Find out which before you buy stock'
        : n > 20
          ? `${n} sellers found — crowded, so you would be competing on price`
          : `${n} sellers found — room to get in without a price war`,
    );
  } else {
    gaps.push('How many people already sell it here could not be established');
  }

  // 4 — how much of the above rests on something somebody can open and read.
  if (sourceCount > 0) {
    parts.push(band(sourceCount, 1, 5));
    if (sourceCount < 2) reasons.push('Only one page backs this — check it yourself before acting on it');
  } else {
    gaps.push('Nothing could be cited for this product');
  }

  const score = parts.length ? Math.round((parts.reduce((a, b) => a + b, 0) / parts.length) * 100) : 0;
  return { score, known: parts.length, reasons, gaps };
}

/** Rank: the better score first, and between two equal scores the better-evidenced one. Pure. */
export function rankProducts(products: HuntProduct[]): HuntProduct[] {
  return [...products].sort((a, b) => b.score.known - a.score.known || b.score.score - a.score.score);
}

// ── reading the model's answer, strictly ────────────────────────────────────

const str = (v: unknown, len: number): string => (typeof v === 'string' ? v.trim().slice(0, len) : '');
const strList = (v: unknown, max: number, len: number): string[] =>
  Array.isArray(v) ? v.map((x) => str(x, len)).filter(Boolean).slice(0, max) : [];

/** A number a page stated, or null. A string with a currency symbol in it still counts. Pure. */
export function num(v: unknown, lo: number, hi: number): number | null {
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? '').replace(/[^\d.]/g, ''));
  if (!Number.isFinite(n) || n < lo || n > hi) return null;
  return n;
}

/**
 * A page somebody can actually open and read the claim on. Pure.
 *
 * The same bar Booster holds profiles to, and for the same reason: a made-up
 * URL is indistinguishable from a real one until somebody clicks it, by which
 * time they have believed the price next to it.
 */
export function believableListing(url: string): boolean {
  return /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/\S*)?$/i.test(url) && !/\/(search|s\?|\?q=)/i.test(url);
}

/**
 * Whether a vendor sells to somebody who intends to resell. Pure.
 *
 * The word the page used for itself is all we have to go on, so the test is on
 * that word. Anything that does not say it is a supply source is treated as a
 * shop — the safe way round, because mistaking a shop for a wholesaler invents
 * a margin and mistaking a wholesaler for a shop only loses one.
 */
export function isSupplySource(kind: string): boolean {
  return /\b(wholesale\w*|whole\s*sale|bulk|importer?s?|import\s*(house|agent)|distributor\w*|manufactur\w*|factory|supplier?s?|trader?s?|mandi|market)\b/i.test(kind);
}

/** One vendor row, or null when it is not one anybody could use. Pure. */
export function readVendor(raw: unknown, currencyMax: number): ProductVendor | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  const url = str(v.url, 500);
  const name = str(v.name, 120);
  if (!name || !believableListing(url)) return null;
  const kind = str(v.kind, 60);
  return {
    name,
    url,
    price: num(v.price, 1, currencyMax),
    where: str(v.where, 10).toLowerCase() === 'import' ? 'import' : 'local',
    kind,
    city: str(v.city, 60),
    supply: isSupplySource(kind),
  };
}

/**
 * One product, or null.
 *
 * A rating is kept only with its review count — see the file header. Everything
 * else may be absent, and absent is shown as absent.
 */
function readProduct(raw: unknown, fallbackCategory: HuntCategory, currencyMax: number): HuntProduct | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const name = str(p.name, 140);
  if (!name) return null;

  const rating = num(p.rating, 1, 5);
  const reviews = num(p.reviews, 1, 100_000_000);
  const vendors = (Array.isArray(p.vendors) ? p.vendors : [])
    .map((v) => readVendor(v, currencyMax))
    .filter((v): v is ProductVendor => v !== null)
    .slice(0, MAX_VENDORS);

  // What a *seller* could buy at is the source price. Another shop's retail
  // price is not: comparing two retail prices yields a margin nobody can earn.
  // So only a wholesaler, importer, factory or market quote counts here, and
  // where there is none the margin check simply does not run.
  const quoted = vendors.filter((v) => v.supply).map((v) => v.price).filter((n): n is number => n !== null);
  const signals: ProductSignals = {
    // Both or neither: a star average with no count behind it is dropped.
    rating: rating != null && reviews != null ? rating : null,
    reviews: rating != null && reviews != null ? reviews : null,
    retail: num(p.retail, 1, currencyMax),
    cost: num(p.cost, 1, currencyMax) ?? (quoted.length ? Math.min(...quoted) : null),
    sellers: num(p.sellers, 0, 100_000),
  };

  const sources = (Array.isArray(p.sources) ? p.sources : [])
    .map((s) => (typeof s === 'string' ? { title: '', url: s } : (s as Record<string, unknown>)))
    .map((s) => ({ title: str((s as Record<string, unknown>).title, 160), url: str((s as Record<string, unknown>).url, 500) }))
    .filter((s) => believableListing(s.url))
    .slice(0, 6);

  const category = CATEGORY_IDS.includes(str(p.category, 20) as HuntCategory)
    ? (str(p.category, 20) as HuntCategory)
    : fallbackCategory;

  return {
    name,
    what: str(p.what, 300),
    buyer: str(p.buyer, 300),
    category,
    signals,
    vendors,
    demand: str(p.demand, 400),
    risks: strList(p.risks, 5, 160),
    score: scoreProduct(signals, sources.length),
    sources,
  };
}

// ── the one search ──────────────────────────────────────────────────────────

/**
 * What the hunt is told to look for.
 *
 * Written as instructions to somebody doing the job rather than as a schema,
 * because the failure mode here is not a bad shape — it is a beautifully shaped
 * answer with invented numbers in it. So the prompt says, three different ways,
 * that leaving a field out is the correct answer when the search did not find it.
 */
const task = (country: string, currency: string, category: (typeof HUNT_CATEGORIES)[number] | null, ask: string): string =>
  `You have Google Search. Use it, then answer only from what you read.

The job: find products that are genuinely selling well right now and that somebody in ${country} could start selling, and for each one find where in ${country} they could actually buy it.

${category ? `Category: ${category.label} — ${category.hint}.` : ''}${ask ? `\nWhat they said they want: ${ask}` : ''}

Search for things like: best selling ${category?.label ?? 'products'} ${country} ${new Date().getFullYear()}; trending products ${country}; the big marketplaces' own best-seller and top-rated pages for this category; wholesale markets and importers in ${country} for these items; what sellers in ${country} are complaining about and asking for.

For every product, report ONLY what a page you actually read stated:

- "rating" and "reviews": the star average AND how many ratings it is from, **for the product itself**. Report BOTH or NEITHER. A rating without its count is useless to us and must be left out — do not supply a count you did not see. Marketplace CATEGORY and TAG pages show an aggregate rating for the whole category ("4.9 from 155 ratings" across every air fryer): that is not a product's rating and must never be reported as one. Take the rating from the product's own listing page or not at all.
- "retail": what it currently sells for to a customer in ${country}, in ${currency}. Leave it out if you only saw a foreign price.
- "cost": the lowest price a SELLER could buy at in ${country} — wholesale, bulk, importer, distributor, factory or a named wholesale market — in ${currency}. **Another shop's retail price is not a source price.** If you only found shop prices, leave "cost" out; a margin computed from two retail prices is money nobody can earn.
- "sellers": roughly how many different sellers you actually counted offering it in ${country}. Leave it out rather than guessing.
- "vendors": real places to buy it — a marketplace listing, a wholesaler, an importer or a manufacturer. Give each one's real page address, exactly as you read it, and its price in ${currency} if the page showed one. Put ${country} vendors first and mark them "local"; mark anything abroad "import". Never write an address you did not read — leave the list short or empty instead.
- "demand": what the pages actually showed about demand — a best-seller position, rising searches, a season, a trend somebody reported. One or two sentences. Say if the evidence was thin.
- "risks": what would go wrong for a new seller: import duty, breakage in transit, high returns, counterfeits, warranty, licensing or registration, a short season.
- "buyer": who buys it in ${country} and why — be specific about the person, not the demographic bracket.
- "sources": the pages these numbers came from.

NEVER estimate monthly sales, units sold or revenue. We do not have the data that would make such a number true and a reader would spend real money against it. Report ratings, review counts and prices, and nothing beyond them.

Where a page is itself AI-written filler — a "Top 10 best selling products in ${country} ${new Date().getFullYear()}" blog with no figures, no dates and no sources, sometimes with a stray "Sure, here is a table" left in it — it is not evidence of anything and must not be cited. Prefer the marketplace's own listing page, the manufacturer, a price-tracking page or a dated news or trade report. A real check in December 2026 found this kind of filler dominating exactly these searches for Pakistan, so expect it.

If the search gives you little, return fewer products. Returning three products you can stand behind is a good answer. Returning eight with made-up numbers is worse than returning none.

Reply with ONE JSON object and nothing else:
{
  "currency": "the currency code the prices below are in",
  "products": [{
    "name": "", "what": "", "buyer": "", "category": "${category?.id ?? HUNT_CATEGORIES[0].id}",
    "rating": 4.5, "reviews": 1200, "retail": 2500, "cost": 1100, "sellers": 6,
    "_cost_note": "cost is a wholesale/importer price only — omit it if you only found shop prices",
    "demand": "", "risks": [""],
    "vendors": [{ "name": "", "url": "https://…", "price": 1100, "where": "local", "kind": "wholesaler", "city": "" }],
    "sources": [{ "title": "", "url": "https://…" }]
  }]
}`;

/** The currency a country's prices come in. A country we have no rule for keeps the brand's own. */
const CURRENCY: Record<string, string> = {
  pakistan: 'PKR',
  india: 'INR',
  bangladesh: 'BDT',
  'united arab emirates': 'AED',
  uae: 'AED',
  'saudi arabia': 'SAR',
  'united kingdom': 'GBP',
  uk: 'GBP',
  'united states': 'USD',
  usa: 'USD',
  canada: 'CAD',
  australia: 'AUD',
};

/** What prices are quoted in for a country. Pure. */
export function currencyFor(country: string): string {
  return CURRENCY[country.trim().toLowerCase()] ?? 'USD';
}

/** The widest a price in this currency may plausibly be, so a parse slip cannot become a margin. Pure. */
export function priceCeiling(currency: string): number {
  return currency === 'PKR' || currency === 'INR' || currency === 'BDT' ? 100_000_000 : 1_000_000;
}

/**
 * One hunt. A single grounded search, read strictly, scored in code, ranked,
 * and kept with the pages it came from.
 */
export const productHuntSearch = deskCall('research', { asks: 0.03, timeoutSeconds: 540, memory: '512MiB' }, async (req) => {
  const ctx = requireAuth(req);
  // One grounded search a hunt. Ten an hour is a day of real deciding and not a runaway tab.
  await rateLimit(ctx.uid, 'productHunt', 10, 3600);
  const parsed = z
    .object({
      /** A category to browse, or nothing when they typed instead. */
      category: z.enum(CATEGORY_IDS).optional(),
      /** What they typed, in their own words. */
      ask: z.string().trim().max(400).optional(),
      /** Where they sell. Their own market unless they say otherwise. */
      country: z.string().trim().min(2).max(60).optional(),
    })
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Pick a category, or say what kind of thing you want to sell.');
  const { category: categoryId, ask = '', country: asked } = parsed.data;
  if (!categoryId && ask.length < 3) {
    throw new HttpsError('invalid-argument', 'Pick a category, or say what kind of thing you want to sell.');
  }

  // There is no local substitute for a search. Composing a product list out of
  // the model's memory would read exactly like a real one and be worth nothing.
  if (!modelReady()) {
    throw new HttpsError(
      'failed-precondition',
      'Product Hunt has to search the web, and no AI engine is connected right now. Connect one on AI keys & usage, then try again.',
    );
  }

  const country = asked || marketName();
  const currency = currencyFor(country);
  const category = HUNT_CATEGORIES.find((c) => c.id === categoryId) ?? null;
  const { textModel } = await getSocialSettings();

  let data: Record<string, unknown>;
  let sources: { title: string; url: string }[];
  try {
    const res = await generateJson<Record<string, unknown>>({
      model: textModel,
      what: 'The product hunt',
      grounded: true,
      system: [
        `You are ${brandName()}'s product researcher. You find things worth selling and where to buy them, and you only ever report what you actually read on a page.`,
        brandBlock(),
        task(country, currency, category, ask),
      ].join('\n\n'),
      prompt: `Hunt for products in ${country}${category ? `, in ${category.label}` : ''}${ask ? `. They said: "${ask}"` : ''}. Search first, then answer.`,
    });
    data = res.data;
    sources = res.sources.map((s) => ({ title: str(s.title, 160), url: str(s.url, 500) })).filter((s) => s.url);
  } catch (e) {
    logger.warn('productHunt: the search failed', { error: (e as Error).message.slice(0, 300) });
    throw new HttpsError('unavailable', 'The search could not be completed just now. Try again in a few minutes.');
  }

  // The model may quote a different currency than the country's usual one; its
  // own word for what the prices are in beats our table, since the numbers are its.
  const quoted = str(data.currency, 8).toUpperCase();
  const used = /^[A-Z]{3}$/.test(quoted) ? quoted : currency;
  const ceiling = priceCeiling(used);

  const products = rankProducts(
    (Array.isArray(data.products) ? data.products : [])
      .map((p) => readProduct(p, category?.id ?? HUNT_CATEGORIES[0].id, ceiling))
      .filter((p): p is HuntProduct => p !== null)
      .slice(0, MAX_PRODUCTS),
  );

  if (!products.length) {
    throw new HttpsError(
      'not-found',
      `The search came back with nothing solid for ${category?.label ?? ask} in ${country}. ` +
        'That is a real answer, not a failure — try a different category, or name the kind of product more narrowly.',
    );
  }

  const doc: ProductHuntDoc = {
    ask,
    category: category?.id ?? null,
    country,
    currency: used,
    products,
    sources,
    atMs: Date.now(),
    by: ctx.uid,
  };
  const ref = await sdb.collection('productHunts').add({ ...doc, createdAt: FieldValue.serverTimestamp() });
  logger.info('productHunt: hunt stored', { products: products.length, country, category: category?.id ?? null });
  return { ok: true, id: ref.id, products: products.length };
});

/** Throw a hunt away. Nothing was bought and nothing was spent; it is only a page of notes. */
export const productHuntForget = deskCall('research', async (req) => {
  requireAuth(req);
  const parsed = z.object({ huntId: z.string().min(1).max(64) }).safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Say which hunt.');
  await sdb.doc(`productHunts/${parsed.data.huntId}`).delete();
  return { ok: true };
});
