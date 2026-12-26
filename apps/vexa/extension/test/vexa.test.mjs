// Her real code, with stand-ins for Chrome, for our servers and for the model. Until the user agrees to the card she hears,
// reads and sends nothing; without a paid plan she only talks, and sells one; after that a job goes on to its end, waits for
// credits when their five hours are used up, and says only what is so.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';

process.env.TZ = 'Asia/Karachi'; // she says hello in Urdu there

const SELF = 'chrome-extension://vexa/';
const file = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const WORDING = Number(file('vexa.js').match(/const WORDING = (\d+);/)[1]);
const settled = () => new Promise((r) => setTimeout(r, 100));

/** What she heard, read and sent. */
const did = [];
const sent = [];
/** What the model answers next, and what it was asked. */
const replies = [];
const asked = [];
let looks = 0;
const event = () => {
  const all = [];
  return { addListener: (f) => all.push(f), fire: (...given) => all.forEach((f) => f(...given)) };
};
const area = () => {
  const kept = {};
  return { kept, get: async (key) => ({ [key]: kept[key] }), set: async (more) => void Object.assign(kept, more), remove: async (key) => void delete kept[key] };
};
const tab = { id: 1, windowId: 1, url: 'https://shop.example/', title: 'Shop', status: 'complete' };

/** The account as our servers know it, Stripe's page for it, and the tab she opened last. */
const PAID = { ws: 'w1', workspace: { plan: 'content', paidUntilMs: Date.now() + 86_400_000 }, payments: [] };
const USUAL = { role: undefined, proved: true, raised: false, cardLive: true, page: 'https://checkout.stripe.com/c/pay/1', tab: null, full: null };
/** When the five hours are fresh again. */
const FRESH = Date.now() + 3_600_000;
const server = { ...PAID, ...USUAL };
const opened = [];
const closed = [];
after(() => (server.tab = null)); // or a failed test would leave her waiting on a page for ever
const token = () => `x.${Buffer.from(JSON.stringify({ user_id: 'u1', name: 'ثنا', email: 'sana@shop.example', email_verified: server.proved, role: server.role, ws: server.ws })).toString('base64url')}.x`;
const typed = (row) => ({ fields: Object.fromEntries(Object.entries(row).map(([key, v]) => [key, v === null ? { nullValue: v } : typeof v === 'number' ? { integerValue: String(v) } : { [`${typeof v}Value`]: v }])) });
const plans = (more) => ['content', 'all'].map((id, i) => ({ id, name: id, tagline: '', month: 26 + 6 * i + more, year: (23 + 6 * i + more) * 12 }));
const ANSWERS = {
  token: () => ({ id_token: token(), refresh_token: 'made up' }),
  batchGet: (body) => [{ found: typed(body.includes('/config/settlementAccounts') ? { cardLive: server.cardLive } : server.workspace), readTime: 'now' }],
  runQuery: () => [{ readTime: 'now' }, ...server.payments.map((row) => ({ document: typed(row) }))],
  plans: () => ({ day: 1, today: plans(0), raised: plans(2), credits: { usd: 1, packs: [5, 10, 20] } }),
  studioPriceClock: () => ({ result: { leftMs: 0, raised: server.raised } }),
  studioCardCheckout: () => ({ result: { url: server.page } }),
};

globalThis.chrome = {
  runtime: {
    onInstalled: event(),
    onMessage: event(),
    onConnect: event(),
    getURL: (path) => SELF + path,
    sendMessage: (m) => new Promise((reply) => chrome.runtime.onMessage.fire(m, { url: `${SELF}vexa.html` }, reply)),
  },
  storage: { local: area(), session: area() },
  tabs: {
    onActivated: event(),
    onUpdated: event(),
    query: async () => [tab],
    get: async (id) => (id === tab.id ? tab : (server.tab ?? Promise.reject(new Error('No tab with that id.')))),
    create: async ({ url }) => {
      opened.push(url);
      return (server.tab = { ...tab, id: 2, url });
    },
    remove: async (id) => void closed.push(id),
  },
  windows: { onFocusChanged: event() },
  action: { onClicked: event(), setBadgeText: async () => {} },
  offscreen: { createDocument: async () => {} },
  scripting: {
    async executeScript({ files, args }) {
      if (!files?.includes('box.js')) did.push('read the page'); // box.js only puts her on it
      if (args?.[0] === 'watch') return [{ result: server.video && { seconds: 8, recorded: true } }];
      if (args?.[0] === 'watched') return [{ result: { at: 8, over: true, clip: server.video } }];
      if (args?.[0] === 'act') return [{ result: args[1][0].do === 'type' ? { note: 'Wrote "Shukriya!" in text box "Reply"' } : { ask: 'Post', words: 'Shukriya!' } }];
      // The first look comes too early: nothing but a button is there.
      return [{ result: { url: tab.url, title: tab.title, text: `${looks++ ? 'Lamps\n' : ''}[1] button "Buy"` } }];
    },
  },
};
const mediaDevices = {
  async getUserMedia() {
    did.push('opened the microphone');
    return { getAudioTracks: () => [{ label: 'Headset', stop() {} }] };
  },
};
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true, mediaDevices, permissions: { query: async () => ({ state: 'granted' }) } } });
Object.assign(globalThis, {
  MediaStream: class {},
  AudioContext: class {
    createAnalyser = () => ({ context: this, getFloatTimeDomainData() {} });
    createMediaStreamSource = () => ({ connect() {} });
    close() {}
  },
  webkitSpeechRecognition: class {
    start = () => did.push('listened');
    abort() {}
  },
  speechSynthesis: { getVoices: () => [], cancel() {} },
  async fetch(url, { method, body }) {
    const { pathname } = new URL(url);
    did.push(`${method} ${pathname}`);
    sent.push(body);
    // This function no longer fits into their five hours, until there are credits.
    if (pathname === `/${server.full}` && !server.workspace.creditDays) {
      return Response.json({ error: { message: 'That is more than Vexa has left for these five hours.', status: 'RESOURCE_EXHAUSTED', details: { fitsAtMs: FRESH } } }, { status: 429 });
    }
    const answer = ANSWERS[pathname.split(/[/:]/).at(-1)];
    if (answer) return Response.json(answer(body));
    const next = url.endsWith('vexaAgentStep') && asked.push(JSON.parse(body).data) && replies.shift();
    if (next?.busy) return Response.json({ error: { message: 'Vexa could not think just now. Say it again in a minute.', status: 'UNAVAILABLE' } }, { status: 503 });
    return Response.json({ result: { rows: [], lang: 'en', heard: '', say: 'Done.', voice: '', actions: [], ...next } });
  },
});
await import('../core.js');
await import('../background.js');
await import('../vexa.js');

/** The box on the page or the window at the side: `sees` is what she told it last. */
function open(name) {
  const view = { name, sender: { url: `${SELF}view.html` }, onMessage: event(), onDisconnect: event(), postMessage: (state) => (view.sees = { ...state }) };
  view.press = async (what, more) => {
    view.onMessage.fire({ do: what, text: 'Find a lamp', ...more });
    await settled();
  };
  /** Ask, and wait for the end of the job. */
  view.ask = async (text) => {
    asked.length = 0;
    await view.press('say', { text });
    while (view.sees.busy) await settled();
    return view.sees.lines.filter((l) => l.who === 'vexa').at(-1).text;
  };
  chrome.runtime.onConnect.fire(view);
  return view;
}

test('nothing is heard, read or sent until they agree, whatever is pressed', async () => {
  // Signed in with an older version: their yes is the only thing missing.
  chrome.storage.local.kept.account = { idToken: token(), refreshToken: 'made up', atMs: Date.now() };
  chrome.action.onClicked.fire(tab);
  await settled();
  for (const place of ['page', 'side']) {
    const view = open(place);
    await settled();
    assert.equal(view.sees.on, place === 'page');
    for (const what of ['mic', 'say', 'yes', 'no', 'signIn', 'signOut', 'close']) {
      await view.press(what);
      assert.equal(view.sees.agreed, false, what);
    }
  }
  assert.deepEqual(did, []);
  assert.ok(chrome.storage.local.kept.account);
});

test('after the yes she works, and remembers it', async () => {
  const side = open('side');
  await side.press('agree');
  assert.equal(chrome.storage.local.kept.agreed, WORDING);
  assert.ok(did.includes('POST /vexaChatHistory'));
  await side.press('say');
  assert.ok(did.includes('read the page') && did.includes('POST /vexaAgentStep'));
  await side.press('mic');
  assert.ok(did.includes('opened the microphone') && did.includes('listened'));
  await side.press('close');
});

test('talking mode is one press: she goes on listening until the next one', async (t) => {
  const page = open('page');
  await page.press('close');
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  const later = async (ms) => {
    t.mock.timers.tick(ms);
    await new Promise((r) => setImmediate(r));
  };
  const press = async (what) => {
    page.onMessage.fire({ do: what });
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  await press('mic');
  assert.equal(page.sees.mood, 'listening');
  assert.equal(page.sees.talk, true);
  assert.equal(page.sees.note, 'Listening…');
  await later(9000);
  assert.equal(page.sees.note, 'I hear no sound yet from “Headset”.', 'a microphone that is switched off is named');
  await later(5 * 60_000);
  assert.equal(page.sees.mood, 'listening', 'five quiet minutes do not end the talk');
  await later(5 * 60_000 + 1000);
  assert.equal(page.sees.mood, 'idle', 'ten of them do');
  assert.equal(page.sees.talk, false);
  await press('mic');
  await press('mic');
  assert.deepEqual([page.sees.mood, page.sees.talk], ['idle', false], 'and so does the second press');
  await press('close');
});

test('a busy moment does not end the job, and two of them do', async () => {
  const side = open('side');
  replies.push({ busy: true });
  looks = 0;
  assert.equal(await side.ask('Find a lamp'), 'Done.');
  assert.equal(asked.length, 2);
  assert.match(asked[0].page.text, /^Lamps/);
  replies.push({ busy: true }, { busy: true });
  assert.match(await side.ask('Find a lamp'), /could not think/);
});

test('what they said must not go out stays, without a question, and what is only said to be done is asked again', async () => {
  const side = open('side');
  replies.push(
    { say: 'I have written the reply.' },
    { say: 'Writing it.', actions: [{ do: 'type', id: 1, text: 'Shukriya!' }] },
    { say: 'Posting it.', actions: [{ do: 'click', id: 2, final: true }] },
    { say: 'I have written it, and did not send it.' },
  );
  assert.equal(await side.ask('Jawab likho, bhejna nahi'), 'I have written it, and did not send it.');
  const steps = asked.at(-1).steps;
  assert.match(steps[0], /^You said "I have written the reply\." but made no move/);
  assert.match(steps[1], /^Wrote/);
  assert.match(steps[2], /^Did not do "Press “Post”"/);
  assert.equal(steps.length, 3);
});

/** Somebody else signs in, about whom our servers know this. */
async function somebody(known) {
  const side = open('side');
  await side.press('signOut');
  Object.assign(server, PAID, USUAL, known);
  chrome.storage.local.kept.account = { idToken: token(), refreshToken: 'made up', atMs: Date.now() };
  did.length = sent.length = opened.length = closed.length = 0;
  const view = open('side');
  await settled();
  return view;
}
const later = async (is) => {
  for (let i = 0; i < 50 && !is(); i++) await settled();
  assert.ok(is());
};

const last = (view) => view.sees.lines.at(-1).text;

test('somebody new talks with her for free: ready answers, no model, and their words stay here', async () => {
  const side = await somebody({ ws: undefined });
  assert.deepEqual([side.sees.ready, side.sees.free, side.sees.busy], [false, true, false]);
  assert.match(last(side), /main Vexa hun/);
  await side.press('say', { text: 'mera kapron ka karobar hai, ads chalane hain' });
  const [, , plan, ads] = side.sees.lines.map(({ text }) => text);
  assert.match(plan, /sambhaal lungi/);
  assert.match(ads, /^Ads aur campaigns/);
  assert.match(last(side), /ek plan le lein/);
  await side.press('say', { text: 'How much does it cost me?' });
  assert.match(side.sees.lines.at(-2).text, /start at \$26 for 30 days, and the whole team is \$32/);
  assert.ok(!did.some((what) => /read the page|vexaAgentStep|vexaChat/.test(what)), did.join());
  assert.ok(!sent.some((body) => /kapron|How much/.test(body)));
  // The plans are one press away, and so is the way back. She says hello once.
  await side.press('plans');
  assert.deepEqual([side.sees.free, side.sees.offer.pick], [false, 'all']);
  await side.press('talk');
  assert.equal(side.sees.free, true);
  assert.equal(side.sees.lines.filter(({ text }) => /main Vexa hun/.test(text)).length, 1);
});

test('once they have paid she begins with what they had told her', async () => {
  const side = await somebody({ ws: undefined });
  await side.press('say', { text: 'mera kapron ka karobar hai, ads chalane hain' });
  await side.press('plans');
  await side.press('pay', { plan: 'all', billing: 'month' });
  Object.assign(server, PAID, { tab: { ...server.tab, url: 'https://velocityrides.app/studio/start?paid=card' } });
  await later(() => side.sees.ask);
  assert.equal(side.sees.ask.words, 'mera kapron ka karobar hai, ads chalane hain');
  assert.match(last(side), /us se shuru karun\?$/);
  asked.length = 0;
  await side.press('yes');
  await later(() => !side.sees.busy);
  assert.deepEqual([asked[0].heard.en, side.sees.ask], ['mera kapron ka karobar hai, ads chalane hain', null]);
  await side.ask('yes'); // only once
  assert.equal(asked[0].heard.en, 'yes');
});

test('paying comes first: without a plan there are the plans, and nothing is heard or read', async () => {
  const side = await somebody({ ws: undefined });
  await side.press('plans');
  assert.equal(side.sees.ready, false);
  assert.deepEqual(side.sees.offer.plans.map(({ id, month }) => [id, month]), [['content', 26], ['all', 32]]);
  assert.deepEqual([side.sees.offer.email, side.sees.offer.pick, side.sees.offer.day], ['sana@shop.example', 'all', 1]);
  assert.ok(!did.some((what) => /read the page|microphone|listened|vexaAgentStep|vexaChatHistory/.test(what)), did.join());
  // Their own first days are over, and a transfer of theirs waits for somebody to look at it.
  const [raised] = (await somebody({ ws: undefined, raised: true, payments: [{ status: 'pending', wid: null }] })).sees.offer.plans;
  assert.equal(raised.month, 28);
  assert.equal(open('side').sees.offer.checking, true);
});

test('Velocity’s own desk is not sold anything', async () => {
  const { sees } = await somebody({ ws: undefined, role: 'admin' });
  assert.deepEqual([sees.ready, sees.offer], [true, null]);
});

test('while we take no cards, or before an address is proved, there is only the way to our website', async () => {
  for (const known of [{ cardLive: false }, { proved: false }]) {
    const { sees } = await somebody({ ws: undefined, ...known });
    assert.deepEqual([sees.ready, sees.offer.plans, sees.offer.site], [false, [], 'https://velocityrides.app/studio/start']);
  }
});

test('a plan that has run out is offered again, and no trial day with it', async () => {
  const { sees } = await somebody({ workspace: { plan: 'content', paidUntilMs: Date.now() - 1 } });
  assert.deepEqual([sees.ready, sees.offer.pick, sees.offer.day, sees.offer.site], [false, 'content', 0, 'https://velocityrides.app/dashboard/social/billing']);
});

test('only Stripe’s page is opened for a card, and she starts when they are back and the plan runs', async () => {
  const side = await somebody({ ws: undefined, page: 'https://checkout.stripe.com.evil.example/c' });
  await side.press('plans');
  await side.press('pay', { plan: 'content', billing: 'month' });
  assert.deepEqual(opened, []);
  assert.match(side.sees.note, /did not open/);
  server.page = 'https://checkout.stripe.com/c/pay/1';
  await side.press('pay', { plan: 'content', billing: 'month' });
  assert.deepEqual(opened, [server.page]);
  assert.equal(side.sees.ready, false);
  Object.assign(server, PAID, { tab: { ...server.tab, url: 'https://velocityrides.app/studio/start?paid=card' } });
  await later(() => side.sees.ready && !side.sees.busy);
  assert.match(side.sees.lines.at(-2).text, /plan chal para hai/);
  assert.equal(side.sees.ask, null); // they had told her nothing before
  assert.ok(!did.includes('read the page'), 'not even the page they paid on');
});

test('a payment that is stopped costs nothing, and one that has arrived is not asked for again', async () => {
  const side = await somebody({ ws: undefined });
  await side.press('plans');
  await side.press('pay', { plan: 'all', billing: 'year' });
  server.tab.url = 'https://velocityrides.app/studio/start?paid=cancelled&plan=all&billing=year';
  await later(() => /Nothing was charged/.test(side.sees.note));
  assert.equal(side.sees.ready, false);
  server.payments = [{ status: 'approved', wid: null }]; // their transfer, while the card was on the screen
  await side.press('pay', { plan: 'all', billing: 'year' });
  assert.equal(side.sees.offer.arrived, true);
  Object.assign(server, PAID);
  await side.press('pay', { plan: 'all', billing: 'year' });
  assert.equal(side.sees.ready, true);
  assert.equal(opened.length, 1);
});

/** They pay for five credits on Stripe's page and are back on ours. */
async function buys(side) {
  assert.deepEqual([side.sees.limit.fitsAtMs, side.sees.limit.packs, side.sees.busy], [FRESH, [5, 10, 20], false]);
  await side.press('credits', { credits: 5 });
  assert.deepEqual(opened, [server.page]);
  assert.match(sent.findLast((body) => body?.includes('"credits"')), /"plan":"content","credits":5,"where":"billing"/);
  server.workspace = { ...server.workspace, creditDays: 5 };
  server.tab.url = 'https://velocityrides.app/dashboard/social/billing?paid=card';
  await later(() => closed.length && !side.sees.busy);
}

test('when their five hours are used up the job waits for credits, and then goes on', async () => {
  const side = await somebody({ full: 'vexaAgentStep' });
  asked.length = 0;
  await side.press('say');
  await buys(side);
  assert.deepEqual([asked.length, asked[0].heard.en, side.sees.limit, last(side)], [1, 'Find a lamp', null, 'Done.']);
});

test('work on the desk that does not fit waits as well, with the steps before it', async () => {
  const side = await somebody({ full: 'productHuntSearch' });
  const hunt = { say: 'I am hunting.', actions: [{ do: 'desk', call: 'productHuntSearch', data: { ask: 'lamps' }, name: 'Hunt for products to sell: "lamps"' }] };
  replies.push({ say: 'Reading.', actions: [{ do: 'wait' }] }, hunt, hunt, { say: 'I found two.', session: { usedPct: 12, endsAtMs: FRESH } });
  await side.press('say');
  await later(() => side.sees.limit?.packs.length && !side.sees.busy);
  asked.length = 0;
  await buys(side);
  assert.deepEqual(asked[0].steps, ['Waited']);
  assert.match(asked[1].steps[1], /^Done: Hunt for products/);
  assert.deepEqual([last(side), side.sees.session.usedPct], ['I found two.', 12]);
});

test('a video on any site goes with the job as a copy, and without one nothing goes', async () => {
  const film = 'R0xJ'.repeat(600);
  const side = await somebody({ video: film });
  const url = 'https://www.instagram.com/reel/abc/';
  const jobs = {
    researchStudyViral: { data: { links: [url] }, want: { links: [url], clip: film } },
    adminGenerateSocialPost: { data: { format: 'reel', reference: { url } }, want: { format: 'reel', reference: { url, clip: film } } },
  };
  for (const [call, { data, want }] of Object.entries(jobs)) {
    for (const video of [film, null]) {
      server.video = video;
      sent.length = 0;
      replies.push({ say: 'I am watching it.', actions: [{ do: 'desk', call, data, name: 'Watch the video', watch: 'page' }] }, { say: 'There.' });
      assert.equal(await side.ask('Learn from this video'), 'There.');
      assert.equal(sent.some((body) => body === JSON.stringify({ data: want })), Boolean(video), call);
      assert.match(asked.at(-1).steps[0], video ? /^Done: Watch the video/ : /^Did not work: Watch the video\. No video plays/);
    }
  }
});

test('Chrome’s own pages open, five of them and no other', async () => {
  const side = await somebody({});
  for (const [url, may] of [['chrome://downloads', true], ['chrome://settings/privacy', true], ['chrome://flags', false], ['chrome://settings/?q=a', false], ['chrome-extension://abc/x.html', false]]) {
    opened.length = 0;
    server.tab = null;
    replies.push({ say: 'Opening.', actions: [{ do: 'open', url }] }, { say: 'There.' });
    await side.ask('Open it');
    assert.deepEqual(opened, may ? [url] : [], url);
    assert.match(asked.at(-1).steps[0], may ? /^Opened chrome:.*tell them what to press/ : /cannot be opened/);
  }
});

test('without credits the card goes away, and a smaller thing can still be asked', async () => {
  const side = await somebody({ full: 'vexaAgentStep', cardLive: false });
  await side.press('say');
  assert.deepEqual(side.sees.limit.packs, []); // no cards: only the way to our website
  await side.press('later');
  assert.equal(side.sees.limit, null);
  server.full = null;
  assert.equal(await side.ask('Find a lamp'), 'Done.');
});

test('a yes to an older card is not a yes to this one', async () => {
  chrome.storage.local.kept.agreed = WORDING - 1;
  did.length = 0;
  const side = open('side');
  await settled();
  assert.equal(side.sees.agreed, false);
  await side.press('say');
  assert.deepEqual(did, []);
});

test('other words on the card come with another number', () => {
  const words = file('view.html').match(/<section id="consent"[^]*?<\/section>/)[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const print = createHash('sha256').update(words).digest('hex').slice(0, 12);
  assert.deepEqual([WORDING, print], [3, 'b5431e7794e8'], 'The card has changed: raise WORDING in vexa.js, then write both here.');
});
