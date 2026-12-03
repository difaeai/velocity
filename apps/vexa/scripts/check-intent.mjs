/**
 * Checks the two pieces of the app that are logic rather than layout: that Vexa
 * reads a sentence the way a person means it, and that the money is right.
 *
 * The intent reader's words overlap ("research" contains "search", "boost my
 * post" is an ad, not a post). The money has arithmetic, store product ids the
 * backend reads a purchase off, and access that must come off the workspace's
 * own dates. Run both with `npm run check`.
 */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Inside the app, so the compiled code can still find react. Deleted below.
const out = join(process.cwd(), '.intent-check');
rmSync(out, { recursive: true, force: true });

try {
  // node runs the compiler directly: spawning npx.cmd is a Windows trap
  execFileSync(
    process.execPath,
    [
      join('node_modules', 'typescript', 'bin', 'tsc'),
      'src/intent.ts',
      'src/store.ts',
      'src/plans.ts',
      '--ignoreConfig',
      '--outDir',
      out,
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--moduleResolution',
      'node',
      '--skipLibCheck',
      '--esModuleInterop',
    ],
    { stdio: 'pipe' },
  );
} catch (e) {
  // tsc warns about a deprecated flag on exit 2 but still emits; only a
  // missing file is fatal, which the import below would show anyway.
  if (!String(e.stdout ?? '').includes('TS5107')) {
    console.error(String(e.stdout ?? e.message));
  }
}

let read, store, plans;
try {
  ({ read } = await import(pathToFileURL(join(out, 'intent.js')).href));
  store = await import(pathToFileURL(join(out, 'store.js')).href);
  plans = await import(pathToFileURL(join(out, 'plans.js')).href);
} catch (e) {
  rmSync(out, { recursive: true, force: true });
  throw e;
}

/** [what someone types, what she must take from it] */
const cases = [
  ['find me 60 investors on instagram and gmail se email bhejo in Karachi',
    { kind: 'outreach', who: 'Investors', count: 60, city: 'Karachi', channels: ['instagram', 'gmail'] }],
  ['mere liye is hafte ka content likho instagram aur tiktok ke liye', { kind: 'content', channels: ['instagram', 'tiktok'] }],
  ['run ads in Lahore with 1500 a day budget', { kind: 'ads', budget: 1500, city: 'Lahore' }],
  ['research my competitors prices in Karachi', { kind: 'research', city: 'Karachi' }],
  ['unse whatsapp per baat kro', { kind: 'outreach', channels: ['whatsapp'] }],
  ['write to 50 shops in Karachi that could stock us', { kind: 'outreach', who: 'Shops', count: 50 }],
  ['email 100 customers about the winter drop', { kind: 'outreach', who: 'Customers', verb: 'email', count: 100 }],
  ['dhoond k lao kuch creators lahore mein', { kind: 'outreach', who: 'Creators', city: 'Lahore' }],
  ['grow my audience', { kind: 'plan' }],
  ['schedule my reels for next week', { kind: 'content' }],
  ['boost my post with 999 budget', { kind: 'ads', budget: 999 }],
  ['investors', { kind: 'outreach', who: 'Investors' }],
  ['gmail se emails kro customers ko', { kind: 'outreach', who: 'Customers', channels: ['gmail'] }],
  ['compare my prices with inDrive', { kind: 'research' }],
];

let wrong = 0;
for (const [text, want] of cases) {
  const got = read(text);
  for (const [key, value] of Object.entries(want)) {
    const mine = got[key];
    const same = Array.isArray(value) ? JSON.stringify(mine) === JSON.stringify(value) : mine === value;
    if (!same) {
      wrong += 1;
      console.log(`WRONG  "${text}"\n       ${key}: expected ${JSON.stringify(value)}, got ${JSON.stringify(mine)}`);
    }
  }
}

/* -- what the app still decides for itself: the prices it quotes and the products it asks the stores for -- */
const { accessOf } = store;
const { PLANS, PLAN_IDS, planPrice, pkr, usd, CREDIT_DAY_USD, CREDIT_PACKS, IAP_PRODUCT_IDS, productIdFor, creditsProductId } = plans;
const rules = [];
const ok = (cond, what) => {
  rules.push(what);
  if (!cond) {
    wrong += 1;
    console.log(`WRONG  ${what}`);
  }
};

// The store products: their ids are what the backend reads a purchase off, so a
// typo here sells nothing and an id we do not list cannot be bought at all.
ok(IAP_PRODUCT_IDS.length === 10 && IAP_PRODUCT_IDS.includes('vexa.viral.50'), 'plans, credit packs and a $50 reel campaign');
ok(new Set(IAP_PRODUCT_IDS).size === 10, 'no product is listed twice');
ok(productIdFor('all', 'month') === 'vexa.all.month' && productIdFor('research', 'year') === 'vexa.research.year', 'a plan id is vexa.<plan>.<cycle>');
ok(creditsProductId(10) === 'vexa.credits.10', 'a pack id is vexa.credits.<days>');
ok(
  PLAN_IDS.every((p) => IAP_PRODUCT_IDS.includes(productIdFor(p, 'month')) && IAP_PRODUCT_IDS.includes(productIdFor(p, 'year'))),
  'every plan we sell can be bought by the month and by the year',
);
ok(CREDIT_PACKS.every((n) => IAP_PRODUCT_IDS.includes(creditsProductId(n))), 'every credit pack we sell is a product');
ok(!IAP_PRODUCT_IDS.some((id) => /sales|ads/.test(id)), 'the retired plans are not on sale in the app');

// The prices are a mirror of the server's, so the figure quoted is the figure charged.
ok(PLAN_IDS.length === 3 && PLANS.research.usd === 20 && PLANS.content.usd === 26 && PLANS.all.usd === 32, 'the three plans are $20, $26 and $32');
ok(planPrice('all', 'month').charged === 32, 'a month of the whole team is $32');
ok(planPrice('all', 'year').month === 29 && planPrice('all', 'year').charged === 348, 'a year of it is $29 a month, $348 charged');
ok(planPrice('research', 'month', true).month === 22, 'once the three days are over a month costs $2 more');
ok(planPrice('content', 'year').days === 365 && planPrice('content', 'month').days === 30, 'a year buys 365 days and a month 30');
ok(pkr(26) === 7280 && pkr(0.5) === 140, '$26 is PKR 7,280 and half a dollar is PKR 140');
ok(usd(32) === '$32' && usd(0.5) === '$0.50', 'dollars are written the way the console writes them');
ok(5 * CREDIT_DAY_USD === 5, 'five credit days cost five dollars');

// What is running comes off the workspace's own dates, never a flag of ours.
const now = Date.now();
ok(accessOf(null) === 'none', 'no workspace means nothing is running');
ok(accessOf({ plan: 'all', paidUntilMs: now + 86400000 }, now) === 'paid', 'a paid month that has not run out is running');
ok(accessOf({ plan: 'all', trialEndsAtMs: now + 3600000 }, now) === 'trial', 'a free day that has not run out is the free day');
ok(accessOf({ plan: 'all', paidUntilMs: now - 1 }, now) === 'none', 'a month that has run out is not running');
ok(accessOf({ plan: 'all', paidUntilMs: now + 86400000, suspended: true }, now) === 'none', 'a suspended workspace is not running whatever it paid');

rmSync(out, { recursive: true, force: true });
console.log(wrong ? `\n${wrong} wrong` : `all ${cases.length} asks understood correctly, and ${rules.length} money rules hold`);
process.exit(wrong ? 1 : 0);
