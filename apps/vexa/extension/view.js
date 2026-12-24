/** What the user sees of Vexa, and her buttons: on the page while they talk to her, at the side while they type. */
const onPage = window.top !== window;
const $ = (id) => document.getElementById(id);
document.documentElement.dataset.place = onPage ? 'page' : 'side';

let vexa;
function connect() {
  vexa = chrome.runtime.connect({ name: document.documentElement.dataset.place });
  vexa.onMessage.addListener(draw);
  // She is not up yet, or Chrome has put her page away.
  vexa.onDisconnect.addListener(async () => {
    void chrome.runtime.lastError; // read, or Chrome lists it as a fault
    await chrome.runtime.sendMessage({ do: 'wake' });
    setTimeout(connect, 300);
  });
}
const press = (what, more) => vexa.postMessage({ do: what, ...more });

// A page could lay something over her, or make her see-through, to steal a press on "Yes". Watched only while she asks:
// Chrome also drops every press on a watched frame for half a second after it changes size, and "Stop" must always work.
let plain = !onPage;
const guard = new IntersectionObserver(([{ isVisible }]) => (plain = isVisible), { trackVisibility: true, delay: 100 });

let mouth;
function draw(s) {
  if (s.close) return window.close();
  if (onPage && !s.on) return parent.postMessage({ vexa: 'off' }, '*');
  document.body.dataset.mood = s.mood;
  document.body.toggleAttribute('data-busy', s.busy);
  $('note').textContent = s.note;
  $('sign-in').hidden = s.ready;
  $('bar').hidden = $('sign-out').hidden = !s.ready;

  $('confirm').hidden = !s.ask;
  $('ask').textContent = s.ask?.title ?? '';
  $('words').textContent = s.ask?.words ?? '';
  if (onPage && s.ask) guard.observe($('yes'));
  else if (onPage) {
    guard.disconnect();
    plain = false;
  }

  const hears = s.mood === 'listening' || (s.on && s.mood === 'asking');
  $('mic').ariaPressed = String(hears);
  $('mic').ariaLabel = $('mic').title = s.busy ? 'Stop' : hears ? 'Stop listening' : 'Talk to Vexa';

  // shortcut: her mouth opens at random, because Chrome does not give out the sound of its own voices.
  clearInterval(mouth);
  $('mouth').dataset.open = 0;
  if (s.talking) mouth = setInterval(() => ($('mouth').dataset.open = Math.floor(Math.random() * 4)), 110);

  const log = $('log');
  const lines = onPage ? s.lines.filter((line) => !line.old).slice(-1) : s.lines;
  let changed = false;
  lines.forEach(({ who, text }, i) => {
    const li = log.children[i] ?? log.appendChild(document.createElement('li'));
    li.className = who;
    if (li.textContent === text) return;
    li.textContent = text;
    changed = true;
  });
  while (log.children.length > lines.length) log.lastChild.remove();
  // The question takes room from the conversation; its last line stays in view.
  if (changed || s.ask) log.scrollTop = log.scrollHeight;
}

$('mic').onclick = () => press('mic');
$('no').onclick = () => press('no');
$('close').onclick = () => press('close');
$('sign-in').onclick = () => press('signIn');
$('sign-out').onclick = () => press('signOut');
document.onkeydown = (e) => {
  if (e.key === 'Escape' && document.body.hasAttribute('data-busy')) press('mic');
};
$('bar').onsubmit = (e) => {
  e.preventDefault();
  const text = $('box').value.trim();
  if (text) press('say', { text });
  $('box').value = '';
};

$('yes').onclick = () => plain && press('yes');

if (onPage) {
  new ResizeObserver(() => parent.postMessage({ vexa: Math.ceil(document.body.getBoundingClientRect().height) }, '*')).observe(document.body);
  chrome.windows.getCurrent().then(({ id }) => {
    $('type').onclick = () => chrome.sidePanel.open({ windowId: id });
  });
}

// Back to a page Chrome had kept: its line to her was cut.
addEventListener('pageshow', (e) => e.persisted && location.reload());
connect();
