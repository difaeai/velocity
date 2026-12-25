// Her real code, with stand-ins for Chrome, for our servers and for the model. Until the user agrees to the card she hears,
// reads and sends nothing; without a paid plan she sells one; after that a job goes on to its end, and says only what is so.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const SELF = 'chrome-extension://vexa/';
const file = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const WORDING = Number(file('vexa.js').match(/const WORDING = (\d+);/)[1]);
const settled = () => new Promise((r) => setTimeout(r, 100));

/** What she heard, read and sent. */
const did = [];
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
const USUAL = { role: undefined, proved: true, raised: false, cardLive: true, page: 'https://checkout.stripe.com/c/pay/1', tab: null };
const server = { ...PAID, ...USUAL };
const opened = [];
const token = () => `x.${Buffer.from(JSON.stringify({ user_id: 'u1', name: 'ثنا', email: 'sana@shop.example', email_verified: server.proved, role: server.role, ws: server.ws })).toString('base64url')}.x`;
const typed = (row) => ({ fields: Object.fromEntries(Object.entries(row).map(([key, v]) => [key, v === null ? { nullValue: v } : typeof v === 'number' ? { integerValue: String(v) } : { [`${typeof v}Value`]: v }])) });
const plans = (more) => ['content', 'all'].map((id, i) => ({ id, name: id, tagline: '', month: 26 + 6 * i + more, year: (23 + 6 * i + more) * 12 }));
const ANSWERS = {
  token: () => ({ id_token: token(), refresh_token: 'made up' }),
  batchGet: (body) => [{ found: typed(body.includes('/config/settlementAccounts') ? { cardLive: server.cardLive } : server.workspace), readTime: 'now' }],
  runQuery: () => [{ readTime: 'now' }, ...server.payments.map((row) => ({ document: typed(row) }))],
  plans: () => ({ day: 1, today: plans(0), raised: plans(2) }),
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
  },
  windows: { onFocusChanged: event() },
  action: { onClicked: event(), setBadgeText: async () => {} },
  offscreen: { createDocument: async () => {} },
  scripting: {
    async executeScript({ files, args }) {
      if (!files?.includes('box.js')) did.push('read the page'); // box.js only puts her on it
      if (args?.[0] === 'act') return [{ result: args[1][0].do === 'type' ? { note: 'Wrote "Shukriya!" in text box "Reply"' } : { ask: 'Post', words: 'Shukriya!' } }];
      // The first look comes too early: nothing but a button is there.
      return [{ result: { url: tab.url, title: tab.title, text: `${looks++ ? 'Lamps\n' : ''}[1] button "Buy"` } }];
    },
  },
};
const mediaDevices = {
  async getUserMedia() {
    did.push('opened the microphone');
    return { getAudioTracks: () => [{ stop() {} }] };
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
  did.length = opened.length = 0;
  const view = open('side');
  await settled();
  return view;
}
const later = async (is) => {
  for (let i = 0; i < 50 && !is(); i++) await settled();
  assert.ok(is());
};

test('paying comes first: without a plan there are the plans, and nothing is heard or read', async () => {
  const side = await somebody({ ws: undefined });
  assert.equal(side.sees.ready, false);
  assert.deepEqual(side.sees.offer.plans.map(({ id, month }) => [id, month]), [['content', 26], ['all', 32]]);
  assert.deepEqual([side.sees.offer.email, side.sees.offer.pick, side.sees.offer.day], ['sana@shop.example', 'all', 1]);
  await side.press('mic');
  assert.ok(!did.some((what) => /read the page|microphone|listened|vexaAgentStep|vexaChatHistory/.test(what)), did.join());
  await side.press('close');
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
  await side.press('pay', { plan: 'content', billing: 'month' });
  assert.deepEqual(opened, []);
  assert.match(side.sees.note, /did not open/);
  server.page = 'https://checkout.stripe.com/c/pay/1';
  await side.press('pay', { plan: 'content', billing: 'month' });
  assert.deepEqual(opened, [server.page]);
  assert.equal(side.sees.ready, false);
  Object.assign(server, PAID, { tab: { ...server.tab, url: 'https://velocityrides.app/studio/start?paid=card' } });
  await later(() => side.sees.ready);
  assert.match(side.sees.lines.at(-1).text, /your plan is running/);
  assert.ok(!did.includes('read the page'), 'not even the page they paid on');
});

test('a payment that is stopped costs nothing, and one that has arrived is not asked for again', async () => {
  const side = await somebody({ ws: undefined });
  await side.press('pay', { plan: 'all', billing: 'year' });
  server.tab.url = 'https://velocityrides.app/studio/start?paid=cancelled';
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
  assert.deepEqual([WORDING, print], [1, 'f055433d6444'], 'The card has changed: raise WORDING in vexa.js, then write both here.');
});
