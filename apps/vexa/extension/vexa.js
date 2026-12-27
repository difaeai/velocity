/**
 * Vexa herself: her ears, her voice and her work. She lives in a hidden page of the extension, so she goes on listening
 * and working while pages come and go. What the user sees of her is view.js: on the page while they talk, at the side when
 * they type.
 *
 * One request is a loop: look at the page, ask the backend for the next few moves, make them, look again, until there are
 * none left. Before she begins she says how she understood the job, and waits for their go. She hears Urdu and English at the
 * same time and answers in the language they chose. They may cut in while she talks or works: she stops and listens.
 */
import { ApiError, SignedOut, browser, call, checkout, credits, follow, leaveCopy, offer, plan, signIn, signedIn, sleep, warm } from './api.js';
import { INTRO, LINES, freeTalk, tongueIn } from './lines.js';

const { answer, oneByOne, stops, cutsIn, asksToStart, holdsBack, onlyTalk, givesUp, takesForSaved, madeUp, leftOut, runsUntil, cleanUrl, pickVoice, pieces } = globalThis.vexa;

/** A request that needs more looks at the page than this has lost its way. */
const MAX_LOOKS = 20;
/** Nobody talking for this long: let go of the microphone. In talking mode they said that she should stay with them. */
const QUIET_MS = 60_000;
const TALK_MS = 10 * 60_000;
/** Which wording of the card in view.html they agree to. Raise it when the words change: she then asks everybody again. */
const WORDING = 4;

/** The request she is working on, or null. */
let job = null;
/**
 * Work on the desk that finished after its request was over, to be told at the next quiet moment, and what they had asked for
 * it. Whoever signs in next gets a list of their own.
 */
let news = [];
/** The request that did not fit into their five hours any more. It goes on where it stopped once they add credits. */
let waiting = null;
let fits;
/** It waits no longer. */
function letGo() {
  clearTimeout(fits);
  waiting = state.limit = null;
}
/** She has said hello. In the free talk before anything is paid for: they have told her what they want, and what is to be done first. */
let met = false;
let told = false;
let first = null;

// ── What the user sees ──────────────────────────────────────────────────────

const state = { agreed: null, signed: null, tongue: null, offer: null, free: false, limit: null, session: null, opening: false, ready: false, on: false, busy: false, talk: false, sound: false, talking: false, mood: 'idle', note: '', lines: [], chat: null, chats: null, earlier: null, ask: null };
const views = new Set();

function show(change) {
  Object.assign(state, change, { busy: Boolean(job) });
  views.forEach((view) => view.postMessage(state));
}

let lines = 0;
/** Add a line to the conversation, or rewrite one of its lines. */
function write(who, text, line) {
  if (line) line.text = text;
  else {
    line = { id: ++lines, who, text };
    state.lines = [...state.lines.slice(-399), line];
  }
  show();
  return line;
}

// ── Her ears ────────────────────────────────────────────────────────────────

/** The open microphone, heard by both recognisers; null while she rests. */
let mic = null;
/** The last sixth of a second of it, as sound. */
let sound = null;
let ears = [];
let quiet;
let watch;
/** They are in the middle of a sentence. */
let saying = false;
/** When this microphone was opened, and whether any sound has come from it: one that is switched off looks like any other. */
let openedAt = 0;
let sounded = false;
/** Their words while she talked or worked, until she takes them up. `got` comes when they have finished. */
let cut = null;

function deaf() {
  saying = state.sound = false;
  clearTimeout(quiet);
  clearInterval(watch);
  const old = ears;
  ears = [];
  old.forEach((ear) => ear.abort());
}

const loud = () => {
  const wave = new Float32Array(sound.fftSize);
  sound.getFloatTimeDomainData(wave);
  return wave.some((x) => x > 0.03);
};

/** The next thing said, as an Urdu and an English recogniser wrote it down. Never comes if something else takes the ears. */
function hear(onPart = () => {}) {
  deaf();
  const got = { ur: '', en: '' };
  let wordAt = 0;
  let soundAt = 0;
  return new Promise((resolve) => {
    watch = setInterval(() => {
      const now = Date.now();
      if (loud()) {
        soundAt = now;
        sounded = true;
      }
      const sees = { sound: now - soundAt < 400 };
      if (state.mood === 'listening') sees.note = sounded || now - openedAt < 8000 ? 'Listening…' : `I hear no sound yet from “${mic.label}”.`;
      if (Object.keys(sees).some((key) => sees[key] !== state[key])) show(sees);
      // Long enough to breathe between two halves of a sentence. On a slow line the words come late: sound since the
      // last one means more are on the way, or is only the room.
      if (!wordAt || now - wordAt < (soundAt > wordAt + 500 ? 4000 : 1400)) return;
      deaf();
      resolve(got);
    }, 150);
    ears = Object.entries({ ur: 'ur-PK', en: 'en-US' }).map(([key, lang]) => {
      const ear = new webkitSpeechRecognition();
      Object.assign(ear, { lang, continuous: true, interimResults: true });
      let before = '';
      ear.onresult = (e) => {
        if (!ears.includes(ear)) return;
        const words = `${before} ${[...e.results].map((r) => r[0].transcript).join(' ')}`.replace(/\s+/g, ' ').trim();
        if (words === got[key]) return; // Chrome sends the same ones again a second later, as final
        got[key] = words;
        onPart(got);
        wordAt = Date.now();
      };
      ear.onerror = ({ error }) => {
        if (!ears.includes(ear) || error === 'no-speech' || error === 'aborted') return;
        ears = ears.filter((other) => other !== ear);
        if (error !== 'language-not-supported' || !ears.length) rest('I could not hear you. Check the internet and use Google Chrome, or type to me.');
      };
      // Chrome ends a recogniser after a minute or a long silence.
      ear.onend = () => {
        before = got[key];
        if (ears.includes(ear)) setTimeout(() => ears.includes(ear) && ear.start(mic), 200);
      };
      ear.start(mic);
      return ear;
    });
  });
}

/** From now on nobody speaks. She does not listen for ever. */
function nobody() {
  clearTimeout(quiet);
  quiet = setTimeout(rest, state.talk ? TALK_MS : QUIET_MS);
}

const noTongue = () => ((state.ready || state.free) && !state.tongue ? 'Choose a language first.' : undefined);

/** Let go of the microphone. */
function rest(why) {
  // While it is only being opened the talk they pressed for still comes.
  if (mic || why !== undefined) state.talk = false;
  cut = null;
  deaf();
  mic?.stop();
  sound?.context.close();
  mic = sound = null;
  if (!job) show({ mood: 'idle', note: why ?? noTongue() ?? (state.on ? 'Press Talking mode and talk to me.' : 'What should I do?') });
  else if (why) write('step', why);
}

async function listen() {
  const allowed = await navigator.permissions.query({ name: 'microphone' });
  if (allowed.state !== 'granted') {
    allowed.onchange = () => allowed.state === 'granted' && state.on && !mic && listen();
    await browser.open(chrome.runtime.getURL('mic.html'));
    return show({ mood: 'idle', note: 'Allow the microphone on the page I opened.' });
  }
  let track;
  try {
    [track] = (await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: 'all', noiseSuppression: true, autoGainControl: true } })).getAudioTracks();
  } catch {
    return rest('I cannot find a microphone. Connect one, or type to me.');
  }
  // Closed while the microphone was opening, or opened twice: it must not stay on with nobody seeing it.
  if (!state.on || mic) return track.stop();
  mic = track;
  openedAt = Date.now();
  sounded = false;
  sound = new AudioContext().createAnalyser();
  sound.fftSize = 8192;
  sound.context.createMediaStreamSource(new MediaStream([mic])).connect(sound);
  attend();
}

/** Between requests: tell the news, wait for the next thing said, or rest. */
function attend() {
  if (job) return;
  if (cut) return void cutIn().then((theirs) => (theirs ? obey(theirs.got, theirs.line) : attend()));
  if (waiting) return rest('');
  if (news.length && views.size) return void obey({ ur: '', en: '' }, null, news.shift());
  if (!mic) return rest();
  show({ mood: 'listening', note: 'Listening…' });
  let line;
  hear((got) => {
    saying = true;
    clearTimeout(quiet);
    line = write('you', got.en || got.ur, line);
  }).then((got) => obey(got, line));
  nobody();
}

/** She goes on listening while she talks and works. When they cut in she falls silent, and what they say is in `cut`. */
function overhear() {
  if (!mic || !job || cut) return;
  const mine = job;
  const own = speaking?.text ?? '';
  let theirs;
  const wants = (got, whole) => cutsIn(got, own, whole) || (mine.starts && answer(got));
  const takes = (got) => {
    if (!theirs) {
      theirs = cut = { got: null, line: null };
      show({ mood: 'listening', note: 'Listening…' });
      hush();
    }
    theirs.line = write('you', got.en || got.ur, theirs.line);
  };
  hear((got) => (theirs || wants(got)) && takes(got)).then((got) => {
    if (!theirs && (job !== mine || !wants(got, true))) return overhear();
    takes(got);
    if (!stops(got) || mine.reply) return void (theirs.got = got);
    halt();
    attend();
  });
}

/** What they cut in with, as soon as they have finished. Null when there is nothing, or no longer. */
async function cutIn() {
  while (cut && !cut.got) await sleep(100);
  const theirs = cut;
  cut = null;
  return theirs;
}

// ── Her voice ───────────────────────────────────────────────────────────────

const urdu = () => pickVoice(speechSynthesis.getVoices(), 'ur').reads;
speechSynthesis.getVoices(); // the list arrives a moment after the first time it is asked for

const hush = () => speechSynthesis.cancel();

let speaking = null;
/** Say it aloud in voice mode. Resolves when she has finished or was cut off. */
function speak({ lang, say, voice: letters }) {
  const text = (lang === 'ur' && letters) || say;
  hush();
  if (!text || !state.on || cut) return Promise.resolve();
  const { voice } = pickVoice(speechSynthesis.getVoices(), lang);
  const me = (speaking = { text: say });
  // Where Chrome does not take her voice out of the microphone she would answer herself.
  if (mic?.getSettings().echoCancellation) overhear();
  else deaf();
  show({ talking: true });
  return new Promise((done) => {
    const end = () => {
      clearTimeout(late);
      done();
      if (speaking !== me) return; // cut off by something newer
      speaking = null;
      show({ talking: false });
      // A tick later: after her last words the request is over, and there is nothing to stop.
      setTimeout(() => !job?.reply && overhear());
    };
    // A voice that never reports back must not leave her deaf.
    const late = setTimeout(end, 5000 + text.length * 130);
    const parts = pieces(text).map((part) => Object.assign(new SpeechSynthesisUtterance(part), { voice, lang: voice?.lang ?? (lang === 'ur' ? 'hi-IN' : 'en-GB'), onerror: end }));
    parts.at(-1).onend = end;
    parts.forEach((part) => speechSynthesis.speak(part));
  });
}

const spoken = (line, lang) => (lang === 'ur' ? { lang, say: line.roman, voice: line[urdu()] } : { lang, say: line.en });

/** Say some lines of her own, one after the other. */
async function tell(mine, own) {
  for (const line of own) {
    if (mine.stop || cut) return;
    const words = spoken(line, mine.lang);
    show({ mood: 'talking', note: state.on ? 'Talking…' : '' });
    write('vexa', words.say);
    await speak(words);
  }
}

// ── Her hands ───────────────────────────────────────────────────────────────

/** A word, or something to press. */
const READABLE = /^(\[\d+\]|[^[(])/m;

async function look(tabId) {
  // A page that hangs, or that holds everything with a question of its own, never answers.
  const read = () => Promise.race([browser.page(tabId, 'look'), sleep(20_000).then(() => Promise.reject(new Error('No answer')))]);
  try {
    let page = await read();
    // Not a link or a word yet: the site is still drawing itself. YouTube shows its player's buttons long before the rest.
    for (let i = 0; i < 6 && !/^(\[\d+\] link|[^[(])/m.test(page.text); i++) {
      await sleep(700);
      page = await read();
    }
    // Shown an empty page, the live model named goods and prices that were nowhere (27 Dec 2026).
    if (!READABLE.test(page.text)) page.text = `(Nothing on this page can be read, so what is on it is not known: say that. It may still be loading.)\n${page.text}`;
    return page;
  } catch {
    const tab = await browser.tab(tabId).catch(() => {
      throw new ApiError('That tab was closed.');
    });
    return { url: (tab.url ?? '').slice(0, 2000), title: (tab.title ?? '').slice(0, 300), text: '(This page cannot be read: it is one of the browser’s own, or it does not answer. Another site can be opened, and the desk works from here.)' };
  }
}

/**
 * Until the page has come and gone quiet. Chrome calls a shop's page finished up to ten seconds after it can be read:
 * what it still waits for then is pictures and advertisements.
 */
async function settle(tabId) {
  await sleep(250);
  for (let i = 0; i < 40 && (await browser.tab(tabId).catch(() => null))?.pendingUrl; i++) await sleep(200);
  const rest = () => browser.page(tabId, 'rest', 3000);
  // A page that sends its visitor on to the next one takes the first answer with it.
  await Promise.race([rest().catch(rest).catch(() => {}), sleep(8000)]);
}

/** Make one move. `lost` means the moves planned after it no longer fit the page. */
async function move(mine, action, { url: from, text }, told) {
  if (action.do === 'desk') return desk(mine, action, told);
  if (action.do === 'wait') {
    await sleep(1500);
    return { note: 'Waited' };
  }
  if (action.do === 'back') {
    await browser.back(mine.tab).catch(() => {});
    await settle(mine.tab);
    return { note: 'Went back', lost: true };
  }
  if (action.do === 'open') {
    // Chrome's own pages: she can bring them up, but no extension may touch them.
    const [own] = action.url.match(/^chrome:\/\/(settings|downloads|history|bookmarks|extensions)(\/[\w/-]*)?$/) ?? [];
    if (own) {
      mine.tab = (await browser.open(own)).id;
      return { note: `Opened ${own}. Chrome lets nobody but the user press anything there: tell them what to press`, lost: true };
    }
    const url = cleanUrl(action.url, from);
    if (!url) return { note: `"${action.url}" cannot be opened`, lost: true };
    // A new site gets a new tab: what they were writing here stays where it is.
    if (!/^https?:/.test(from) || new URL(url).host === new URL(from).host) await browser.go(mine.tab, url);
    else mine.tab = (await browser.open(url)).id;
    await settle(mine.tab);
    return { note: `Opened ${url}`, lost: true };
  }
  const act = (yes) => {
    // A shop's own "OK or Cancel?" holds its whole page until somebody presses it, and no extension can.
    const held = setTimeout(() => show({ note: 'The page is asking you something. Press OK or Cancel there.' }), 8000);
    return browser
      .page(mine.tab, 'act', action, yes)
      .catch((e) => ({ note: `The page changed or refused (${e.message})`, lost: true }))
      .finally(() => clearTimeout(held));
  };
  let done = await act(false);
  if (done.ask) {
    const forgot = !mine.reminded && leftOut(mine.heard.en || mine.heard.ur, `${mine.steps.join(' ')} ${done.words} ${text}`, done.offered);
    if (forgot) {
      mine.reminded = true;
      return { note: `Did not press "${done.ask}" yet: they gave you ${forgot}, and it is not written here. Enter first what they told you about this person: name, phone, address, how it is paid. In WooCommerce "Edit" at Billing opens those boxes, and the list "_payment_method" for the payment`, lost: true };
    }
    const no = await refused(mine, { title: `Press “${done.ask}”`, kind: done.ask, words: done.words }, told);
    if (no) return no;
    done = await act(true);
  }
  if (done.tab) mine.tab = (await browser.open(done.tab)).id;
  await settle(mine.tab);
  return done;
}

/** Longest she watches: a reel is over by then, and of anything longer this is what holds people. */
const WATCH_S = 90;

/**
 * Play a video where it is and bring back a small copy of it, or a word on why there is none. Only YouTube can be watched
 * by its address alone. `where` is that address, or 'page' for what they have open.
 */
async function film(mine, where) {
  if (where !== 'page') {
    // An address they gave themselves is opened as it is; one that only she names loses its tail, as everywhere.
    const theirs = [mine.heard.ur, mine.heard.en, ...state.lines.filter((l) => l.who === 'you').map((l) => l.text)].some((said) => said.includes(where.replace(/^https?:\/\//, '')));
    const url = theirs ? where : cleanUrl(where, '');
    if (!url) return { why: `"${where}" cannot be opened` };
    mine.tab = (await browser.open(url)).id;
    await settle(mine.tab);
  }
  const begun = await browser.page(mine.tab, 'watch', WATCH_S).catch(() => null);
  if (!begun) return { why: 'No video plays on this page. It may need a sign-in first, or a press on its play button, which the user or you can do' };
  const shots = [];
  let paper;
  for (;;) {
    const now = await browser.page(mine.tab, 'watched', mine.stop).catch(() => null);
    if (mine.stop) return {};
    if (!now) return { why: 'The page went away before the video was over' };
    show({ mood: 'working', note: `Watching… ${Math.round(now.at)} of ${begun.seconds} s` });
    if (now.over) {
      const clip = begun.recorded ? now.clip : btoa(shots.join(''));
      // A copy of a kilobyte is a cover without a film.
      return now.at > 1 && clip.length > 2000 ? { clip } : { why: 'The video did not play, or cannot be copied' };
    }
    if (!begun.recorded) {
      const shot = await browser.shot(mine.tab).catch(() => null);
      if (shot) {
        // All of one size, whatever the page does with the video in between.
        const by = Math.min(1, 640 / Math.max(now.frame.w, now.frame.h)) / 2;
        paper ??= new OffscreenCanvas(2 * Math.round(now.frame.w * by), 2 * Math.round(now.frame.h * by));
        const one = await cutOut(shot, now.frame, paper);
        // One for every second of the video, also when Chrome took longer over it.
        do shots.push(one);
        while (shots.length < now.at);
      }
    }
    await sleep(700);
  }
}

/** Only the video, out of a picture of the whole tab: nothing else on the screen is sent. */
async function cutOut(shot, frame, paper) {
  const all = await createImageBitmap(await (await fetch(shot)).blob());
  const by = all.width / frame.across;
  paper.getContext('2d').drawImage(all, frame.x * by, frame.y * by, frame.w * by, frame.h * by, 0, 0, paper.width, paper.height);
  const bytes = new Uint8Array(await (await paper.convertToBlob({ type: 'image/jpeg', quality: 0.7 })).arrayBuffer());
  return Array.from(bytes, (b) => String.fromCharCode(b)).join('');
}

/**
 * Work on her own desk, through the function the phone app uses for it, so it shows up there too. What takes minutes, such
 * as making a reel, goes on by itself.
 */
async function desk(mine, { call: name, data, name: title, words, ask, watch }, told) {
  mine.desk = true;
  const asked = { chat: mine.chat, turn: mine.turn };
  if (!name) return { note: title, lost: true };
  const failed = (e) => ({ note: `Did not work: ${title}. ${e.message}`, lost: true });
  const { clip, why } = watch ? await film(mine, watch) : {};
  if (watch && !clip) return failed(new Error(why ?? 'Stopped'));
  if (ask) {
    const no = await refused(mine, { title, kind: name, words }, told);
    if (no) return no;
  }
  if (clip) {
    show({ mood: 'working', note: 'Sending the copy to my team…' });
    try {
      Object.assign(data.reference ?? data, { clip: await leaveCopy(Uint8Array.from(atob(clip), (c) => c.charCodeAt(0))) });
    } catch (e) {
      return failed(e);
    }
    if (mine.stop) return failed(new Error('Stopped'));
  }
  const theirs = news;
  const done = call(name, data, 15 * 60_000).then(
    async (result) => {
      if (!result?.authorizeUrl) {
        // Our servers also answer when nothing came of it: every network turned the post down, or nobody could watch the video.
        const { ok, note, message, summary, status = '' } = result ?? {};
        const said = note || message || summary || (status.includes(' ') ? status : '');
        const line = `${ok === false ? 'Did not work' : 'Done'}: ${title}${said ? `. ${said}` : ''}`;
        return { line, note: `${line}. ${JSON.stringify(result)}`, lost: ok === false };
      }
      mine.tab = (await browser.open(result.authorizeUrl)).id;
      return { note: `${title}: their store asks them to approve it on the page that opened. They press Approve themselves.` };
    },
  );
  // After a yes they are waiting to hear that it went out.
  const now = await Promise.race([done, sleep(ask ? 25_000 : 8000)]).catch((e) => {
    if (e.details?.fitsAtMs) throw e; // it waits for credits
    return failed(e);
  });
  if (now) return now;
  done.catch(failed).then(({ note }) => {
    theirs.push({ note, ...asked });
    if (!saying) attend();
  });
  return { note: `Started: ${title}. It goes on by itself, and you will be told when it ends` };
}

/** Ask before a move that cannot be taken back. Null is a yes; otherwise what to remember, with nothing pressed. */
async function refused(mine, { title, kind, words }, told) {
  if (holdsBack(mine.heard, title)) return { note: `Did not do "${title}": they said it should not go out. What is written stays there for them`, lost: true };
  if (mine.all.has(kind)) return null;
  const said = await askFirst(mine, { title: `${title}?`, words }, told);
  if (typeof said === 'string') {
    if (said === 'all' && !oneByOne(title)) mine.all.add(kind);
    return null;
  }
  // What they said instead is the next thing in the conversation.
  keep(mine);
  Object.assign(mine, { heard: said, turn: crypto.randomUUID() });
  return { note: `They did not say yes to "${title}", so it was not done. What they said instead is in heard`, lost: true };
}

/**
 * 'yes', 'all', or what they said instead. By voice, by typing or by button, whichever comes first. `starts`: she only wants
 * to begin, and a yes counts while she is still talking. Any other yes has to come after her question.
 */
function askFirst(mine, { starts, ...ask }, told) {
  mine.starts = starts;
  show({ ask, mood: 'asking', note: state.on ? 'Say yes or no.' : 'Yes or no?' });
  return new Promise((resolve) => {
    const settleOn = (said) => {
      mine.reply = mine.starts = null;
      deaf();
      hush();
      show({ ask: null, mood: 'working', note: 'Working…' });
      overhear();
      resolve(said);
    };
    mine.reply = (got, line) => {
      const said = answer(got);
      write('you', got.en || got.ur, line);
      settleOn(said ?? got);
    };
    const early = async () => {
      const theirs = cut && (await cutIn());
      if (theirs && (starts || !answer(theirs.got))) mine.reply?.(theirs.got, theirs.line);
    };
    void (async () => {
      await told;
      await early();
      if (!mine.reply) return;
      if (!mine.asked) await speak(spoken(starts ? LINES.start : LINES.ask, mine.lang));
      await early();
      if (!mic || !mine.reply) return;
      hear(() => clearTimeout(quiet)).then((got) => mine.reply?.(got));
      nobody(); // the buttons go on waiting
    })();
  });
}

// ── One request ─────────────────────────────────────────────────────────────

/** The conversation she is in. The phone app keeps the same ones. */
let chat = crypto.randomUUID();
let spokeAt = 0;
/** When they chose this chat themselves. She does not leave it by herself then. */
let picked = 0;
let resumed = Promise.resolve();
const HOUR = 3_600_000;

/** What was asked, done and answered in a chat, oldest first. Our servers give the newest first. */
const linesOf = (rows) =>
  rows.reverse().flatMap(({ question, did = [], answer: said }) =>
    [['you', question], ...did.map((what) => ['step', what]), ['vexa', said]].map(([who, text]) => ({ id: ++lines, who, text, old: true })),
  );

/** Go into one of their chats: she remembers it, and what they say next belongs to it. */
async function enter(id, updatedAtMs) {
  const { rows, next } = await call('vexaChatHistory', { sessionId: id });
  if (job) return;
  chat = id;
  spokeAt = updatedAtMs;
  show({ chat, chats: null, earlier: next, lines: linesOf(rows) });
}

/** An empty page. The chat before it is in the list. */
function anew() {
  chat = crypto.randomUUID();
  spokeAt = 0;
  show({ chat, chats: null, earlier: null, lines: [] });
}

/** Carry on the newest conversation, wherever it was held: ten minutes ago on the phone is still the same one. After an hour's rest a new one begins. */
async function resume() {
  const [last] = (await call('vexaChatHistory', {})).rows;
  if (job || waiting || picked > Date.now() - HOUR) return;
  if (last?.updatedAtMs > Date.now() - HOUR) {
    if (last.id !== chat || last.updatedAtMs >= spokeAt + 5000) await enter(last.id, last.updatedAtMs);
  } else if (spokeAt && spokeAt < Date.now() - HOUR) anew();
}

/** Our servers write down what she did whenever they are asked for the next move. This is for what came after the last time: they stopped her, or want something else. */
function keep(mine) {
  if (!mine.goal || !(mine.steps.length > mine.sent || (mine.stop && mine.steps.length))) return;
  mine.sent = mine.steps.length;
  const steps = [...mine.steps.slice(-29), ...(mine.stop ? ['Stopped'] : [])].map(short);
  const { chat: id, turn, heard } = mine;
  const page = { url: '', title: '', text: '' };
  void call('vexaAgentStep', { chat: id, turn, heard: { ur: short(heard.ur), en: short(heard.en) }, reads: urdu(), steps, desk: false, page, over: true }).catch(() => {});
}
/** As much of a line as our servers take. */
const short = (s) => s.slice(0, 700);

/** They cut in: she lets them finish, and that comes first now. What she was doing stays in her steps. */
async function heed(mine) {
  const theirs = cut && (await cutIn());
  if (!theirs || mine.stop) return false;
  keep(mine);
  mine.steps.push(`They cut in while you were at "${mine.goal}". What they said is in heard: answer it or change course, and go on with what is left`);
  mine.before = { heard: mine.heard, turn: mine.turn };
  Object.assign(mine, { heard: theirs.got, turn: crypto.randomUUID(), desk: true });
  mine.all.clear();
  overhear();
  return true;
}

async function work(mine, line) {
  show({ mood: 'thinking', note: 'Thinking…' });
  await Promise.race([resumed, sleep(3000)]);
  mine.chat ??= chat;
  // After paying for credits the page in front is not the one she was working on.
  const tab = (mine.tab && (await browser.tab(mine.tab).catch(() => null))) || (await browser.active());
  if (!tab) throw new ApiError('Open a page in the browser and ask me again.');
  mine.tab = tab.id;
  const tried = new Map();
  let slips = 0;
  let warned = false;
  let at;
  /** Everything read for this job, and said before it. */
  let read = state.lines.filter((l) => l.who !== 'step').map((l) => l.text).join('\n');
  for (let i = 0; i < MAX_LOOKS; i++) {
    await heed(mine);
    if (mine.stop) return;
    if (i) show({ mood: 'thinking', note: 'Thinking…' });
    const page = await look(mine.tab);
    // What her last move led to. Scrolling a feed of videos goes on to the next one, too, and she must not take its comments for the first one's.
    if (at && at !== page.url) mine.steps.push(`Now on the page "${page.title.slice(0, 150)}", ${page.url.split(/[?#]/)[0].slice(0, 150)}`);
    at = page.url;
    read += page.text;
    // Her desk is read at the start and after work on it; in between only the page changes.
    const heard = { ur: short(mine.heard.ur), en: short(mine.heard.en) };
    const asked = { chat: mine.chat, turn: mine.turn, heard, lang: mine.lang, reads: urdu(), steps: mine.steps.slice(-30).map(short), desk: !i || mine.desk, page };
    const sent = mine.steps.length;
    mine.desk = false;
    const reply = await call('vexaAgentStep', asked).catch(async (e) => {
      // The free model has its busy moments, and one of them should not end a job halfway.
      if (e.status !== 503) throw e;
      await sleep(3000);
      return call('vexaAgentStep', asked);
    });
    mine.sent = sent;
    if (mine.stop) return;
    if (reply.session) state.session = reply.session;
    if (reply.session?.creditsLeft >= 0) write('step', `Your five hours are used up, so one of your credits keeps me going. Left: ${reply.session.creditsLeft}`);
    if (reply.heard && line && !i) write('you', reply.heard, line);
    // Thought up before she heard the rest of it.
    if (await heed(mine)) continue;
    // The team "has watched the video", and is still at it; the order "has been added", and stands in its form unsaved: that
    // is said to her once. If she still does not press the button, they hear from the app how it stands.
    const started = mine.steps.some((s) => /^Started: /.test(s));
    const gaveUp = started && givesUp(reply.say);
    if (!reply.actions.length && (gaveUp || takesForSaved(reply.say) || onlyTalk(reply.say, mine.steps))) {
      const going = gaveUp || (started && !/\b(will|when|minutes?|jab|abhi|rah[aei])\b/i.test(reply.say));
      const form = !going && mine.steps.some((s) => /^(Wrote|Chose|Pressed)/.test(s)) ? await browser.page(mine.tab, 'unsaved').catch(() => null) : null;
      if (form && warned) return tell(mine, [LINES.unsaved]);
      if (!warned && (going || form)) {
        warned = true;
        mine.steps.push(
          `You said "${reply.say.slice(0, 200)}", but ` +
            (going
              ? 'what you started is still going on, and nothing has come of it yet. Say that, and that you will tell them when it ends'
              : `nothing is saved: this page still holds ${form.left.slice(0, 200)}. ${form.by ? `The button "${form.by}" saves it and is on the screen now: press it with "final":true` : 'Press the button that saves it'}. If they wanted to do that themselves, tell them that it is not saved yet`),
        );
        continue;
      }
    }
    // "Writing it now", or "written", with no move and no step that shows it: a small model's slip that would end the job
    // with nothing done. It is told so, twice at most.
    if (!reply.actions.length && slips < 2 && onlyTalk(reply.say, mine.steps)) {
      slips++;
      mine.steps.push(`You said "${reply.say.slice(0, 300)}" but made no move, and no step shows it was done. Make the next move now, or say honestly what is in the way`);
      mine.desk = true;
      continue;
    }
    // Not said to her: somebody else in the room, or a television. She must not go on listening to that.
    if (!reply.say && !reply.voice && !reply.actions.length) {
      if (!mine.before) return rest();
      mine.steps.push('What you heard then was not said to you. Go on with the job');
      Object.assign(mine, mine.before, { before: null });
      continue;
    }
    if (reply.say) write('vexa', reply.say);
    mine.asked = /[?؟]\s*$/.test(reply.say);
    // She talks while she works, and only waits for herself at the end.
    const told = speak(reply);
    if (!reply.actions.length) {
      show({ mood: 'talking', note: state.on ? 'Talking…' : '' });
      return told;
    }
    // They hear first how she understood it, and it begins with their yes. What they say instead is the next thing in the talk.
    if (!mine.go && asksToStart(mine.heard, reply.actions)) {
      const said = await askFirst(mine, { title: spoken(LINES.start, mine.lang).say, words: '', starts: true }, told);
      if (mine.stop) return;
      if (typeof said !== 'string') {
        mine.steps.push(`You told them "${reply.say.slice(0, 300)}" and asked if you may start. They did not say yes, and nothing is done yet. What they said instead is in heard`);
        Object.assign(mine, { heard: said, turn: crypto.randomUUID(), desk: true });
        continue;
      }
    }
    mine.go = true;
    // The same moves on the same page a third time, in a row or by way of another page: she is going round in circles.
    const now = JSON.stringify([page.url, page.text, reply.actions]);
    tried.set(now, (tried.get(now) ?? 0) + 1);
    if (tried.get(now) > 2) break;
    for (const action of reply.actions) {
      if (await heed(mine)) break;
      if (mine.stop) return;
      show({ mood: 'working', note: 'Working…' });
      const mail = action.do === 'type' && madeUp(action.text, read, `${mine.heard.ur} ${mine.heard.en} ${state.lines.filter((l) => l.who === 'you').map((l) => l.text).join(' ')}`);
      const done = mail ? { note: `Did not write ${mail}: nobody gave you that address. Leave it empty, or ask them for it`, lost: true } : await move(mine, action, page, told);
      mine.steps.push(done.note);
      if (mine.stop) return;
      write('step', done.line ?? done.note);
      if (done.lost) break;
    }
  }
  return tell(mine, [LINES.stuck]);
}

/**
 * Before they have a plan she only talks, with the ready answers in lines.js: no model, no page is read, and what they say
 * goes to none of our servers. What they want done she remembers until they have paid.
 */
function talk(mine) {
  const { lines: own, sells, keep, ...now } = freeTalk(mine.heard, { told, ...state.offer });
  told = now.told;
  if (keep) first = { ur: `${first?.ur ?? ''} ${mine.heard.ur}`.trim(), en: `${first?.en ?? ''} ${mine.heard.en}`.trim() };
  // Who reads her at the side opens the plans when they have read it.
  return tell(mine, own).then(() => sells && state.on && !mine.stop && !cut && show({ free: false }));
}

/** What she was asked no longer fits into their five hours: it waits beside a card that sells credits. */
function pause(mine, fitsAtMs) {
  waiting = mine;
  show({ limit: { fitsAtMs, packs: [], usd: 0 } });
  void credits().then((sold) => waiting === mine && show({ limit: { ...state.limit, ...sold } }));
  // Then it fits again by itself, and nobody should pay for it any more.
  fits = setTimeout(PRESSED.later, Math.min(fitsAtMs - Date.now(), 2 ** 31 - 1));
  return tell(mine, [LINES.limit]);
}

/** `done` is news of something she left running. It has its place in the chat where they asked for it. */
const request = (heard, done) => ({
  heard,
  steps: done ? [done.note] : [],
  sent: 0,
  chat: done?.chat,
  turn: done?.turn ?? crypto.randomUUID(),
  lang: state.tongue ?? undefined,
  goal: (heard.en || heard.ur).slice(0, 300),
  // News of her own work needs no go, and a yes to what she had asked is one.
  go: Boolean(done || answer(heard)),
  all: new Set(),
  tab: 0,
  desk: false,
  asked: false,
  stop: false,
  reply: null,
});
const NOTHING = { ur: '', en: '' };

/** First of all, in both her languages: which one do they want? The card with the two buttons says the same. */
async function whichTongue(mine) {
  show({ note: noTongue() });
  for (const lang of ['en', 'ur']) if (!mine.stop) await speak(spoken(LINES.tongue, lang));
}

/** Do what was said, or, before they have a plan, answer it. */
function obey(heard, line, done) {
  const lang = !done && tongueIn(heard, state.tongue);
  if (lang) return PRESSED.language({ lang });
  if (!done && !state.tongue) return run(request(NOTHING), whichTongue);
  if (!state.ready) return run(request(heard), talk);
  // "Yes", start with what they told her before they paid.
  const theirs = !done && first && answer(heard) ? first : heard;
  if (!done) first = null;
  return run(request(theirs, done), (mine) => work(mine, line));
}

/** From its start to its end, whatever ends it. Then she is ready for the next thing. */
async function run(mine, how) {
  job = mine;
  mine.stop = false;
  overhear();
  letGo();
  state.ask = state.chats = null;
  const halted = new Promise((r) => (mine.halted = r));
  let going;
  try {
    going = how(mine);
    await Promise.race([going, halted]);
  } catch (e) {
    if (mine.stop) return;
    if (e.details?.fitsAtMs) return void (await Promise.race([pause(mine, e.details.fitsAtMs), halted]));
    runs = 0; // perhaps their plan is what ended: begin() looks
    if (e instanceof SignedOut) await leave();
    else if (!(e instanceof ApiError)) console.error(e);
    const say = e instanceof ApiError ? e.message : 'Something went wrong on this page. Try again.';
    write('vexa', say);
    await Promise.race([speak({ lang: 'en', say }), halted]);
  } finally {
    if (job === mine) job = null;
    spokeAt = Date.now();
    // A move she was in the middle of ends first. A question nobody answers any more never does.
    void Promise.race([going, sleep(3000)]).catch(() => {}).then(() => keep(mine));
    await begin();
  }
}

function drop() {
  cut = null;
  if (!job) return;
  job.stop = true;
  hush();
  show({ ask: null });
  job.halted();
}
function halt() {
  if (job) write('step', 'Stopped');
  drop();
}

/** Nobody is signed in any more. Whoever comes next starts with an empty page, and hears nothing of this one. */
async function leave() {
  runs = 0;
  await browser.forget();
  anew();
  picked = 0;
  news = [];
  met = told = false;
  first = null;
  letGo();
  show({ free: false, ask: null, session: null });
}

// ── What the user presses ───────────────────────────────────────────────────

/** Until when their plan runs, as far as she knows. 0: she has to look. */
let runs = 0;
let begun;

/** Ready for the next request. Before that comes their yes to the card, then the sign-in, a talk that is free, and a plan that is paid for. */
async function begin() {
  const mine = (begun = {});
  const agreed = (await browser.agreed()) === WORDING;
  let signed = agreed && (await signedIn());
  let free = signed && state.free;
  let sells = free ? state.offer : null;
  if (signed && !sells && runs < Date.now()) {
    show({ agreed, signed, note: 'One moment…' });
    try {
      const theirs = await plan();
      runs = runsUntil(theirs, Date.now());
      if (!runs) sells = await offer(theirs);
      // Somebody new first hears what she can do. Who had a plan knows, and who has paid is not kept from it.
      free = Boolean(sells) && !theirs && !met && !sells.arrived && !sells.checking;
    } catch (e) {
      // Any other fault: nobody could tell, and who has paid must not be kept out. The server looks at every request anyway.
      if (e instanceof SignedOut) signed = await leave().then(() => false);
    }
    if (mine !== begun) return; // signed out in the meantime, or opened again
  }
  const ready = signed && !sells;
  const tongue = state.tongue ?? (await browser.tongue()) ?? null;
  if (mine !== begun) return;
  show({ agreed, signed, ready, offer: sells, free, tongue });
  if (!met && (free || (ready && !tongue))) {
    met = true;
    void run(request(NOTHING), tongue ? talk : whichTongue);
  } else if (ready || free) attend();
  else if (!agreed) rest('Please read this first.');
  else if (!signed) rest('Sign in to talk to me. Signing in is free.');
  else rest(sells.arrived ? 'Your payment has arrived.' : 'Choose a plan and I can start.');
}

/** Open the page where they pay, or the one of ours that opens what was paid for, and begin once the plan runs. */
async function untilPaid(page) {
  show({ note: 'Finish on the page I opened, and I start.' });
  if (!(await follow(page, async () => runsUntil(await plan(), Date.now()) > 0))) return;
  await voice(state.on);
  // Who has not chosen a language yet is asked that now, and she tells the rest after it.
  if (!state.ready || !state.tongue) return;
  await run(request(NOTHING), (mine) => tell(mine, [LINES.paid, first ? LINES.begin : LINES.first]));
  if (first) show({ ask: { title: 'Start with what you told me?', words: first.en || first.ur } });
}

/** Stripe's page for what they chose. One press at a time. */
async function cardPage(choice) {
  show({ opening: true, note: 'Opening the card page…' });
  try {
    return await checkout(choice);
  } finally {
    show({ opening: false });
  }
}

/** Voice mode: on the page, listening and talking. Without it she is at the side, and quiet. */
async function voice(on) {
  show({ on });
  if (!on) {
    state.talk = false;
    hush();
    rest();
  }
  // On the page she needs no window at the side.
  if ((await browser.voice(on)) && on) views.forEach((view) => view.name === 'side' && view.postMessage({ close: true }));
  await open();
  if (on && (state.ready || state.free) && !mic) await listen();
}

/** She has just come into view. */
async function open() {
  await begin();
  if (!state.ready) return;
  warm();
  // Who is only now choosing a language starts afresh.
  if (state.tongue) resumed = resume().catch(() => {});
}

const PRESSED = {
  mic() {
    if (job) return halt();
    if (mic && state.talk) return rest();
    show({ talk: true });
    // She may be listening already: from here on she stays with them.
    if (mic) return void (saying || nobody());
    PRESSED.later(); // they would rather say something else
    return voice(true);
  },
  close() {
    halt();
    return voice(false);
  },
  /** The language they want her to speak. The first time she then says who she is, and all she does. */
  async language({ lang }) {
    if (lang !== 'en' && lang !== 'ur') return;
    const before = state.tongue;
    await browser.chose(lang);
    show({ tongue: lang });
    // A job goes on in the new one, and what waits for credits goes on waiting.
    if (job) job.lang = lang;
    if (before && (job || waiting)) return;
    drop();
    deaf();
    await run(request(NOTHING), (mine) => tell(mine, before ? [LINES.now] : [...INTRO, LINES.first]));
  },
  say({ text }) {
    const got = { ur: '', en: text };
    if (job?.reply) return job.reply(got);
    halt();
    deaf();
    write('you', text);
    return obey(got, null);
  },
  yes() {
    const got = { ur: '', en: state.tongue === 'ur' ? 'Haan.' : 'Yes.' };
    return job?.reply ? job.reply(got) : first && obey(got, null);
  },
  no() {
    if (job?.reply) return job.reply({ ur: '', en: state.tongue === 'ur' ? 'Nahi.' : 'No.' });
    first = null;
    show({ ask: null });
    attend();
  },
  async agree() {
    await browser.agree(WORDING);
    await voice(state.on);
  },
  async signIn() {
    show({ note: 'Finish signing in on the page I opened.' });
    await signIn();
    await voice(state.on);
  },
  /** From the free talk to the plans, and back. */
  plans() {
    show({ free: false });
    return job ? halt() : begin();
  },
  talk() {
    show({ free: true });
    return voice(state.on);
  },
  async pay({ plan: id, billing, trial }) {
    if (state.opening) return;
    show({ opening: true });
    // What they paid may have arrived since the card was drawn. Nobody pays twice.
    await begin().finally(() => show({ opening: false }));
    if (!state.offer || state.offer.arrived) return;
    await untilPaid(await cardPage({ plan: id, billing, trial }));
  },
  /** Credits for the request that waits, and on with it. */
  async credits({ credits: pack }) {
    if (state.opening) return;
    show({ opening: true });
    const theirs = await plan().finally(() => show({ opening: false }));
    const page = await cardPage({ plan: theirs.plan, credits: pack });
    show({ note: 'Finish on the page I opened, and I go on.' });
    const tab = await follow(page, async () => (await plan()).creditDays > (theirs.creditDays ?? 0));
    if (!tab) return;
    await browser.close(tab.id).catch(() => {}); // back to the page they were on
    if (waiting) await run(waiting, work);
    else await begin();
  },
  later() {
    letGo();
    show();
    attend();
  },
  finish: () => untilPaid(state.offer.site),
  /** Their chats, newest first, or back to the one they are in. */
  async chats({ more }) {
    if (state.chats && !more) return show({ chats: null });
    const { rows, next } = await call('vexaChatHistory', more ? { after: state.chats.next } : {});
    show({ chat, chats: { rows: [...(more ? (state.chats?.rows ?? []) : []), ...rows], next } });
  },
  /** One of them, to read and to go on in. */
  async chat({ id }) {
    if (job) return;
    await enter(id, Date.now());
    if (chat !== id) return;
    picked = Date.now();
    PRESSED.later(); // what waited for credits belongs to the chat before
  },
  fresh() {
    if (job) return;
    anew();
    picked = Date.now();
    PRESSED.later();
  },
  async earlier() {
    const { rows, next } = await call('vexaChatHistory', { sessionId: chat, after: state.earlier });
    show({ earlier: next, lines: [...linesOf(rows), ...state.lines] });
  },
  async signOut() {
    halt();
    await leave();
    await browser.chose(null);
    show({ tongue: null });
    await begin();
  },
};

chrome.runtime.onConnect.addListener((view) => {
  // Only her own window, not whatever may be speaking from inside a web page.
  if (view.sender.origin !== location.origin) return;
  views.add(view);
  view.postMessage(state);
  view.onDisconnect.addListener(() => views.delete(view));
  view.onMessage.addListener(async (m) => {
    // Until they agree nothing else works, so nothing can be heard, read or sent.
    if (!state.agreed && m.do !== 'agree' && m.do !== 'close') return;
    try {
      await PRESSED[m.do]?.(m);
    } catch (e) {
      show({ note: e instanceof ApiError ? e.message : 'That did not work. Try again.' });
    }
  });
  // Opening the window at the side is choosing to type.
  if (view.name === 'side') void voice(false);
});

// The button beside the address bar. A double-click is one press, or it would open and close her.
let pressedAt = 0;
chrome.runtime.onMessage.addListener((m, sender) => {
  if (m.to !== 'vexa' || sender.tab || Date.now() - pressedAt < 600) return;
  pressedAt = Date.now();
  void (state.on ? PRESSED.close() : voice(true));
});

void browser.voice(false);
