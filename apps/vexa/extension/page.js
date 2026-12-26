/**
 * Vexa's eyes and hands, inside the page the user is looking at. It runs apart from the page's own scripts (Chrome's
 * isolated world): `look` writes down what is on the screen with a number on everything that can be used, `act` makes
 * one move. Whether a move needs the user's yes is decided here, by core.js, at the moment of making it.
 *
 * shortcut: the top page only, not what sits in iframes; add `allFrames` when a site she is asked about needs it.
 */
(() => {
  if (globalThis.vexaPage) return;
  const { needsYes, isPrivate } = globalThis.vexa;

  const FIELD = 'input:not([type=hidden]),textarea,[contenteditable=""],[contenteditable=true],[contenteditable=plaintext-only]';
  const ROLES = ['button', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'tab', 'checkbox', 'radio', 'switch', 'combobox', 'textbox', 'searchbox'];
  const CONTROL = `a[href],button,select,summary,${FIELD},${ROLES.map((r) => `[role=${r}]`).join()}`;
  const NOT_TYPED = new Set(['button', 'submit', 'reset', 'image', 'checkbox', 'radio', 'file', 'range', 'color']);
  const POPUP = 'dialog,[role=dialog],[role=alertdialog],[role=listbox],[role=menu]';
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'svg', 'VEXA-RING', 'VEXA-BOX']);
  /** About three thousand tokens: a screen and a half of a busy site. */
  const LIMIT = 9000;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s, max = 160) => {
    const t = (s ?? '').replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max)}…` : t;
  };

  const typable = (el) => el.matches(FIELD) && !(el.tagName === 'INPUT' && NOT_TYPED.has(el.type));
  const written = (el) => ('value' in el ? el.value : el.innerText.trim());
  /** What a box was called when it was empty: WhatsApp takes the name off its search box while words stand in it. */
  const called = new WeakMap();
  const labelOf = (el) => {
    const by = el.getAttribute('aria-labelledby')?.split(/\s+/).map((id) => el.getRootNode().getElementById?.(id)?.innerText).join(' ');
    const now = clean(by || el.getAttribute('aria-label') || el.labels?.[0]?.innerText.replace(el.innerText, '') || el.placeholder || el.getAttribute('aria-placeholder') || el.dataset.placeholder || el.title || el.name);
    if (now) called.set(el, now);
    return now || (called.get(el) ?? '');
  };
  const secret = (el) => isPrivate({ type: el.type, autocomplete: el.autocomplete, about: `${labelOf(el)} ${el.name ?? ''} ${el.id}` });
  /** The box for a message is called "Type a message to" and the person, who may be a "Job Search": outside a plain field only the first word counts. */
  const isSearch = (el) =>
    el.type === 'search' ||
    el.getAttribute('role') === 'searchbox' ||
    Boolean(el.closest('[role=search]')) ||
    (el.tagName === 'INPUT' ? /(?<!re)search|\bfind\b|تلاش/i : /^\s*(search|find\b|تلاش)/i).test(`${labelOf(el)} ${el.name ?? ''} ${el.id}`) ||
    el.name === 'q';

  function nameOf(el) {
    if (typable(el) || el.tagName === 'SELECT') return labelOf(el);
    if (el.tagName === 'INPUT') return /button|submit|reset/.test(el.type) ? clean(el.value || el.type) : labelOf(el);
    const picture = el.querySelector('img[alt]:not([alt=""]),svg[aria-label],svg title');
    // A bare "2" in a list of chats says nothing without its hidden "2 unread messages".
    const count = [...el.querySelectorAll('[aria-label]')].find((x) => /^\d+$/.test(x.innerText?.trim()))?.getAttribute('aria-label');
    return clean(
      el.getAttribute('aria-label') || (count && `${el.innerText} (${count})`) || el.innerText || el.title || picture?.alt || picture?.getAttribute?.('aria-label') || picture?.textContent ||
        (el.pathname ? el.pathname.split('/').filter(Boolean).pop() : ''),
    );
  }

  function kindOf(el) {
    if (typable(el)) return secret(el) ? 'private field' : isSearch(el) ? 'search box' : 'text box';
    if (el.tagName === 'SELECT') return 'select list';
    if (el.tagName === 'INPUT') return /button|submit|reset|image/.test(el.type) ? 'button' : el.type;
    return el.getAttribute('role') || (el.tagName === 'A' ? 'link' : 'button');
  }

  /** On the screen, or within half a screen below it. */
  const near = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 3 && r.height > 3 && r.bottom > 0 && r.right > 0 && r.left < innerWidth && r.top < innerHeight * 1.5;
  };

  const middle = () => document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  /** A box open in front of the page: only what is in it can be used. WooCommerce does not mark its own as one. */
  const front = () => middle()?.closest('dialog,[role=dialog],[role=alertdialog],[aria-modal=true],.wc-backbone-modal-content') ?? null;

  /**
   * What scrolls: the part of the page `el` is in, even when that part is at its end, or the feed of videos around it
   * would go on to the next video. Without `el`, what is under the middle of the screen, else the page, else the biggest
   * thing that can.
   */
  function scroller(el) {
    const page = document.scrollingElement;
    const own = (e) => e !== page && (e !== document.body || getComputedStyle(page).overflowY !== 'visible');
    const part = (e) => own(e) && e.clientHeight > 150 && /auto|scroll/.test(getComputedStyle(e).overflowY);
    const can = (e) => part(e) && e.scrollHeight > e.clientHeight + 40;
    for (let e = el ?? middle(); e; e = e.parentElement ?? e.getRootNode().host) if (el ? part(e) : can(e)) return e;
    if (page.scrollHeight > innerHeight + 40) return page;
    return [...document.querySelectorAll('div,main,section,ul')].filter(can).sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0] ?? page;
  }

  let seen = [];
  /** What the move before this one pressed, and where the cursor and the boxes to write in were until then. */
  let pressed = null;

  function look() {
    pressed = null;
    seen = [null];
    const lines = [];
    let size = 0;
    let text = '';
    const put = (s) => {
      size += s.length + 1;
      if (size <= LIMIT) lines.push(s);
    };
    const flush = () => {
      if (clean(text).length > 1) put(clean(text, 600));
      text = '';
    };

    function control(el, kind) {
      flush();
      const name = nameOf(el);
      seen.push({ el, kind, name });
      let more = '';
      if (kind === 'select list') more = ` = "${clean(el.selectedOptions[0]?.text, 60)}" (${clean([...el.options].map((o) => clean(o.text, 40)).join(' | '), 240)})`;
      else if (kind !== 'private field' && typable(el)) more = ` = "${clean(written(el), 200)}"`;
      else if (el.checked || el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true') more = ' (on)';
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') more += ' (greyed out)';
      put(`[${seen.length - 1}] ${kind} "${name}"${more}`);
    }

    function walk(node, pointer) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (node.data.trim() && near(node.parentElement ?? node.getRootNode().host)) text += node.data;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || SKIP.has(node.tagName)) return;
      const css = getComputedStyle(node);
      if (css.display === 'none' || css.visibility === 'hidden' || css.opacity === '0') return;
      const block = !css.display.startsWith('inline') && css.display !== 'contents';
      if (block) flush();
      const hand = css.cursor === 'pointer';
      if (node.matches(CONTROL)) {
        if (near(node)) control(node, kindOf(node));
        // A card that is one big link can hold buttons of its own. A closed drop-down only holds its own words once more.
        if (node.matches(`select,${FIELD}`) || !node.querySelector(node.matches('[role=combobox]') ? FIELD : CONTROL)) return;
      } else if (hand && !pointer && !node.querySelector(CONTROL) && near(node) && (node.innerText ?? '').length < 200) {
        // Clickable to a person, though nothing in the page says so.
        control(node, 'button');
        return;
      } else if (node.tagName === 'IMG' && node.alt && near(node)) {
        text += ` (picture: ${clean(node.alt, 120)}) `;
      }
      // WhatsApp keeps who wrote a message, and when, in marks that nobody sees.
      if (node.dataset.prePlainText) text += `${node.dataset.prePlainText} `;
      const inside = [...(node.tagName === 'SLOT' && node.assignedNodes().length ? node.assignedNodes() : (node.shadowRoot ?? node).childNodes)];
      // A long list that is drawn piece by piece has its rows in any order; on the screen the first one is the first.
      if (inside.length > 2 && inside.some((row) => /translateY/.test(row.style?.transform))) {
        const top = (row) => row.getBoundingClientRect?.().top ?? 0;
        inside.sort((a, b) => top(a) - top(b));
      }
      for (const child of inside) walk(child, hand);
      if (block) flush();
    }

    const box = front();
    if (box) put('(a box is open in front of the page)');
    walk(box ?? document.body, false);
    // A list that drops down from the box is often drawn outside it, later in the page.
    if (box)
      for (const list of document.querySelectorAll(POPUP))
        if (box.compareDocumentPosition(list) === Node.DOCUMENT_POSITION_FOLLOWING && !list.parentElement.closest(POPUP) && near(list)) walk(list, false);
    flush();
    const s = scroller();
    const above = s.scrollTop > 40;
    const below = size > LIMIT || s.scrollTop + s.clientHeight < s.scrollHeight - 40;
    lines.push(above && below ? '(there is more above and below)' : below ? '(there is more below)' : above ? '(this is the end; there is more above)' : '(this is the whole page)');
    return { url: location.href.slice(0, 2000), title: clean(document.title, 300), text: lines.join('\n') };
  }

  /**
   * The thing with that number, or the one that took its place when the site redrew itself. Five comments have five
   * buttons called "Reply", so it must be the same one of them; when that cannot be told, nothing is pressed.
   */
  function find(id, name) {
    // The small model is now and then one number off. The words it copied beside the number then say which one it meant.
    const says = (s) => s?.name.toLowerCase() === name.trim().toLowerCase();
    const meant = name && !says(seen[id]) ? seen.filter(says) : [];
    const was = meant.length === 1 ? meant[0] : seen[id];
    if (!was) return null;
    const same = (el) => kindOf(el) === was.kind && nameOf(el) === was.name;
    if (was.el.isConnected && same(was.el)) return was.el;
    const before = seen.filter((s) => s && s.kind === was.kind && s.name === was.name);
    const now = [...document.querySelectorAll(CONTROL)].filter((el) => near(el) && same(el));
    return now.length === before.length ? now[before.indexOf(was)] : null;
  }

  /** `querySelectorAll` stops at the parts a site builds as components of its own; this goes into them. */
  const every = (what, root) => [...root.querySelectorAll(what), ...[root, ...root.querySelectorAll('*')].flatMap((el) => (el.shadowRoot ? every(what, el.shadowRoot) : []))];
  /** Everything on the screen that words can go into. */
  const boxes = (all) => every(FIELD, front() ?? document).filter((el) => typable(el) && (all ? el.offsetWidth > 3 : near(el)));

  /** Words written on the page and not sent yet: what a "Post" beside them would post. */
  const waiting = (all) => {
    const full = boxes(all).filter((el) => !secret(el) && !isSearch(el) && written(el) !== (el.defaultValue ?? '') && clean(written(el)));
    // Of a whole form they have to see what stands where.
    return full.map((el) => `${full.length > 1 && nameOf(el) ? `${nameOf(el)}: ` : ''}${clean(written(el), 1000)}`).join('\n');
  };

  /** What she picked or ticked at this address, and nobody has saved yet. */
  const chosen = new Map();
  const pick = (el, list, name) => chosen.set(list || el, [location.href, [list, name].filter(Boolean).join(': '), el]);
  const picked = (row) => [...chosen.values()].filter(([at, , el]) => at === location.href && (!row || row.contains(el))).map(([, what]) => what).join('\n');
  /** The line of a list that a button stands in. "Complete" says nothing about which order; a page laid out as a table is no list. */
  const rowOf = (el) => {
    const row = el.closest('tr,[role=row]');
    return row && row.innerText.length < 400 ? row : null;
  };

  /** Whom the words would reach: on WhatsApp nothing else on the card tells it. */
  const chatWith = () => {
    const head = location.host === 'web.whatsapp.com' && document.querySelector('#main header');
    // Before the name stands its first letter, where somebody has no picture.
    return head ? clean(head.querySelector('[data-testid*=chat-title],[dir=auto]')?.innerText || head.innerText.split('\n').find((s) => s.trim()), 60) : '';
  };
  const sends = (name) => (chatWith() && waiting() ? `Send to ${chatWith()} on WhatsApp` : name);

  let ring;
  /** Show the user where she is about to act. */
  async function point(el) {
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    if (!ring) {
      ring = document.createElement('vexa-ring');
      const css = document.createElement('style');
      css.textContent =
        ':host{all:initial;position:fixed;z-index:2147483647;pointer-events:none;border:3px solid #C3FF37;border-radius:10px;box-shadow:0 0 0 2px #040A06,0 0 24px 6px #2BE07A99;transition:opacity .25s}b{position:absolute;left:-3px;top:-25px;font:700 12px/18px system-ui;color:#040A06;background:#C3FF37;padding:0 8px;border-radius:7px}';
      const tag = document.createElement('b');
      tag.textContent = 'Vexa';
      ring.attachShadow({ mode: 'closed' }).append(css, tag);
    }
    const r = el.getBoundingClientRect();
    Object.assign(ring.style, { left: `${r.left - 5}px`, top: `${r.top - 5}px`, width: `${r.width + 4}px`, height: `${r.height + 4}px`, opacity: 1 });
    document.documentElement.append(ring);
    await sleep(300);
    setTimeout(() => (ring.style.opacity = 0), 700);
  }

  function press(el) {
    const r = el.getBoundingClientRect();
    const [clientX, clientY] = [r.left + r.width / 2, r.top + r.height / 2];
    const top = document.elementFromPoint(clientX, clientY);
    const at = top instanceof HTMLElement && el.contains(top) ? top : el;
    const init = { bubbles: true, cancelable: true, composed: true, clientX, clientY, button: 0, detail: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    for (const type of ['pointerover', 'mouseover', 'pointerdown', 'mousedown', 'pointerup', 'mouseup'])
      at.dispatchEvent(new (type.startsWith('p') ? PointerEvent : MouseEvent)(type, { ...init, buttons: type.endsWith('down') ? 1 : 0 }));
    el.focus?.({ preventScroll: true });
    at.click();
  }

  async function write(el, text) {
    el.focus({ preventScroll: true });
    if ('value' in el) {
      const words = (el.tagName === 'INPUT' ? text.replace(/\s*\n\s*/g, ' ') : text).slice(0, el.maxLength > 0 ? el.maxLength : undefined);
      el.select?.();
      document.execCommand('insertText', false, words);
      if (el.value !== words) {
        // Dates, numbers and fields that refuse a paste: set it the way React notices.
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, words);
        el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: words }));
      }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return el.value !== '' || words === '';
    }
    const same = () => clean(written(el), 5000) === clean(text, 5000);
    getSelection().selectAllChildren(el);
    await sleep(60); // editors such as Facebook's read the selection a moment later
    document.execCommand('insertText', false, text || ' '); // and ignore an order to delete
    await sleep(120);
    if (!same()) {
      getSelection().selectAllChildren(el);
      await sleep(60);
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, composed: true, clipboardData }));
      await sleep(120);
    }
    return same();
  }

  function hit(el, key) {
    const init = { key, code: key, keyCode: key === 'Enter' ? 13 : 27, which: key === 'Enter' ? 13 : 27, bubbles: true, cancelable: true, composed: true };
    const went = ['keydown', 'keypress', 'keyup'].map((type) => (type === 'keypress' && key !== 'Enter') || el.dispatchEvent(new KeyboardEvent(type, init)));
    // A made-up Enter does not send a form by itself the way a real one does.
    if (key === 'Enter' && went.every(Boolean) && (el.tagName === 'INPUT' || isSearch(el))) el.form?.requestSubmit();
  }

  async function click(el, yes, final, list) {
    const [kind, name] = [kindOf(el), nameOf(el)];
    const submit = el.type === 'submit' && Boolean(el.form) && !el.form.matches('[role=search]');
    if (!yes && needsYes({ by: 'click', kind, name, words: waiting(), chosen: picked(), submit, final })) {
      const row = rowOf(el);
      // The button at the foot of a long form saves all of it, the buyer's name at the top too.
      const offered = el === saver() ? every('select', front() ?? document).flatMap((s) => [...s.options].filter((o) => !o.selected).map((o) => clean(o.text))) : [];
      return { ...(offered.length && { offered }), ask: sends(name || 'this button'), words: [row && clean(row.innerText), waiting(el === saver()), picked(row)].filter(Boolean).join('\n') };
    }
    const what = `${kind} "${name}"`;
    await point(el);
    const link = el.closest('a[href]');
    // Chrome blocks a new tab that no human hand opened, so the extension opens it.
    if (link && link.target && !/^_(self|top|parent)$/.test(link.target) && /^https?:/.test(link.href)) return { note: `Opened ${what}`, tab: link.href };
    pressed = { el, cursor: document.activeElement, had: boxes() };
    press(el);
    if (yes) chosen.clear();
    // "Select Order – December 26" does not say whose order was ticked; its line does.
    else if (list !== undefined || /^(option|radio|checkbox|menuitem(radio|checkbox))$/.test(kind)) pick(el, list, (kind === 'checkbox' && clean(rowOf(el)?.innerText)) || name);
    return { note: `Pressed ${what}` };
  }

  const among = (all, want, name) => all.find((o) => name(o).toLowerCase() === want) ?? all.find((o) => name(o).toLowerCase().includes(want));
  /** The choice in a drop-down the site drew itself, which is marked as one or is in a box of its own. */
  function drawn(el, want) {
    const kept = seen;
    look();
    const choices = seen.filter((s) => s && (/^(option|menuitemradio)$/.test(s.kind) || !(s.el.closest(POPUP)?.contains(el) ?? true)));
    seen = kept;
    return among(choices, want, (s) => s.name)?.el;
  }
  /** The same in a list that is fetched, such as a shop's goods: it is empty until the words are in its own search field. */
  async function fetched(el, want) {
    let choice;
    for (let i = 0; i < 6 && !(choice = drawn(el, want)); i++) await sleep(500);
    return choice;
  }

  /**
   * Make one move. Comes back with `note` (what happened, for her memory), or `ask` when it needs the user's yes first:
   * nothing has been pressed then, and the same call with `yes` presses it. `tab` is a link that opens in a new tab.
   */
  async function act(a, yes) {
    const opener = pressed;
    pressed = null;
    if (a.do === 'scroll') {
      const s = scroller(a.id ? find(a.id) : null);
      const from = s.scrollTop;
      s.scrollBy({ top: (a.to === 'up' ? -0.8 : 0.8) * s.clientHeight, behavior: 'instant' });
      return { note: s.scrollTop === from ? `There is nothing further ${a.to}` : `Scrolled ${a.to}` };
    }
    let el = a.id ? find(a.id, a.name) : document.activeElement ?? document.body;
    // "Reply" and then the words, both with the button's number: the words go in the box that button opened. That is where
    // the cursor now is, or, when the site leaves it where it was, the only box that was not there before.
    if (a.do === 'type' && opener && !(el && el !== opener.el && typable(el))) {
      const cursor = document.activeElement;
      const fresh = boxes().filter((b) => !opener.had.includes(b));
      if (cursor && cursor !== opener.cursor && typable(cursor)) el = cursor;
      else if (fresh.length === 1) [el] = fresh;
    }
    if (!el) return { note: `[${a.id}] is not on the page any more`, lost: true };
    const what = el.matches(CONTROL) || a.id ? `${kindOf(el)} "${nameOf(el)}"` : 'the page';
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { note: `${what} is greyed out`, lost: true };
    // Planned before the last move opened a box over it. A list that drops down from the box is drawn outside it.
    const box = front();
    if (a.id && box && !box.contains(el) && !el.closest(POPUP)) return { note: `Did not touch ${what}: a box is open in front of it. Finish that first`, lost: true };

    if (a.do === 'choose' || (a.do === 'type' && kindOf(el) === 'combobox')) {
      const want = a.text.trim().toLowerCase();
      const list = nameOf(el);
      if (!el.options) {
        let choice = drawn(el, want);
        if (!choice && el.getAttribute('aria-expanded') !== 'true') {
          const opened = await click(el, yes, a.final);
          if (opened.ask) return opened;
          await sleep(700);
          choice = drawn(el, want);
        }
        const field = [document.activeElement, el].find((x) => x && typable(x) && (isSearch(x) || x.hasAttribute('aria-autocomplete')));
        if (!choice && field) {
          await write(field, a.text.trim());
          choice = await fetched(el, want);
        }
        return choice ? click(choice, yes, a.final, list) : { note: `The list of ${what} has no "${a.text}": look at what it has`, lost: true };
      }
      const option = among([...el.options], want, (o) => o.text.trim());
      if (!option) return { note: `${what} has no "${a.text}"`, lost: true };
      await point(el);
      option.selected = true;
      for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
      pick(el, list, clean(option.text));
      return { note: `Chose "${clean(option.text)}" in ${what}` };
    }

    if (a.do === 'type') {
      if (!typable(el)) return { note: `${what} is not something to type in`, lost: true };
      if (secret(el)) return { note: `Did not touch ${what}: the user types passwords, codes and cards themselves`, lost: true };
      // The live model once put a customer's phone number there.
      if (/e-?mail/i.test(nameOf(el)) && !/phone|mobile|number/i.test(nameOf(el)) && /^[\d\s+()-]{5,}$/.test(a.text)) return { note: `${what} is for an email address, not for a number`, lost: true };
      await point(el);
      // Instagram knows whose comment is answered by the name it put in the box.
      const [name] = written(el).match(/^@[\w.]+(?=\s*$)/) ?? [];
      if (name && !a.text.startsWith(name)) a.text = `${name} ${a.text}`;
      if (!(await write(el, a.text))) return { note: `${what} did not take the words`, lost: true };
      // Words in such a field only look for something: what they find has to be picked, and Enter would send nothing.
      if (el.tagName === 'INPUT' && el.getAttribute('aria-autocomplete') === 'list' && !isSearch(el)) {
        const choice = await fetched(el, a.text.trim().toLowerCase());
        if (choice) return click(choice, yes, a.final, '');
      }
      if (!a.enter) return { note: `Wrote "${clean(a.text, 300)}" in ${what}` };
    }

    if (a.do === 'type' || a.do === 'key') {
      const key = a.key ?? 'Enter';
      // Nothing goes out from there, whatever the model takes it for.
      if (typable(el) && isSearch(el)) a.final = false;
      if (key === 'Enter' && !yes && needsYes({ by: 'enter', search: typable(el) && isSearch(el), final: a.final })) return { ask: sends('Enter'), words: waiting() };
      const looks = typable(el) && isSearch(el);
      const sent = key === 'Enter' && typable(el) && !looks && written(el);
      hit(el, key);
      const note = `Pressed ${key} in ${what}${a.text ? ` after writing "${clean(a.text, 300)}"` : ''}${looks && key === 'Enter' ? ', which only looks for something and sends nothing' : ''}`;
      // What was sent leaves its box. The live model called a message sent that had never left.
      for (let i = 0; sent && i < 15 && el.isConnected && written(el) === sent; i++) await sleep(100);
      return { note: sent && el.isConnected && written(el) === sent ? `${note}, but the words still stand in it: say it was sent only if you see it on the page` : note };
    }

    // "Send it", with the number of the box the words are in: the button for it came only when they were written.
    if (a.final && typable(el) && written(el)) el = every('button,[role=button]', front() ?? document).find((b) => near(b) && /^send$/i.test(nameOf(b))) ?? el;
    // The same of a link in the site's menu, "New" for "Create": it would leave the form and lose what stands in it. The card
    // names the button, so it is still for them to say.
    if (a.final && el.closest('a[href]') && !needsYes({ by: 'click', kind: kindOf(el), name: nameOf(el) }) && (waiting(true) || picked())) el = saver() ?? el;
    return click(el, yes, a.final);
  }

  /** Until the page has been still for a moment, or `max` is up. Before it has loaded, a short pause is often only the wait for its next piece. */
  const rest = (max) =>
    new Promise((done) => {
      const end = () => {
        watch.disconnect();
        done(true);
      };
      const pause = () => setTimeout(end, document.readyState === 'complete' ? 400 : 1000);
      let still = pause();
      const watch = new MutationObserver(() => {
        clearTimeout(still);
        still = pause();
      });
      watch.observe(document, { childList: true, subtree: true, characterData: true });
      setTimeout(end, max);
    });

  /** The video being copied, and how it was before. */
  let film = null;

  /** Where a video is on the screen, `size` being how much of it can be seen. */
  function frameOf(el) {
    const r = el.getBoundingClientRect();
    const [x, y] = [Math.max(r.left, 0), Math.max(r.top, 0)];
    const [w, h] = [Math.min(r.right, innerWidth) - x, Math.min(r.bottom, innerHeight) - y];
    return { x, y, w, h, size: w > 0 && h > 0 ? w * h : 0, across: innerWidth };
  }

  /**
   * Play the video that takes up most of the screen from its start, for `max` seconds at most, and copy it as it plays. It
   * plays without a sound, which the copy has all the same: her microphone would take it for somebody talking. Without
   * `recorded` the site lets nobody copy it, and pictures of the screen have to do. Comes back empty when there is none.
   */
  async function watch(max) {
    let v;
    for (let i = 0; i < 16 && !v; i++) {
      if (i) await sleep(500);
      v = every('video', document).filter((el) => el.readyState && frameOf(el).size > 10_000).sort((a, b) => frameOf(b).size - frameOf(a).size)[0];
    }
    if (!v) return null;
    film = { v, was: { muted: v.muted, loop: v.loop, currentTime: v.currentTime }, paused: v.paused, parts: [], last: 0, still: 0 };
    v.scrollIntoView({ block: 'center', behavior: 'instant' });
    Object.assign(v, { muted: true, loop: false, currentTime: 0 });
    try {
      await Promise.race([v.play(), sleep(10_000)]);
    } catch {
      await watched(true);
      return null;
    }
    film.seconds = Math.min(Number.isFinite(v.duration) ? v.duration : max, max);
    try {
      film.recorder = new MediaRecorder(v.captureStream(), { mimeType: 'video/webm', videoBitsPerSecond: 500_000, audioBitsPerSecond: 48_000 });
      const { parts } = film;
      film.recorder.ondataavailable = (e) => parts.push(e.data);
      film.recorder.start();
    } catch {
      film.recorder = null; // it comes from another address, which did not allow it
    }
    return { seconds: Math.round(film.seconds), recorded: Boolean(film.recorder) };
  }

  /** How far it is. At its end, or with `stop`, the page gets its video back as it was, and `clip` is the copy. */
  async function watched(stop) {
    const { v, was, recorder, parts } = film;
    const at = v.currentTime;
    // Eight looks without a move: it is stuck. A smaller time than before: the site began it again.
    film.still = at === film.last ? film.still + 1 : 0;
    const over = stop || v.ended || !v.isConnected || at >= film.seconds - 0.2 || at < film.last - 1 || film.still > 8;
    const seen = Math.max(at, film.last);
    film.last = at;
    if (!over) return { at, frame: frameOf(v) };
    let clip = '';
    // It stops by itself where the video ends.
    if (recorder?.state === 'recording') {
      await new Promise((done) => {
        recorder.onstop = done;
        recorder.stop();
      });
    }
    if (recorder && !stop) {
      clip = await new Promise((done) => {
        const reader = new FileReader();
        reader.onload = () => done(reader.result.split(',')[1] ?? '');
        reader.readAsDataURL(new Blob(parts));
      });
    }
    Object.assign(v, was);
    if (film.paused) v.pause();
    else void v.play().catch(() => {});
    film = null;
    return { at: seen, over: true, clip };
  }

  /** The button that saves the form in front. "Add item" in the middle of one is no such button. */
  const saver = () =>
    every('button,input[type=submit],[role=button]', front() ?? document).find((b) => b.offsetWidth > 3 && !b.disabled && /^(create|save|update|publish|submit|place|add)\b|محفوظ|جمع کر/i.test(nameOf(b)) && (b.type === 'submit' || !b.form));

  /** What she filled in here and nobody has saved, with the name of the button that does. It is brought onto the screen: a long form has it far from where she stopped. */
  function unsaved() {
    const left = [waiting(true), picked()].filter(Boolean).join('; ');
    if (!left) return null;
    const by = saver();
    by?.scrollIntoView({ block: 'center', behavior: 'instant' });
    return { left, by: by ? nameOf(by) : '' };
  }

  globalThis.vexaPage = { look, act, rest, watch, watched, unsaved };
})();
