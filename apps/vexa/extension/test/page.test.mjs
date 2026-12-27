// Vexa's eyes and hands on a page, in a real Chrome with no window: what she reads, and what she never does by herself.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

const PAGE = `<!doctype html><title>Gul Shoes</title><p>Winter shoes, Rs 2,499</p>
<div>Sana: Size 38? <button onclick="box.value='@sana ';box.focus()">Reply</button></div><div>Ali: Nice <button onclick="box.value='@ali ';box.focus()">Reply</button></div>
<textarea id="box" placeholder="Add a comment"></textarea><button onclick="log.textContent='POSTED '+box.value">Post</button>
<label>Password <input type="password" value="hunter2"></label><button onclick="sale.hidden=false">Sell</button><p id="log"></p>
<label>Order status <select id="state"><option>Processing</option><option>Completed</option></select></label><button onclick="log.textContent='SAVED '+state.value">Update</button>
<label><input type="checkbox"> Manage stock</label><button role="switch" aria-checked="false" aria-label="Eid sale ad" onclick="log.textContent='SPENDING'"></button><div id="part"></div>
<table><tr><td>#1041 Ali Raza</td><td>Rs 990</td><td><button onclick="log.textContent='COMPLETED 1041'">Complete</button></td></tr></table>
<button onclick="more.hidden=false">Ask</button><textarea id="more" placeholder="Your question" hidden></textarea>
<div id="sale" role="dialog" aria-label="Item for sale" style="position:fixed;inset:0;background:#fff" hidden><label>Title <input id="title"></label>
<div id="kind" role="combobox" tabindex="0" onclick="list.hidden=!list.hidden">Category <b></b></div></div>
<div id="list" role="dialog" style="position:fixed;top:120px" hidden><button>Bags</button><button>Shoes</button><button>Delete listing</button></div>
<style>[hidden]{display:none}</style><script>part.attachShadow({ mode: 'open' }).innerHTML = '<textarea placeholder="Note to customer"></textarea><button>Save note</button>'; list.onclick = (e) => { kind.querySelector('b').textContent = e.target.textContent; list.hidden = true; }</script>`;

/** WhatsApp's own marks, as its page has them: rows drawn in any order, chats without buttons, and "Send" only once something is written. */
const row = (at, name, more) => `<div role="listitem" style="position:absolute;height:60px;transform:translateY(${at * 60}px)"><div style="cursor:pointer" onclick="document.querySelector('#main header span[dir]').textContent='${name}'"><span title="${name}">${name}</span> ${more}</div></div>`;
const WHATSAPP = `<!doctype html><meta charset="utf-8"><title>(2) WhatsApp</title><input role="textbox" type="text" aria-label="Search or start a new chat" oninput="this.ariaLabel = this.value ? '' : 'Search or start a new chat'"><div id="pane-side" style="position:relative;height:200px">
${row(1, 'Ali Raza', 'ok thanks')}${row(2, 'Family', 'photo')}${row(0, 'Sana Khan', 'Size 38? <span aria-label="2 unread messages">2</span>')}</div>
<div id="main"><header><div role="button"><div>S</div><span dir="auto">Sana Khan</span></div></header><div class="copyable-text" data-pre-plain-text="[10:42, 26/12/2026] Sana Khan: "><span>Size 38 hai? 2 chahiye</span></div>
<footer><div contenteditable="true" role="textbox" aria-label="Type a message to Find My Shop" style="min-height:20px" oninput="send.hidden=!this.textContent"></div><button id="send" aria-label="Send" hidden onclick="log.textContent='SENT'">➤</button></footer></div><p id="log"></p>`;

/** Three seconds, made with ffmpeg: testsrc=size=32x32:rate=3 */
const FILM = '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';

const file = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const exe = process.env.CHROME ?? (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'google-chrome');
const dir = mkdtempSync(join(tmpdir(), 'vexa-page-'));
let chrome;
let session;
const answers = new Map();
let n = 0;

const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    answers.set(++n, ({ result, error }) => (error ? reject(new Error(error.message)) : resolve(result)));
    chrome.stdio[3].write(`${JSON.stringify({ id: n, method, params, sessionId: session })}\0`);
  });
async function js(expression) {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  assert.equal(exceptionDetails, undefined);
  return result.value;
}
const look = async () => (await js('vexaPage.look()')).text;
const act = (move, yes = false) => js(`vexaPage.act(${JSON.stringify(move)}, ${yes})`);
/** The number she gave to something she can use. */
const id = (text, line) => Number(text.split('\n').filter((l) => l.includes(line)).at(-1)?.match(/^\[(\d+)\]/)?.[1]);

before(async () => {
  // The runner's kernel refuses Chrome's own sandbox; the only page opened here is the one above.
  const flags = ['--headless=new', '--remote-debugging-pipe', '--no-first-run', `--user-data-dir=${dir}`, ...(process.env.CI ? ['--no-sandbox'] : [])];
  chrome = spawn(exe, [...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  let rest = '';
  chrome.stdio[4].setEncoding('utf8').on('data', (chunk) => {
    const parts = (rest + chunk).split('\0');
    rest = parts.pop();
    for (const answer of parts.map((p) => JSON.parse(p))) {
      answers.get(answer.id)?.(answer);
      // WhatsApp's address with the page below behind it: nothing is asked of the real one.
      if (answer.method === 'Fetch.requestPaused') void send('Fetch.fulfillRequest', { requestId: answer.params.requestId, responseCode: 200, body: Buffer.from(WHATSAPP).toString('base64') });
    }
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
});
beforeEach(async () => {
  await js(`document.open(); document.write(${JSON.stringify(PAGE)}); document.close(); delete globalThis.vexaPage;`);
  await js(`${file('core.js')};${file('page.js')};0`);
});
after(async () => {
  const gone = new Promise((r) => chrome.once('exit', r));
  session = undefined;
  await send('Browser.close');
  await gone;
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // Chrome's helpers can still be writing there. A folder left in the temp directory fails nobody's test.
  }
});

test('reads what is on the screen, and nothing of a password', async () => {
  const text = await look();
  assert.match(text, /Winter shoes, Rs 2,499/);
  assert.match(text, /\[1\] button "Reply"/);
  assert.match(text, /text box "Add a comment" = ""/);
  assert.match(text, /private field "Password"$/m);
  assert.doesNotMatch(text, /hunter2/);
  assert.equal((await act({ do: 'type', id: id(text, 'Password'), text: 'x' })).lost, true);
});

test('answers the right comment, and posts only on a yes', async () => {
  let text = await look();
  await act({ do: 'click', id: id(text, 'Reply') });
  text = await look();
  await act({ do: 'type', id: id(text, 'Add a comment'), text: 'Shukriya!' });
  assert.equal(await js('box.value'), '@ali Shukriya!');
  text = await look();
  const post = { do: 'click', id: id(text, 'button "Post"') };
  assert.deepEqual(await act(post), { ask: 'Post', words: '@ali Shukriya!' });
  assert.equal((await act({ do: 'key', key: 'Enter' })).ask, 'Enter');
  assert.equal(await js('log.textContent'), '');
  await act(post, true);
  assert.equal(await js('log.textContent'), 'POSTED @ali Shukriya!');
});

test('words meant for the box a button opens go there, and nowhere else', async () => {
  const text = await look();
  const [first, last] = [1, id(text, 'Reply')];
  assert.equal((await act({ do: 'type', id: last, text: 'Shukriya!' })).lost, true); // nothing was pressed yet
  await act({ do: 'click', id: last });
  assert.match((await act({ do: 'type', id: last, text: 'Shukriya!' })).note, /in text box "Add a comment"/);
  assert.equal(await js('box.value'), '@ali Shukriya!');
  // The cursor was there before the button was pressed: that box may belong to something else.
  await act({ do: 'click', id: first });
  assert.equal((await act({ do: 'type', id: first, text: 'Ji!' })).lost, true);
  // This one opens a box and leaves the cursor where it was.
  const ask = id(text, 'button "Ask"');
  await act({ do: 'click', id: ask });
  assert.match((await act({ do: 'type', id: ask, text: 'Size 38?' })).note, /in text box "Your question"/);
  assert.equal(await js('more.value'), 'Size 38?');
});

test('picks from a drop-down drawn outside its form, and still asks before a final choice', async () => {
  await act({ do: 'click', id: id(await look(), 'Sell') });
  const text = await look();
  assert.doesNotMatch(text, /Winter shoes/); // the form is in front
  await act({ do: 'type', id: id(text, 'Title'), text: 'Brown shoes' });
  await act({ do: 'choose', id: id(text, 'combobox'), text: 'shoes' });
  assert.equal(await js('kind.innerText'), 'Category Shoes');
  assert.equal((await act({ do: 'choose', id: id(await look(), 'combobox'), text: 'Delete listing' })).ask, 'Delete listing');
  assert.equal(await js('kind.innerText'), 'Category Shoes');
});

test('a number that is one off is put right by the name beside it', async () => {
  await act({ do: 'click', id: id(await look(), 'Sell') });
  const text = await look();
  const title = id(text, 'Title');
  assert.match((await act({ do: 'type', id: title + 1, name: 'Title', text: 'Blue shoes' })).note, /in text box "Title"/);
  // A name that is not there, or there twice, changes nothing.
  assert.match((await act({ do: 'type', id: title, name: 'Headline', text: 'Red shoes' })).note, /in text box "Title"/);
});

test('nothing behind an open box is touched, and what nobody saved is named with its button', async () => {
  const before = await look();
  await act({ do: 'click', id: id(before, 'Sell') });
  // Planned together with the click that opened the form.
  assert.match((await act({ do: 'click', id: id(before, 'Reply') })).note, /a box is open in front of it/);
  assert.equal(await js('vexaPage.unsaved()'), null);
  await js(`sale.insertAdjacentHTML('beforeend', '<select name="_payment_method" style="position:absolute;top:3000px"><option>All methods available</option><option>Cash on delivery</option></select><button id="far" style="position:absolute;top:4000px">Create</button>'); sale.style.overflow = 'auto'; 0`);
  await act({ do: 'type', id: id(await look(), 'Title'), text: 'Green shoes' });
  const { left, by } = await js('vexaPage.unsaved()');
  assert.match(left, /Green shoes/);
  assert.equal(by, 'Create');
  assert.match(await look(), /button "Create"/);
  // "New" in the shop's menu, pressed to save it, would have lost it all.
  await js(`sale.insertAdjacentHTML('beforeend', '<a href="#new" role="menuitem" style="position:fixed;top:0;right:0">New</a>'); 0`);
  const menu = id(await look(), 'menuitem "New"');
  const { ask, words, offered } = await act({ do: 'click', id: menu, final: true });
  assert.deepEqual(offered, ['Cash on delivery']); // what nobody has chosen in this form
  assert.equal(ask, 'Create');
  assert.match(words, /Green shoes/); // far above the button
  assert.match((await act({ do: 'click', id: menu })).note, /Pressed menuitem "New"/);
});

test('a list that is fetched gets the words in its own search field first', async () => {
  await js(`document.body.insertAdjacentHTML('beforeend', '<div id="goods" role="combobox" tabindex="0" onclick="found.hidden=false;q.focus()">Search for a product</div><div id="found" role="dialog" style="position:fixed;top:0;background:#fff" hidden><input id="q" aria-autocomplete="list"><ul id="hits"></ul></div>');
    q.oninput = () => setTimeout(() => (hits.innerHTML = /boots/i.test(q.value) ? '<li role="option">Winter boots (#88)</li>' : ''), 300);
    hits.onclick = (e) => { goods.textContent = e.target.textContent; found.hidden = true; }; 0`);
  const text = await look();
  assert.match((await act({ do: 'choose', id: id(text, 'Search for a product'), text: 'Winter boots' })).note, /Winter boots \(#88\)/);
  assert.equal(await js('goods.textContent'), 'Winter boots (#88)');
  // The live model does it by hand: it presses the list, then types and presses Enter. That is no question to anybody.
  for (const press of [true, false]) {
    await js(`goods.textContent = 'Search for a product'; hits.innerHTML = q.value = ''; 0`);
    const goods = id(await look(), 'Search for a product');
    if (press) await act({ do: 'click', id: goods });
    assert.match((await act({ do: 'type', id: goods, text: 'winter boots', enter: true })).note, /Winter boots \(#88\)/);
    assert.equal(await js('goods.textContent'), 'Winter boots (#88)');
  }
});

test('a video is watched from its start without a sound, copied, and given back as it was', async () => {
  await js(`(async () => {
    const film = Object.assign(document.createElement('video'), { id: 'film', loop: true, src: 'data:video/webm;base64,${FILM}' });
    film.style.cssText = 'position:fixed;top:0;left:0;width:200px;height:200px';
    document.body.append(film);
    await new Promise((r) => (film.onloadeddata = r));
  })()`);
  const begun = await js('vexaPage.watch(90)');
  assert.equal(begun.recorded, true);
  assert.deepEqual(await js('[film.muted, film.loop]'), [true, false]);
  let now;
  for (let i = 0; i < 40 && !now?.over; i++) {
    now = await js('new Promise((r) => setTimeout(r, 250)).then(() => vexaPage.watched(false))');
  }
  assert.ok(now.over && now.at > 1, JSON.stringify(now).slice(0, 200));
  assert.equal(Buffer.from(now.clip, 'base64').subarray(0, 4).toString('hex'), '1a45dfa3');
  assert.deepEqual(await js('[film.muted, film.loop, film.paused]'), [false, true, true]);

  // A stop: the page has it back at once, and there is no copy.
  await js('vexaPage.watch(90)');
  assert.deepEqual((await js('vexaPage.watched(true)')).clip, '');
  assert.deepEqual(await js('[film.muted, film.paused]'), [false, true]);
});

test('an order’s new status is picked freely, and kept only on a yes', async () => {
  const text = await look();
  const update = id(text, 'button "Update"');
  assert.match((await act({ do: 'choose', id: id(text, 'Order status'), text: 'Completed' })).note, /^Chose "Completed"/);
  assert.deepEqual(await act({ do: 'click', id: update }), { ask: 'Update', words: 'Order status: Completed', offered: ['Processing'] });
  assert.equal(await js('log.textContent'), '');
  await act({ do: 'click', id: update }, true);
  assert.equal(await js('log.textContent'), 'SAVED Completed');
  // It is kept now: nothing of hers is left to ask about.
  assert.match((await act({ do: 'click', id: update })).note, /^Pressed/);
});

test('a button in a list of orders is asked about with its own order, not with what was picked elsewhere', async () => {
  const text = await look();
  await act({ do: 'choose', id: id(text, 'Order status'), text: 'Completed' });
  assert.deepEqual(await act({ do: 'click', id: id(text, 'button "Complete"') }), { ask: 'Complete', words: '#1041 Ali Raza Rs 990 Complete' });
  assert.equal(await js('log.textContent'), '');
});

test('a switch works at once, a tick waits for its “Update”, and words in a component of the site’s own count too', async () => {
  const text = await look();
  const click = (line, yes) => act({ do: 'click', id: id(text, line) }, yes);
  assert.deepEqual(await click('switch "Eid sale ad"'), { ask: 'Eid sale ad', words: '' });
  assert.equal(await js('log.textContent'), '');
  assert.match((await click('checkbox "Manage stock"')).note, /^Pressed/);
  assert.deepEqual(await click('button "Update"'), { ask: 'Update', words: 'Manage stock', offered: ['Completed'] });
  await click('button "Update"', true);
  assert.match((await act({ do: 'type', id: id(text, 'Note to customer'), text: 'Sent today' })).note, /^Wrote/);
  assert.deepEqual(await click('button "Save note"'), { ask: 'Save note', words: 'Sent today' });
});

test('on WhatsApp she reads the chats in their order, writes the answer, and sends it only on a yes that names the person', async () => {
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://web.whatsapp.com/*' }] });
  try {
    await send('Page.navigate', { url: 'https://web.whatsapp.com/' });
    for (let i = 0; i < 50 && !(await js('Boolean(document.getElementById("send"))')); i++) await new Promise((r) => setTimeout(r, 100));
    await js(`${file('core.js')};${file('page.js')};0`);
    let text = await look();
    const chats = text.split('\n').filter((l) => /Sana Khan.*unread|Ali Raza|Family/.test(l));
    assert.deepEqual(chats.map((l) => l.match(/Sana|Ali|Family/)[0]), ['Sana', 'Ali', 'Family'], text);
    assert.match(text, /\[10:42, 26\/12\/2026\] Sana Khan: Size 38 hai\? 2 chahiye/);
    await act({ do: 'click', id: id(text, 'Sana Khan') });
    assert.match((await act({ do: 'type', id: id(text, 'Type a message'), text: 'Ji, 38 hai.' })).note, /^Wrote "Ji, 38 hai\."/);
    // Its search box has no name while words stand in it. The live model once took it for the box to write to somebody in.
    assert.match((await act({ do: 'type', id: id(text, 'Search or start'), text: 'Ji', enter: true, final: true })).note, /in search box "Search or start.*sends nothing$/);
    assert.match(await look(), /search box "Search or start a new chat" = "Ji"/);
    text = await look();
    const asks = { ask: 'Send to Sana Khan on WhatsApp', words: 'Ji, 38 hai.' };
    for (const move of [{ do: 'click', id: id(text, '"Send"') }, { do: 'key', key: 'Enter', id: id(text, 'Type a message') }]) {
      const { ask, words } = await act(move);
      assert.deepEqual({ ask, words }, asks);
    }
    assert.equal(await js('log.textContent'), '');
    // This page does nothing on Enter, and what still stands in its box was not sent.
    assert.match((await act({ do: 'key', key: 'Enter', id: id(text, 'Type a message') }, true)).note, /^Pressed Enter .*, but the words still stand in it/);
    await act({ do: 'click', id: id(text, '"Send"') }, true);
    assert.equal(await js('log.textContent'), 'SENT');
  } finally {
    await send('Fetch.disable');
    await send('Page.navigate', { url: 'about:blank' });
    await new Promise((r) => setTimeout(r, 300));
  }
});

test('her window stands above the page: nothing there moves or cuts it, a pop-up does not make it dead, it comes back when it is taken away, and goes with the extension', async () => {
  // In place of her own page, one that only says how high it is.
  const own = 'data:text/html,<script>parent.postMessage({ vexa: 200 }, "*")</script>';
  // A dead window from before an update stands there already.
  await js(`globalThis.chrome = { runtime: { id: 'hers', getURL: () => ${JSON.stringify(own)} } }; document.body.insertAdjacentHTML('beforeend', '<dialog id="popup">New product</dialog><vexa-box></vexa-box>'); ${file('box.js')};${file('box.js')};0`);
  try {
    for (const how of [
      '0',
      "for (const el of [document.querySelector('vexa-box'), document.documentElement]) el.style.cssText = 'opacity:.1;transform:translate(-300px);clip-path:inset(50%);overflow:hidden;width:9px;height:9px'",
      'popup.showModal()',
      'popup.close()',
      'popup.showModal(); popup.append(document.querySelector("vexa-box")); popup.remove()',
    ]) {
      await js(`${how}; 0`);
      const touched = () => js('document.elementFromPoint(document.documentElement.clientWidth - 30, innerHeight - 30)?.localName');
      for (let i = 0; i < 40 && (await touched()) !== 'vexa-box'; i++) await new Promise((r) => setTimeout(r, 50));
      assert.equal(await touched(), 'vexa-box', how);
      assert.equal(await js('document.querySelectorAll("vexa-box").length'), 1, how);
    }
    await js('delete chrome.runtime.id; 0');
    for (let i = 0; i < 40 && (await js('Boolean(document.querySelector("vexa-box"))')); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(await js('Boolean(document.querySelector("vexa-box"))'), false);
  } finally {
    await send('Page.navigate', { url: 'about:blank' }); // she would come back into the next test's page
  }
});
