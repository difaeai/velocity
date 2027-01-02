/**
 * Checks what stands between the buying button and the store: an account that
 * has paid already, on the website or here, is never sold the same thing again,
 * and nobody pays before the address is proved, or while nothing can be looked
 * up. Getting this wrong is a customer charged twice.
 *
 * The server, the store and the phone's disk are faked, so it runs on a laptop.
 * Run it with `npm run check`.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const out = join(process.cwd(), '.pay-check');
rmSync(out, { recursive: true, force: true });
mkdirSync(out);

try {
  execFileSync(
    process.execPath,
    [
      join('node_modules', 'typescript', 'bin', 'tsc'),
      'src/money.ts',
      '--ignoreConfig',
      '--outDir',
      join(out, 'src'),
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
} catch {
  // tsc warns on exit 2 and still emits, as in the other checks; `tsc --noEmit` before this one is the type check.
}

/* ── the server, as far as money is concerned ── */

const REFUSED = 'Pay for a plan, or for the one-day trial, before your team starts.';
const real = {};
global.__vexaServer = real;
writeFileSync(
  join(out, 'src', 'api.js'),
  `const s = global.__vexaServer;
   const line = () => { if (s.down) throw new Error('No answer from the network.'); };
   exports.ApiError = class ApiError extends Error {};
   exports.refresh = async (a) => { line(); return { ...a, wid: s.claim, emailVerified: s.proved }; };
   exports.call = async (name) => {
     line(); s.calls.push(name);
     if (name === 'vexaAccountStatus') return { trialUsed: !!s.ws && !s.waiting, houseAdmin: false };
     if (name !== 'studioCreateWorkspace') throw new Error('unexpected ' + name);
     if (s.broken) throw new Error('INTERNAL');
     if (!s.ws && !s.waiting) throw new Error(${JSON.stringify(REFUSED)});
     if (!s.ws) s.ws = s.waiting;
     s.waiting = null; s.claim = 'ws1';
   };
   exports.getDoc = async () => { line(); return { name: 'Shop', plan: 'all', trialEndsAtMs: 0, paidUntilMs: 0, ...s.ws }; };
   exports.queryDocs = async () => { line(); return s.payments; };`,
);
writeFileSync(join(out, 'src', 'iap.js'), 'let first = true; exports.syncOwnedOnce = async () => { const was = first; first = false; return was; }; exports.forgetStoreAccount = () => { first = true; };');
writeFileSync(join(out, 'app.json'), '{"expo":{"version":"0"}}');
writeFileSync(join(out, 'src', 'session.js'), 'exports.keepSession = () => {}; exports.forgetSession = () => {};');

const require = createRequire(join(out, 'src', 'money.js'));
const { beforePaying, forget, hydrate, refresh } = require('./money.js');
const { db } = require('./store.js');

let wrong = 0;
const is = (what, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    wrong += 1;
    console.log(`WRONG  ${what}\n       expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }
};
const why = (answer) => answer.stop ?? answer;
const opens = () => real.calls.filter((c) => c === 'studioCreateWorkspace').length;
const settle = () => new Promise((go) => setTimeout(go, 20));

const HOUR = 3_600_000;
const day = { trialEndsAtMs: Date.now() + 24 * HOUR };
const over = { trialEndsAtMs: Date.now() - HOUR };
const row = (status) => [{ docId: 'p1', status, kind: 'trial', plan: 'all', amountUsd: 1, method: 'card' }];

/** Somebody signed in on a phone, with the server as given. What happened on the website meanwhile goes in `then`. */
async function person(before, then = {}) {
  forget();
  Object.assign(real, { claim: null, proved: true, ws: null, waiting: null, payments: [], down: false, broken: false, calls: [] }, before);
  await hydrate({ uid: 'u1', email: 'owner@example.com', idToken: 't', refreshToken: 'r', atMs: Date.now(), wid: real.claim, emailVerified: real.proved });
  await settle();
  Object.assign(real, then, { calls: [] });
}

/* 1. Somebody new may buy, and is offered the day. */
await person({});
is('a new account opens nothing', [opens(), db.me.trialUsed, db.me.access], [0, false, 'none']);
for (const kind of ['trial', 'day', 'plan']) is(`a new account may have the ${kind}`, await beforePaying(kind), 'go');

/* 2. The website's dollar was paid and never opened: the app opens it at launch, once. */
await person({ waiting: day, payments: row('approved') });
is('a paid day opens by itself', [db.me.access, db.account.wid, db.me.trialUsed], ['trial', 'ws1', true]);
await refresh();
is('and is not opened again', opens(), 0);

/* 3. Paid on the website while the app was open. */
await person({}, { waiting: day, payments: row('approved') });
is('the day button gives them that day', [await beforePaying('day'), db.me.access], ['open', 'trial']);
await person({}, { waiting: day, payments: row('approved') });
is('a plan is not sold before they have seen it', why(await beforePaying('plan')), 'Vexa is already running on this account, so nothing was charged. Press again if you still want to buy this.');
is('and is sold when they ask again', await beforePaying('plan'), 'go');

/* 4. Their day on the website is over, and this phone had not heard of it. */
await person({}, { ws: over, claim: 'ws1', payments: row('approved') });
is('no second first day', why(await beforePaying('day')), 'This account has had its first day. Choose a plan and Vexa carries on. Nothing was charged.');
await person({}, { ws: over, claim: 'ws1', payments: row('approved') });
is('a plan is what they need', await beforePaying('plan'), 'go');

/* 5. An address nobody has proved: the code comes before the money. */
await person({ proved: false });
for (const kind of ['trial', 'day', 'plan']) is(`the address before the ${kind}`, [await beforePaying(kind), opens()], ['verify', 0]);

/* 6. Nothing can be looked up, so nothing is sold. */
await person({}, { down: true });
is('no line, no sale', await beforePaying('day').catch((e) => e.message), 'No answer from the network.');
await person({}, { waiting: day, broken: true, payments: row('approved') });
is('a day that will not open is not sold again', await beforePaying('day').catch((e) => e.message), 'INTERNAL');

/* 7. A transfer is being checked. */
await person({ payments: row('pending') });
for (const kind of ['day', 'plan']) is(`no second payment for the ${kind}`, /checking it/.test(why(await beforePaying(kind))), true);
is('the free day costs nothing, so it may start', await beforePaying('trial'), 'go');

/* 8. A workspace this phone knows: a plan or credits go straight to the store. */
await person({ ws: day, claim: 'ws1', payments: row('approved') });
is('nobody is held up', [await beforePaying('plan'), await beforePaying('credits'), real.calls.length], ['go', 'go', 0]);

/* 9. What the history calls a day that was paid for, and one that was not. */
is('a paid day is not called free', db.payments[0].what, 'The whole team — one day');
real.payments = [{ ...row('approved')[0], amountUsd: 0, method: 'app' }];
await refresh();
is('a free one is', db.payments[0].what, 'One day free — nothing charged');

rmSync(out, { recursive: true, force: true });

if (wrong) {
  console.error(`\n${wrong} wrong.`);
  process.exit(1);
}
console.log('paying: all good.');
