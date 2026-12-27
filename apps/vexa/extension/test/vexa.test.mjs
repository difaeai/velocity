// Her real code, with stand-ins for Chrome, for our servers and for the model. Until the user agrees to the card she hears,
// reads and sends nothing; without a paid plan she only talks, and sells one; after that a job goes on to its end, waits for
// credits when their five hours are used up, and says only what is so.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';

import { INTRO, LINES } from '../lines.js';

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
/** What she only had written down: nobody thinks about it. */
const keeps = [];
let looks = 0;
/** What listens just now, and what she is saying aloud. */
const ears = new Set();
const aloud = [];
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
/** The store for uploads: what lies there, and which piece breaks off on its way or loses only its answer. */
const uploads = { files: {}, break: 0, mute: 0 };
let coming;
function takeIn(url, { headers: h, body }) {
  const command = h['X-Goog-Upload-Command'];
  const say = (more) => new Response('', { headers: { 'X-Goog-Upload-Size-Received': `${coming.bytes.length}`, ...more } });
  if (command === 'start') {
    coming = { name: JSON.parse(body).name, bytes: Buffer.alloc(0), size: Number(h['X-Goog-Upload-Header-Content-Length']), pieces: 0 };
    assert.equal(url.searchParams.get('name'), coming.name);
    return say({ 'X-Goog-Upload-URL': `${url}&upload_id=1` });
  }
  if (command === 'query') return say({ 'X-Goog-Upload-Status': uploads.files[coming.name] ? 'final' : 'active' });
  assert.equal(Number(h['X-Goog-Upload-Offset']), coming.bytes.length, 'a piece in its own place');
  const nth = ++coming.pieces;
  if (nth === uploads.break) throw new TypeError('Failed to fetch');
  coming.bytes = Buffer.concat([coming.bytes, body]);
  if (command.endsWith('finalize')) uploads.files[coming.name] = coming.bytes;
  if (nth === uploads.mute) throw new TypeError('Failed to fetch');
  return say({});
}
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
  windows: {
    onFocusChanged: event(),
    get: async () => ({ state: server.window ?? 'normal' }),
    update: async (id, to) => void Object.assign(server, { window: to.state, focused: to.focused }),
  },
  action: { onClicked: event(), setBadgeText: async () => {} },
  offscreen: { createDocument: async () => {} },
  scripting: {
    async executeScript({ files, args }) {
      if (!files?.includes('box.js')) did.push('read the page'); // box.js only puts her on it
      if (args?.[0] === 'watch') return [{ result: server.video && { seconds: 8, recorded: true } }];
      if (args?.[0] === 'watched') return [{ result: { at: 8, over: true, clip: server.video } }];
      if (args?.[0] === 'unsaved') return [{ result: server.unsaved ?? null }];
      if (args?.[0] === 'act' && args[1][1]) return [{ result: { note: 'Pressed "Post"' } }];
      if (args?.[0] === 'act') return [{ result: args[1][0].do === 'type' ? { note: 'Wrote "Shukriya!" in text box "Reply"' } : { ask: 'Post', words: 'Shukriya!', offered: server.offered } }];
      if (server.blank || server.window === 'minimized') return [{ result: { url: tab.url, title: tab.title, text: '(there is more below)' } }];
      // The first look comes too early: nothing but a button is there.
      return [{ result: { url: tab.url, title: tab.title, text: `${looks++ ? 'Lamps\n' : ''}[1] button "Buy"` } }];
    },
  },
};
const mediaDevices = {
  async getUserMedia() {
    did.push('opened the microphone');
    return { getAudioTracks: () => [{ label: 'Headset', stop() {}, getSettings: () => ({ echoCancellation: 'all' }) }] };
  },
};
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true, mediaDevices, permissions: { query: async () => ({ state: 'granted' }) } } });
Object.assign(globalThis, {
  location: { origin: SELF.slice(0, -1) },
  MediaStream: class {},
  AudioContext: class {
    createAnalyser = () => ({ context: this, getFloatTimeDomainData() {} });
    createMediaStreamSource = () => ({ connect() {} });
    close() {}
  },
  webkitSpeechRecognition: class {
    start = () => did.push('listened') && ears.add(this);
    abort = () => ears.delete(this);
  },
  SpeechSynthesisUtterance: class {
    constructor(text) {
      this.text = text;
    }
  },
  speechSynthesis: { getVoices: () => [], speak: (part) => aloud.push(part), cancel: () => aloud.splice(0).forEach((part) => part.onerror()) },
  async fetch(url, { method, headers, body }) {
    const { pathname, hostname } = new URL(url);
    if (hostname === 'firebasestorage.googleapis.com') return takeIn(new URL(url), { headers, body });
    did.push(`${method} ${pathname}`);
    sent.push(body);
    // This function no longer fits into their five hours, until there are credits.
    if (pathname === `/${server.full}` && !server.workspace.creditDays) {
      return Response.json({ error: { message: 'That is more than Vexa has left for these five hours.', status: 'RESOURCE_EXHAUSTED', details: { fitsAtMs: FRESH } } }, { status: 429 });
    }
    const answer = ANSWERS[pathname.split(/[/:]/).at(-1)];
    if (answer) {
      const said = await answer(body);
      return Response.json(said, { status: said.status ?? 200 });
    }
    if (pathname === '/vexaChatHistory') return Response.json({ result: { rows: [], next: null, ...structuredClone(server.chats) } });
    const step = url.endsWith('vexaAgentStep') && JSON.parse(body).data;
    if (step.over) return Response.json({ result: keeps.push(step) && {} });
    const next = step && asked.push(step) && (await replies.shift());
    if (next?.busy) return Response.json({ error: { message: 'Vexa could not think just now. Say it again in a minute.', status: 'UNAVAILABLE' } }, { status: 503 });
    return Response.json({ result: { rows: [], lang: 'en', heard: '', say: 'Done.', voice: '', actions: [], ...next } });
  },
});
await import('../core.js');
await import('../background.js');
await import('../vexa.js');

const STARTS = /^(Shuru karun|Shall I start)\?$/;
/** The box on the page or the window at the side: `sees` is what she told it last. */
function open(name) {
  const view = { name, sender: { origin: location.origin }, onMessage: event(), onDisconnect: event(), postMessage: (state) => (view.sees = { ...state }) };
  view.press = async (what, more) => {
    view.onMessage.fire({ do: what, text: 'Find a lamp', ...more });
    await settled();
  };
  /** Ask, and wait for the end of the job. */
  view.ask = async (text) => {
    asked.length = 0;
    await view.press('say', { text });
    while (view.sees.busy) await (STARTS.test(view.sees.ask?.title) ? view.press('yes') : settled());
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
  // First of all their language, and then who she is.
  await side.press('language', { lang: 'xx' });
  assert.deepEqual([side.sees.tongue, side.sees.lines], [null, []]);
  await side.press('language', { lang: 'ur' });
  assert.equal(chrome.storage.local.kept.tongue, 'ur');
  assert.deepEqual(side.sees.lines.map(({ text }) => text), [...INTRO, LINES.first].map(({ roman }) => roman));
  assert.ok(!did.some((what) => /read the page|POST .vexaAgentStep|microphone/.test(what)), did.join());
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

test('she answers in the language they chose, and changes it when they say so', async () => {
  const side = open('side');
  await side.ask('How are you today my dear friend?');
  assert.equal(asked[0].lang, 'ur');
  assert.equal(await side.ask('English mein baat karo'), LINES.now.en);
  assert.deepEqual([asked.length, side.sees.tongue], [0, 'en']);
  await side.ask('Kya haal hai?');
  assert.equal(asked[0].lang, 'en');
  await side.press('language', { lang: 'ur' });
  assert.equal(last(side), LINES.now.roman);
});

test('she says how she understood the job and begins on their yes; what they say instead comes first', async () => {
  const side = open('side');
  await settled();
  const writes = { say: 'Samajh gayi: Sana ko jawab likhti hun.', actions: [{ do: 'type', id: 1, text: 'Shukriya!' }] };
  replies.push(writes, writes, { say: 'Likh rahi hun.', actions: [{ do: 'type', id: 1, text: 'Shukriya!' }] }, { say: 'Ho gaya.' });
  asked.length = 0;
  await side.press('say', { text: 'Sana ke comment ka jawab likh do' });
  await later(() => side.sees.ask);
  assert.deepEqual([side.sees.ask, last(side)], [{ title: 'Shuru karun?', words: '' }, writes.say]);
  await side.press('say', { text: 'Ali ko, Sana ko nahi' });
  await later(() => side.sees.ask);
  assert.deepEqual([asked[1].heard.en, asked[1].steps.length], ['Ali ko, Sana ko nahi', 1]);
  assert.match(asked[1].steps[0], /They did not say yes, and nothing is done yet/);
  await side.press('yes');
  await later(() => !side.sees.busy);
  // Asked once, not before every step.
  assert.deepEqual([last(side), asked.at(-1).steps.filter((step) => /^Wrote/.test(step)).length], ['Ho gaya.', 2]);
});

test('they cut in while she talks or works: she falls silent, listens, and takes that up', async () => {
  const page = await somebody({}, 'en', 'page');
  const says = (en) => ears.forEach((ear) => ear.onresult({ results: [[{ transcript: ear.lang === 'en-US' ? en : '' }]] }));
  const hears = async (text) => later(() => aloud.some((part) => part.text === text));
  const ends = () => aloud.splice(0).at(-1).onend();
  const posts = { do: 'click', id: 1, final: true };
  replies.push(
    { say: 'I look at your orders and answer all.', actions: [{ do: 'wait' }] },
    { say: 'Only the new ones, then.', actions: [{ do: 'wait' }] },
    { say: 'Two are new.', actions: [{ do: 'wait' }, { do: 'wait' }] },
    { say: '', voice: '', actions: [] },
    { say: 'I post it now.', actions: [posts] },
    { say: 'All done.' },
  );
  await page.press('mic');
  asked.length = 0;
  says('Please check all my orders and answer them');
  await hears('I look at your orders and answer all.');
  // Her own voice out of the loudspeaker, and a word that only means "I am listening".
  says('look at your orders and');
  says('achha');
  await settled();
  assert.equal(aloud.length, 1);
  says('no wait only the new ones');
  assert.deepEqual([aloud.length, page.sees.note], [0, 'Listening…']);
  await hears('Only the new ones, then.');
  assert.deepEqual([asked[1].heard.en, asked[1].steps.length], ['no wait only the new ones', 1]);
  ends();
  await hears('Shall I start?');
  ends();
  says('yes start');
  await hears('Two are new.');
  says('and what about the blue shoes');
  // The model finds that this was said to somebody else, so the job goes on as it was.
  await hears('I post it now.');
  assert.match(asked[3].steps.at(-1), /^They cut in while you were at "Please check all my orders and answer them"/);
  assert.deepEqual(asked.slice(3).map(({ heard }) => heard.en), ['and what about the blue shoes', 'no wait only the new ones']);
  // A yes from before her question posts nothing.
  await later(() => page.sees.ask);
  says('yes');
  await new Promise((r) => setTimeout(r, 1700));
  assert.equal(page.sees.ask.title, 'Press “Post”?');
  ends();
  await hears('Shall I go ahead?');
  ends();
  await settled();
  says('yes');
  await hears('All done.');
  assert.match(asked.at(-1).steps.at(-1), /Pressed "Post"/);
  // The end of a job is no wall either: their words are the next thing she hears.
  says('thank you now show me the stock');
  await later(() => asked.at(-1).heard.en === 'thank you now show me the stock');
  await page.press('close');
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

test('an order that only stands in its form is not told as taken, and nobody gets an address that is made up', async () => {
  const side = open('side');
  server.unsaved = { left: 'First name: Hina', by: 'Create' };
  replies.push(
    { say: 'I will write down the order.', actions: [{ do: 'type', id: 1, text: 'Hina' }, { do: 'type', id: 1, text: 'hina@example.com' }] },
    { say: 'The new order for Hina has been added.' },
    { say: 'It is all filled in, but not saved yet. Press Create.' },
  );
  assert.match(await side.ask('Take an order for Hina'), /^It is all filled in, but not saved yet/);
  const { steps } = asked.at(-1);
  assert.match(steps[1], /^Did not write hina@example\.com: nobody gave you that address/);
  assert.match(steps[2], /^You said "The new order for Hina has been added\.", but nothing is saved: this page still holds First name: Hina\. The button "Create" saves it/);
  // Told once, and she says it again: they hear from the app how it stands.
  replies.push(
    { say: 'I will write down the order.', actions: [{ do: 'type', id: 1, text: 'Hina' }] },
    { say: 'The new order for Hina has been added.' },
    { say: 'Hina’s order has been added.' },
  );
  assert.equal(await side.ask('Take the order again'), LINES.unsaved.en);
  server.unsaved = null;
});

test('an order is not saved while the buyer’s phone number stands nowhere', async () => {
  const side = open('side');
  const save = { say: 'Saving it.', actions: [{ do: 'click', id: 2, final: true }] };
  replies.push(save, { say: 'I wrote no number, because the page has no box for it.' });
  assert.match(await side.ask('Take an order: Hina, 0301 1111111, two lamps'), /no box for it/);
  assert.match(asked.at(-1).steps.at(-1), /^Did not press "Post" yet: .* 0301 1111111, and it is not written here/);
  // She said that all was in, and the form still had the payment to choose.
  server.offered = ['Cash on delivery', 'Other'];
  replies.push(save, { say: 'This form has no payment.' });
  await side.ask('Take an order: Hina, two lamps, cash on delivery');
  delete server.offered;
  assert.match(asked.at(-1).steps.at(-1), /^Did not press "Post" yet: they gave you the payment "Cash on delivery"/);
});

test('every chat can be found again, with what was done in it, and gone on with', async () => {
  const side = open('side');
  await side.press('fresh');
  const work = { do: 'desk', call: 'researchStudyViral', data: {}, name: 'Watch the video X' };
  let learned;
  ANSWERS.researchStudyViral = () => new Promise((done) => (learned = done)); // it takes longer than she waits
  replies.push({ say: 'I will press it.', actions: [{ do: 'type', id: 1, text: 'Hi' }, work] }, { say: 'It is going on.' });
  await side.ask('Learn from it');
  const { chat, turn } = asked.at(-1);

  await side.press('fresh');
  assert.deepEqual([side.sees.lines, side.sees.chats], [[], null]);
  // It is done while they are in another chat: it stands where they asked for it.
  replies.push({ say: 'I learned from the video.' });
  learned({ result: { studied: 1 } });
  await later(() => side.sees.lines.at(-1)?.text === 'I learned from the video.');
  assert.deepEqual([asked.at(-1).chat, asked.at(-1).turn], [chat, turn]);
  assert.match(asked.at(-1).steps[0], /^Done: Watch the video X/);

  server.chats = { rows: [{ id: 'chat-old', title: 'Take an order', updatedAtMs: Date.now() - 86_400_000, jobs: ['Take an order'] }], next: 'chat-old' };
  await side.press('chats');
  assert.deepEqual(side.sees.chats.rows.map(({ title }) => title), ['Take an order']);
  await side.press('chats', { more: true });
  assert.equal(side.sees.chats.rows.length, 2);
  server.chats = { rows: [{ question: 'And two lamps', answer: 'Added.', sequence: 2 }, { question: 'Take an order', did: ['Pressed button "Create"'], answer: 'Saved.', sequence: 1 }], next: 'turn-1' };
  await side.press('chat', { id: 'chat-old' });
  const seen = () => side.sees.lines.map(({ who, text }) => `${who}: ${text}`);
  assert.deepEqual(seen(), ['you: Take an order', 'step: Pressed button "Create"', 'vexa: Saved.', 'you: And two lamps', 'vexa: Added.']);
  server.chats = { rows: [{ question: 'Hello', answer: 'Hi.', sequence: 0 }], next: null };
  await side.press('earlier');
  assert.deepEqual([seen()[0], seen().length, side.sees.earlier], ['you: Hello', 7, null]);
  replies.push({ say: 'Marked as paid.' });
  await side.ask('Mark it as paid');
  assert.equal(asked.at(-1).chat, 'chat-old');
  delete server.chats;
  delete ANSWERS.researchStudyViral;
});

test('what she did before they stopped her is kept', async () => {
  const side = open('side');
  let go;
  replies.push({ say: 'I press it.', actions: [{ do: 'type', id: 1, text: 'Hi' }] }, new Promise((done) => (go = done)));
  keeps.length = 0;
  side.press('say', { text: 'Write hi' });
  await later(() => side.sees.ask);
  await side.press('yes');
  await later(() => asked.at(-1).steps.some((s) => /^Wrote/.test(s)));
  await side.press('mic');
  await later(() => keeps.length);
  assert.equal(keeps[0].turn, asked.at(-1).turn);
  assert.deepEqual(keeps[0].steps.map((s) => s.split(' ')[0]), ['Wrote', 'Stopped']);
  go({ say: '' });
});

/** Somebody else signs in, about whom our servers know this. */
async function somebody(known, tongue = 'ur', name = 'side') {
  const side = open('side');
  await side.press('signOut');
  assert.equal(side.sees.tongue, null);
  chrome.storage.local.kept.tongue = tongue;
  Object.assign(server, PAID, USUAL, known);
  chrome.storage.local.kept.account = { idToken: token(), refreshToken: 'made up', atMs: Date.now() };
  did.length = sent.length = opened.length = closed.length = 0;
  const view = open(name);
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
  const [, , ads] = side.sees.lines.map(({ text }) => text);
  assert.match(ads, /^Ads aur campaigns/);
  assert.match(last(side), /ek plan le lein/);
  await side.press('say', { text: 'How much does it cost me?' });
  assert.match(side.sees.lines.at(-2).text, /30 din ke liye 26 dollar se shuru hote hain, aur poori team 32 dollar ki hai/);
  assert.ok(!did.some((what) => /read the page|vexaAgentStep|vexaChat/.test(what)), did.join());
  assert.ok(!sent.some((body) => /kapron|How much/.test(body)));
  // The plans are one press away, and so is the way back. She says hello once.
  await side.press('plans');
  assert.deepEqual([side.sees.free, side.sees.offer.pick], [false, 'all']);
  await side.press('talk');
  assert.equal(side.sees.free, true);
  assert.equal(side.sees.lines.filter(({ text }) => /main Vexa hun/.test(text)).length, 1);
});

test('somebody new chooses the language first, and hears who she is before anything else', async () => {
  const side = await somebody({ ws: undefined }, null);
  assert.deepEqual([side.sees.free, side.sees.tongue, side.sees.lines], [true, null, []]);
  await side.press('language', { lang: 'en' });
  assert.deepEqual(side.sees.lines.map(({ text }) => text), [...INTRO, LINES.first].map(({ en }) => en));
  await side.press('say', { text: 'I sell clothes and want ads' });
  assert.match(last(side), /choose a plan/);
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

test('what our servers could not do is not called done, and their own words say why', async () => {
  const side = await somebody({});
  const post = { say: 'I post it.', actions: [{ do: 'desk', call: 'adminReviewSocialPost', data: {}, name: 'Post this reel now', ask: true, words: 'Eid' }, { do: 'wait' }] };
  for (const [result, line] of [
    [{ ok: false, published: 0, failed: 1, note: 'Not on instagram: The picture is too small' }, 'Did not work: Post this reel now. Not on instagram: The picture is too small'],
    [{ ok: true, published: 1, failed: 1, note: 'Not on facebook: Not connected.' }, 'Done: Post this reel now. Not on facebook: Not connected.'],
    [{ ok: true, published: 2, failed: 0, note: '' }, 'Done: Post this reel now'],
    [{ ok: true, status: 'scheduled' }, 'Done: Post this reel now'],
    [{ ok: false, status: 'Could not read the store: it answered 401.' }, 'Did not work: Post this reel now. Could not read the store: it answered 401.'],
  ]) {
    ANSWERS.adminReviewSocialPost = () => ({ result });
    replies.push(post, { say: 'There.' });
    side.press('say', { text: 'Post it' });
    await later(() => side.sees.ask?.title === 'Post this reel now?');
    await side.press('yes');
    await later(() => !side.sees.busy);
    assert.equal(side.sees.lines.filter((l) => l.who === 'step').findLast((l) => /reel now/.test(l.text)).text, line);
    // What was planned after it stood on its being done.
    assert.equal(asked.at(-1).steps.length, result.ok ? 2 : 1);
    assert.ok(asked.at(-1).steps[0].startsWith(line));
  }
  delete ANSWERS.adminReviewSocialPost;
});

test('she does not say that it cannot be done while it is being done', async () => {
  const side = await somebody({});
  let learned;
  ANSWERS.researchStudyViral = () => new Promise((done) => (learned = done));
  replies.push(
    { say: 'My team watches it.', actions: [{ do: 'desk', call: 'researchStudyViral', data: {}, name: 'Watch the video X' }] },
    { say: 'Instagram is asking to sign in, so my team cannot watch the video.' },
    { say: 'My team is at it. I tell you when they are done.' },
  );
  assert.equal(await side.ask('Learn from this video'), 'My team is at it. I tell you when they are done.');
  assert.match(asked.at(-1).steps.at(-1), /^You said "Instagram is asking to sign in, .* but what you started is still going on/);
  // They sign out before it ends: it is not told to whoever signs in next.
  const next = await somebody({});
  asked.length = 0;
  learned({ result: { note: 'Watched 1 reel and took it apart.' } });
  for (let i = 0; i < 5; i++) await settled();
  assert.deepEqual([asked, next.sees.lines], [[], []]);
  delete ANSWERS.researchStudyViral;
});

test('only a refused sign-in signs them out: not a line that is down, nor a busy Google', async () => {
  const side = await somebody({});
  const { token: usual } = ANSWERS;
  const hour = () => (chrome.storage.local.kept.account.atMs = 0); // it has to be renewed
  for (const [how, says] of [
    [() => { throw new TypeError('Failed to fetch'); }, /^No answer from the network/],
    [() => ({ status: 503, error: { message: 'UNAVAILABLE' } }), /^Vexa did not answer/],
  ]) {
    ANSWERS.token = how;
    hour();
    assert.match(await side.ask('Find a lamp'), says);
    assert.ok(chrome.storage.local.kept.account, 'still signed in');
  }
  ANSWERS.token = () => ({ status: 400, error: { message: 'TOKEN_EXPIRED' } });
  hour();
  await side.press('say');
  await later(() => side.sees.signed === false);
  assert.equal(chrome.storage.local.kept.account, undefined);
  assert.deepEqual(side.sees.lines.map((l) => l.text), ['Sign in to Vexa again.'], 'whoever comes next reads nothing of theirs');
  ANSWERS.token = usual;
});

test('a window that is not hers gets no word', async () => {
  const theirs = { name: 'side', sender: { origin: 'https://shop.example' }, onMessage: event(), onDisconnect: event(), postMessage: (state) => (theirs.sees = state) };
  chrome.runtime.onConnect.fire(theirs);
  await settled();
  assert.equal(theirs.sees, undefined);
});

test('a video on any site goes to her team as a copy, piece by piece, and without one nothing goes', async () => {
  const film = Buffer.from(Array.from({ length: 700_000 }, (_, i) => i % 251));
  const side = await somebody({ video: film });
  const url = 'https://www.instagram.com/reel/abc/';
  const jobs = {
    researchStudyViral: { data: { links: [url] }, want: (clip) => ({ links: [url], clip }), break: 2 },
    adminGenerateSocialPost: { data: { format: 'reel', reference: { url } }, want: (clip) => ({ format: 'reel', reference: { url, clip } }), mute: 3 },
  };
  for (const [call, { data, want, ...trouble }] of Object.entries(jobs)) {
    for (const video of [film.toString('base64'), null]) {
      server.video = video;
      sent.length = 0;
      Object.assign(uploads, { files: {}, break: 0, mute: 0, ...trouble });
      replies.push({ say: 'I am watching it.', actions: [{ do: 'desk', call, data, name: 'Watch the video', watch: 'page' }] }, { say: 'There.' });
      assert.equal(await side.ask('Learn from this video'), 'There.');
      const [[name, bytes] = []] = Object.entries(uploads.files);
      const id = name?.match(/^workspaces\/w1\/socialUploads\/vexa-in-chrome-([\w-]{8,64})$/)[1];
      assert.equal(Boolean(id), Boolean(video), call);
      if (video) assert.ok(film.equals(bytes), 'every piece of it, in its order');
      assert.equal(sent.some((body) => body === JSON.stringify({ data: want(id) })), Boolean(video), call);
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

test('a minimised window comes back before she reads in it, and of an empty page she knows nothing', async () => {
  const side = open('side');
  server.window = 'minimized';
  await side.ask('Find me a lamp');
  assert.deepEqual([server.window, server.focused], ['normal', false], 'behind what they are working in');
  assert.match(asked[0].page.text, /button "Buy"/);
  server.blank = true;
  await side.ask('Find me a lamp');
  assert.match(asked[0].page.text, /^\(Nothing on this page can be read, so what is on it is not known/);
  server.blank = false;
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
  assert.deepEqual([WORDING, print], [4, '3b7004f92f8a'], 'The card has changed: raise WORDING in vexa.js, then write both here.');
});
