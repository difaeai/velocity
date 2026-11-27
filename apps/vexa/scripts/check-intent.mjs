/**
 * Checks the two pieces of the app that are logic rather than layout: that Vexa
 * reads a sentence the way a person means it, and that the money is right.
 *
 * The intent reader's words overlap ("research" contains "search", "boost my
 * post" is an ad, not a post). The money has arithmetic and a renewal that must
 * neither throw away days nor back-date them. Run both with `npm run check`.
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

let read, money;
try {
  ({ read } = await import(pathToFileURL(join(out, 'intent.js')).href));
  money = await import(pathToFileURL(join(out, 'store.js')).href);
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

/* ── the money: what a plan costs, and what a cleared payment turns on ── */
const { db, DAY, planPrice, pkr, startPayment, approvePayment } = money;
const rules = [];
const ok = (cond, what) => {
  rules.push(what);
  if (!cond) {
    wrong += 1;
    console.log(`WRONG  ${what}`);
  }
};

ok(planPrice('Pro', false).charged === 26 && planPrice('Pro', false).month === 26, 'a month of Pro is $26');
ok(planPrice('Pro', true).month === 23 && planPrice('Pro', true).charged === 276, 'a year of Pro is $23 a month, $276 charged');
ok(planPrice('Business', true).days === 365, 'a year buys 365 days');
ok(pkr(26) === 7280, '$26 is asked for as PKR 7,280');

// Paying while days are still owed adds to them rather than starting again today.
db.me.renews = Date.now() + 10 * DAY;
const early = startPayment({ what: 'check', amount: 26, method: 'card', buys: { plan: 'Business', yearly: false, days: 30 } });
approvePayment(early.id);
ok(Math.round((db.me.renews - Date.now()) / DAY) === 40, '30 days on top of 10 still owed makes 40');
ok(db.me.plan === 'Business', 'a cleared payment turns on the plan it bought');

// A plan that has already run out starts from today; a late payment is never back-dated.
db.me.renews = Date.now() - 20 * DAY;
const late = startPayment({ what: 'check', amount: 26, method: 'card', buys: { plan: 'Pro', yearly: false, days: 30 } });
approvePayment(late.id);
ok(Math.round((db.me.renews - Date.now()) / DAY) === 30, 'a payment after the plan lapsed buys 30 days from today');

// Stripe retries the same event, so a second approval must change nothing.
const renews = db.me.renews;
approvePayment(late.id);
ok(db.me.renews === renews, 'approving the same payment twice does not buy twice');
ok(
  db.payments.find((p) => p.id === late.id).receipt !== db.payments.find((p) => p.id === early.id).receipt,
  'every receipt has its own number',
);

rmSync(out, { recursive: true, force: true });
console.log(wrong ? `\n${wrong} wrong` : `all ${cases.length} asks understood correctly, and ${rules.length} money rules hold`);
process.exit(wrong ? 1 : 0);
