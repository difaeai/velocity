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

// A page could lay something over her, or let her come up under a hand that is pressing something else, to steal a press on
// "Yes" or "I agree". So it counts once the button has been in full view for half a second. Watched only while she asks:
// Chrome also drops every press on a watched frame for half a second after it changes size, and "Stop" must always work.
let plain = onPage ? Infinity : 0;
let watched = null;
const guard = new IntersectionObserver((all) => (plain = all.at(-1).isVisible ? Date.now() : Infinity), { trackVisibility: true, delay: 100 });
const meant = () => Date.now() - plain > 500;
function watch(button) {
  guard.disconnect();
  plain = Infinity;
  watched = button;
  if (button) guard.observe(button);
}

const dollars = (n) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
let offer = null;

/** What their choice costs: beside every plan by the month, and on the button all of it. */
function price() {
  const billing = $('yearly').checked ? 'year' : 'month';
  offer.plans.forEach((plan, i) => {
    $('plans').children[i].querySelector('span').textContent = `${dollars(billing === 'year' ? plan.year / 12 : plan.month)} a month`;
  });
  const plan = offer.plans.find(({ id }) => id === $('pay').elements.plan.value);
  $('saving').textContent = `Pay for a year and save ${dollars(plan.month * 12 - plan.year)}`;
  $('buy').textContent = `Pay ${dollars(plan[billing])} for ${billing === 'year' ? 'a year' : '30 days'}`;
}

/** The card for somebody without a running plan. Drawn anew only when it changes, or their choice would be gone. */
function sell(next) {
  $('pay').hidden = !next || next.arrived;
  $('arrived').hidden = !next?.arrived;
  if (!next || JSON.stringify(next) === JSON.stringify(offer)) return;
  offer = next;
  $('payer').textContent = offer.email;
  $('checking').hidden = !offer.checking;
  $('choice').hidden = !offer.plans.length;
  $('site').href = offer.site;
  $('plans').replaceChildren(
    ...offer.plans.map(({ id, name, tagline }) => {
      const row = $('plan').content.cloneNode(true);
      Object.assign(row.querySelector('input'), { value: id, checked: id === offer.pick });
      row.querySelector('b').textContent = name;
      row.querySelector('small').textContent = tagline;
      return row;
    }),
  );
  $('day').hidden = !offer.day;
  $('day').textContent = `One day for ${dollars(offer.day || 0)}`;
  if (offer.plans.length) price();
}

/** "at 5:20 PM", or "on Jan 1, 5:20 PM" when that is another day. */
const at = (ms) => {
  const day = new Date(ms).toDateString() === new Date().toDateString() ? {} : { month: 'short', day: 'numeric' };
  return `${day.month ? 'on' : 'at'} ${new Date(ms).toLocaleString('en', { ...day, hour: 'numeric', minute: '2-digit' })}`;
};

let drawn = '';
/** Their five hours, as Claude shows them: how much of them is used, and when they are fresh again. */
function hours({ limit, session }) {
  $('limit').hidden = !limit;
  $('session').hidden = Boolean(limit) || !(session?.endsAtMs > Date.now());
  if (session) $('used').textContent = `${session.usedPct}% of your five hours used · fresh ${at(session.endsAtMs)}`;
  // Drawn anew only when it changes: a button must not be exchanged under a press.
  if (!limit || JSON.stringify(limit) === drawn) return;
  drawn = JSON.stringify(limit);
  $('fresh').textContent = at(limit.fitsAtMs);
  $('pack-terms').hidden = !limit.packs.length;
  $('packs').replaceChildren(
    ...limit.packs.map((credits) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: `${credits} credits for ${dollars(credits * limit.usd)}` });
      button.onclick = () => press('credits', { credits });
      return button;
    }),
  );
}

let listed = '';
/** The chats so far, newest first: what was done in each of them, and when. */
function past({ chats, chat, earlier, ready, tongue, ask, busy }) {
  $('history').hidden = !ready || !tongue || Boolean(ask);
  $('old').ariaExpanded = String(Boolean(chats));
  $('chats').hidden = !chats;
  $('log').hidden = Boolean(chats);
  $('earlier').hidden = Boolean(chats) || !earlier;
  // A job writes into the chat it was given in.
  for (const id of ['old', 'new', 'earlier']) $(id).disabled = busy;
  $('sessions').inert = busy;
  // Drawn anew only when it changes: a button must not be exchanged under a press.
  if (!chats || JSON.stringify([chats, chat]) === listed) return;
  listed = JSON.stringify([chats, chat]);
  $('none').hidden = chats.rows.length > 0;
  $('more').hidden = !chats.next;
  $('sessions').replaceChildren(
    ...chats.rows.map(({ id, title, updatedAtMs, jobs }) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', ariaCurrent: String(id === chat) });
      const line = (tag, text) => Object.assign(button.appendChild(document.createElement(tag)), { textContent: text });
      line('b', title);
      line('small', new Date(updatedAtMs).toLocaleString('en', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
      const others = (jobs ?? []).filter((job) => job !== title);
      if (others.length) line('span', others.join(' · '));
      button.onclick = () => press('chat', { id });
      const row = document.createElement('li');
      row.append(button);
      return row;
    }),
  );
}

/** How far from its end the conversation stood when they asked for earlier messages. */
let above = null;
let mouth;
function draw(s) {
  if (s.close) return window.close();
  if (onPage && !s.on) return parent.postMessage({ vexa: 'off' }, '*');
  document.body.dataset.mood = s.mood;
  document.body.toggleAttribute('data-busy', s.busy);
  $('note').textContent = s.note;
  $('consent').hidden = s.agreed !== false; // null: not known yet
  $('sign-in').hidden = !s.agreed || s.signed !== false;
  const open = s.ready || s.free;
  $('sign-out').hidden = !open;
  // First of all the language. The buttons for everything else come after it.
  $('tongues').hidden = !open || Boolean(s.tongue);
  $('bar').hidden = $('tongue').hidden = !open || !s.tongue;
  if (s.tongue) $('tongue').value = s.tongue;
  $('box').placeholder = $('box').ariaLabel = s.free ? 'Tell Vexa about your business' : 'Tell Vexa what to do';
  $('plans-now').hidden = !s.free;
  $('can').hidden = !s.ready || !s.tongue || Boolean(s.ask);
  if (!onPage) past(s);
  sell(s.free ? null : s.offer);
  hours(s);
  document.querySelectorAll('#buy, #day, #packs button').forEach((button) => (button.disabled = s.opening));

  $('confirm').hidden = !s.ask;
  $('ask').textContent = s.ask?.title ?? '';
  $('words').textContent = s.ask?.words ?? '';
  const button = s.agreed === false ? $('agree') : s.ask ? $('yes') : null;
  if (onPage && button !== watched) watch(button);

  // One press, and she stays in the talk until the next one. While she works the same button stops the work, not the talk.
  $('mic').ariaPressed = String(s.talk && !s.busy);
  $('mic').toggleAttribute('data-sound', s.sound);
  $('mic').title = s.busy ? 'Stop this job' : s.talk ? 'End the talk' : 'Press once and talk with Vexa';
  $('talks').textContent = s.busy ? 'Stop' : s.talk ? 'Talking mode is on' : 'Talking mode';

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
  // Earlier messages come in above what they are reading.
  if (changed && above !== null) log.scrollTop = log.scrollHeight - above;
  else if (changed || s.ask) log.scrollTop = log.scrollHeight;
  if (changed) above = null;
}

$('mic').onclick = () => press('mic');
$('no').onclick = () => press('no');
$('close').onclick = () => press('close');
$('sign-in').onclick = () => press('signIn');
$('sign-out').onclick = $('other').onclick = () => press('signOut');
$('finish').onclick = () => press('finish');
$('plans-now').onclick = () => press('plans');
$('talk').onclick = () => press('talk');
$('later').onclick = () => press('later');
$('old').onclick = () => press('chats');
$('new').onclick = () => press('fresh');
$('more').onclick = () => press('chats', { more: true });
$('earlier').onclick = () => {
  above = $('log').scrollHeight - $('log').scrollTop;
  press('earlier');
};
const pay = (trial) => press('pay', { plan: $('pay').elements.plan.value, billing: $('yearly').checked ? 'year' : 'month', trial });
$('day').onclick = () => pay(true);
$('pay').onchange = price;
$('pay').onsubmit = (e) => {
  e.preventDefault();
  pay();
};
document.onkeydown = (e) => {
  if (e.key === 'Escape' && document.body.hasAttribute('data-busy')) press('mic');
};
$('bar').onsubmit = (e) => {
  e.preventDefault();
  const text = $('box').value.trim();
  if (text) press('say', { text });
  $('box').value = '';
};

$('tongues').onclick = ({ target }) => {
  const lang = target.closest('button')?.value;
  if (lang) press('language', { lang });
};
$('tongue').onchange = ({ target }) => press('language', { lang: target.value });
$('can').onclick = ({ target }) => {
  const words = $('tongue').value;
  if (!target.dataset[words]) return;
  $('can').open = false;
  $('box').value = target.dataset[words];
  $('box').focus();
};

$('yes').onclick = () => meant() && press('yes');
$('agree').onclick = () => meant() && press('agree');
$('not-now').onclick = () => (onPage ? press('close') : window.close());

if (onPage) {
  // Back from another tab (the policy's, say) Chrome does not always look again by itself, and the button would stay dead.
  document.onvisibilitychange = () => watch(watched);
  // In a low window not all of her has room. Then her question is in sight, with its buttons.
  const inSight = () => $('confirm').scrollIntoView({ block: 'nearest' });
  new ResizeObserver(() => {
    parent.postMessage({ vexa: Math.ceil(document.body.getBoundingClientRect().height) }, '*');
    inSight();
  }).observe(document.body);
  onresize = inSight;
  chrome.windows.getCurrent().then(({ id }) => {
    $('type').onclick = () => chrome.sidePanel.open({ windowId: id });
  });
}

// Back to a page Chrome had kept: its line to her was cut.
addEventListener('pageshow', (e) => e.persisted && location.reload());
connect();
