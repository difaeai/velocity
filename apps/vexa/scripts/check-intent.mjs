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
      'src/stripe.ts',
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

let read, money, gateway;
try {
  ({ read } = await import(pathToFileURL(join(out, 'intent.js')).href));
  money = await import(pathToFileURL(join(out, 'store.js')).href);
  gateway = await import(pathToFileURL(join(out, 'stripe.js')).href);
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

/* ── the money: the card, what a plan costs, and what a cleared payment turns on ── */
const {
  db,
  DAY,
  planPrice,
  pkr,
  startPayment,
  approvePayment,
  refusePayment,
  cancelPlan,
  record,
  creditsLeft,
  OUT_OF_CREDITS,
  luhn,
  cardBrand,
  cardFault,
  chargeCard,
} = money;
const rules = [];
const ok = (cond, what) => {
  rules.push(what);
  if (!cond) {
    wrong += 1;
    console.log(`WRONG  ${what}`);
  }
};

// A card typed in the app: the checksum catches a typo before the bank is asked.
const good = { number: '4242 4242 4242 4242', name: 'Hassan Zahir', exp: '09 / 31', cvc: '123' };
ok(luhn('4242424242424242') && !luhn('4242424242424243'), 'the checksum tells a real number from a typo');
ok(cardBrand('4242…') === 'Visa' && cardBrand('5555 5555') === 'Mastercard' && cardBrand('3782 8') === 'Amex', 'the brand comes off the first digits');
ok(cardFault(good) === null, 'a good card passes');
ok(cardFault({ ...good, number: '4242 4242 4242 4241' }) !== null, 'a mistyped number is refused here, not at the bank');
ok(cardFault({ ...good, exp: '09 / 20' }) !== null, 'a card that expired in 2020 is refused');
ok(cardFault({ ...good, exp: '13 / 31' }) !== null, 'there is no thirteenth month');
ok(cardFault({ ...good, cvc: '12' }) !== null, 'a 2-digit CVC is refused');
ok(cardFault({ ...good, name: '  ' }) !== null, 'the name on the card is asked for');
ok(cardFault({ number: '3782 822463 10005', name: 'A', exp: '09 / 31', cvc: '1234' }) === null, 'an Amex is 15 digits with a 4-digit CVC');
ok(chargeCard(good).ok, '4242 4242 4242 4242 goes through');
ok(!chargeCard({ ...good, number: '4000 0000 0000 0002' }).ok, "the bank's refusal comes back as a refusal");
ok(!chargeCard({ ...good, number: '4000 0000 0000 9995' }).ok, 'a card with no funds is refused');
ok(chargeCard(good).card === 'Visa •••• 4242', 'only the brand and last four are kept');

// What the gateway says, turned into what the screen shows.
ok(gateway.intentId('pi_3SomeIntent_secret_abc123') === 'pi_3SomeIntent', "the intent id comes out of its client secret");
ok(gateway.reason({ error: { message: 'Your card has insufficient funds.' } }) === 'Your card has insufficient funds.', "Stripe's own decline wording is used as it comes");
ok(/bank wants to check/.test(gateway.reason({ status: 'requires_action' })), '3-D Secure is explained rather than shown as a failure');
ok(/not accepted/.test(gateway.reason({ status: 'requires_payment_method' })), 'a card the gateway would not take says so');
ok(gateway.reason({}).length > 20, 'an answer we cannot read still says something useful');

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

// A refused card buys nothing, and cannot be cleared afterwards.
const renews = db.me.renews;
const bad = startPayment({ what: 'check', amount: 26, method: 'card', buys: { plan: 'Starter', yearly: false, days: 30 } });
refusePayment(bad.id, 'Your bank refused the payment.');
approvePayment(bad.id);
ok(db.payments.find((p) => p.id === bad.id).status === 'refused', 'a refused payment stays refused');
ok(db.me.plan === 'Pro' && db.me.renews === renews, 'a refused card changes neither the plan nor the days');

// The same answer arriving twice must not buy twice.
approvePayment(late.id);
ok(db.me.renews === renews, 'approving the same payment twice does not buy twice');
ok(
  db.payments.find((p) => p.id === late.id).receipt !== db.payments.find((p) => p.id === early.id).receipt,
  'every receipt has its own number',
);

// The free day's card check: a day bought, no money, so nothing to invoice.
db.me.renews = Date.now();
const free = startPayment({ what: 'One day free', amount: 0, method: 'card', buys: { plan: 'Business', yearly: false, days: 1 } });
approvePayment(free.id);
ok(db.payments.find((p) => p.id === free.id).receipt === null, 'a payment of nothing gets no receipt number');
ok(Math.round((db.me.renews - Date.now()) / 3600_000) === 24, 'the free day is 24 hours');
ok(db.me.plan === 'Business', 'the free day is the whole team');
ok(db.me.access === 'trial' && db.me.trialUsed === true, 'the free day puts the account on trial and uses the one day up');

// What is running, and what cancelling does to it — every screen reads this.
const paid = startPayment({ what: 'A month', amount: 26, method: 'card', buys: { plan: 'Pro', yearly: false, days: 30 } });
approvePayment(paid.id);
ok(db.me.access === 'paid' && db.me.renewing === true, 'paying puts the account on a paid plan');
cancelPlan();
ok(db.me.access === 'paid' && db.me.renewing === false, 'cancelling stops the renewal and keeps what was paid for');

// Running out of credits says so, once, and points at the screen that fixes it.
db.notices.length = 0;
record({ agent: 'Content', text: 'A month of posts', credits: 99_999, what: 'check' });
const alert = db.notices.find((n) => n.title === OUT_OF_CREDITS);
ok(creditsLeft() === 0, 'spending more than the plan allows leaves nothing');
ok(!!alert && alert.where === 'Usage', 'running out raises one alert, pointing at Usage');
record({ agent: 'Content', text: 'More posts', credits: 10, what: 'check' });
ok(db.notices.filter((n) => n.title === OUT_OF_CREDITS).length === 1, 'it is raised once, not on every spend after');


rmSync(out, { recursive: true, force: true });
console.log(wrong ? `\n${wrong} wrong` : `all ${cases.length} asks understood correctly, and ${rules.length} money rules hold`);
process.exit(wrong ? 1 : 0);
