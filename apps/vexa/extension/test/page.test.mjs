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
<button onclick="more.hidden=false">Ask</button><textarea id="more" placeholder="Your question" hidden></textarea>
<div id="sale" role="dialog" aria-label="Item for sale" style="position:fixed;inset:0;background:#fff" hidden><label>Title <input id="title"></label>
<div id="kind" role="combobox" tabindex="0" onclick="list.hidden=!list.hidden">Category <b></b></div></div>
<div id="list" role="dialog" style="position:fixed;top:120px" hidden><button>Bags</button><button>Shoes</button><button>Delete listing</button></div>
<style>[hidden]{display:none}</style><script>part.attachShadow({ mode: 'open' }).innerHTML = '<textarea placeholder="Note to customer"></textarea><button>Save note</button>'; list.onclick = (e) => { kind.querySelector('b').textContent = e.target.textContent; list.hidden = true; }</script>`;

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
    for (const answer of parts.map((p) => JSON.parse(p))) answers.get(answer.id)?.(answer);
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

test('an order’s new status is picked freely, and kept only on a yes', async () => {
  const text = await look();
  const update = id(text, 'button "Update"');
  assert.match((await act({ do: 'choose', id: id(text, 'Order status'), text: 'Completed' })).note, /^Chose "Completed"/);
  assert.deepEqual(await act({ do: 'click', id: update }), { ask: 'Update', words: 'Order status: Completed' });
  assert.equal(await js('log.textContent'), '');
  await act({ do: 'click', id: update }, true);
  assert.equal(await js('log.textContent'), 'SAVED Completed');
  // It is kept now: nothing of hers is left to ask about.
  assert.match((await act({ do: 'click', id: update })).note, /^Pressed/);
});

test('a switch works at once, a tick waits for its “Update”, and words in a component of the site’s own count too', async () => {
  const text = await look();
  const click = (line, yes) => act({ do: 'click', id: id(text, line) }, yes);
  assert.deepEqual(await click('switch "Eid sale ad"'), { ask: 'Eid sale ad', words: '' });
  assert.equal(await js('log.textContent'), '');
  assert.match((await click('checkbox "Manage stock"')).note, /^Pressed/);
  assert.deepEqual(await click('button "Update"'), { ask: 'Update', words: 'Manage stock' });
  await click('button "Update"', true);
  assert.match((await act({ do: 'type', id: id(text, 'Note to customer'), text: 'Sent today' })).note, /^Wrote/);
  assert.deepEqual(await click('button "Save note"'), { ask: 'Save note', words: 'Sent today' });
});
