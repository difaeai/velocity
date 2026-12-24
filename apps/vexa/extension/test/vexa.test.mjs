// Her real code, with stand-ins for Chrome and for the model. Until the user agrees to the card she hears, reads and sends
// nothing; after that a job goes on to its end, and says only what is so.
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

globalThis.chrome = {
  runtime: {
    onInstalled: event(),
    onMessage: event(),
    onConnect: event(),
    getURL: (path) => SELF + path,
    sendMessage: (m) => new Promise((reply) => chrome.runtime.onMessage.fire(m, { url: `${SELF}vexa.html` }, reply)),
  },
  storage: { local: area(), session: area() },
  tabs: { onActivated: event(), onUpdated: event(), query: async () => [tab], get: async () => tab, create: async ({ url }) => ({ ...tab, id: 2, url }) },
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
    did.push(`${method} ${new URL(url).pathname}`);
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
  view.press = async (what, text = 'Find a lamp') => {
    view.onMessage.fire({ do: what, text });
    await settled();
  };
  /** Ask, and wait for the end of the job. */
  view.ask = async (text) => {
    asked.length = 0;
    await view.press('say', text);
    while (view.sees.busy) await settled();
    return view.sees.lines.filter((l) => l.who === 'vexa').at(-1).text;
  };
  chrome.runtime.onConnect.fire(view);
  return view;
}

test('nothing is heard, read or sent until they agree, whatever is pressed', async () => {
  // Signed in with an older version: their yes is the only thing missing.
  chrome.storage.local.kept.account = { idToken: 'made up', refreshToken: 'made up', atMs: Date.now() };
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
