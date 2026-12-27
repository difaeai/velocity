/**
 * The part of the extension that may touch the browser. Vexa herself lives in a hidden page (vexa.js), which Chrome gives
 * no browser functions, so she asks for each of them here. This part also keeps her on whichever page is in front.
 */
chrome.runtime.onInstalled.addListener(() => {
  // Her sign-in is kept here: scripts running inside web pages must not read it.
  chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  chrome.action.setBadgeBackgroundColor({ color: '#C3FF37' });
});

const wakeHer = () =>
  chrome.offscreen
    .createDocument({ url: 'vexa.html', reasons: ['USER_MEDIA'], justification: 'Vexa hears the user and answers while they move between pages.' })
    .catch(() => {}); // there is only ever one, and it was there

const active = async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];

/** Put her on this page while voice is on. False where Chrome allows nothing: its own pages and its store. */
async function place(tabId) {
  if (!(await chrome.storage.session.get('on')).on || !tabId) return false;
  // At once: a heavy page takes ten seconds to finish loading, and she would be gone from the screen that long.
  return chrome.scripting.executeScript({ target: { tabId }, files: ['box.js'], injectImmediately: true }).then(() => true, () => false);
}
chrome.tabs.onActivated.addListener(({ tabId }) => place(tabId));
chrome.tabs.onUpdated.addListener((tabId, { status }, tab) => void (status && tab.active && place(tabId)));
chrome.windows.onFocusChanged.addListener(async () => place((await active())?.id));

chrome.action.onClicked.addListener(async (tab) => {
  // A page still on its way is a page: she is put on it when it comes. On Stripe's she is not (box.js).
  if (!/^https?:\/\/(?!checkout\.stripe\.com\/)/.test(tab.pendingUrl ?? tab.url ?? '')) return chrome.sidePanel.open({ windowId: tab.windowId });
  await wakeHer();
  return chrome.runtime.sendMessage({ to: 'vexa' });
});

/** What Vexa may ask for. */
const DO = {
  active,
  tab: (id) => chrome.tabs.get(id),
  /** Beside the tab they are on, and back to it when this one closes. */
  open: async (url) => chrome.tabs.create({ url, openerTabId: (await active())?.id }),
  go: (id, url) => chrome.tabs.update(id, { url }),
  back: (id) => chrome.tabs.goBack(id),
  close: (id) => chrome.tabs.remove(id),
  /**
   * Run one of page.js's functions in a page. In a minimised window a page has no size, so nothing on it is in sight:
   * the window comes back, behind what they are working in.
   */
  async page(tabId, name, ...args) {
    const { windowId } = await chrome.tabs.get(tabId);
    if ((await chrome.windows.get(windowId)).state === 'minimized') await chrome.windows.update(windowId, { state: 'normal', focused: false });
    const target = { tabId };
    await chrome.scripting.executeScript({ target, files: ['core.js', 'page.js'] });
    const [{ result }] = await chrome.scripting.executeScript({ target, args: [name, args], func: (fn, given) => globalThis.vexaPage[fn](...given) });
    return result;
  },
  /** What the tab in front looks like now. Chrome gives two of these a second. */
  async shot(id) {
    const { active: seen, windowId } = await chrome.tabs.get(id);
    return seen ? chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 80 }) : null;
  },
  /** Voice on or off. The badge says so on the pages she cannot be put on. Tells whether she is on the page now. */
  async voice(on) {
    await chrome.storage.session.set({ on });
    await chrome.action.setBadgeText({ text: on ? 'on' : '' });
    return place((await active())?.id);
  },
  account: async () => (await chrome.storage.local.get('account')).account,
  keep: (account) => chrome.storage.local.set({ account }),
  forget: () => chrome.storage.local.remove('account'),
  /** The number of the card they agreed to (WORDING in vexa.js). */
  agreed: async () => (await chrome.storage.local.get('agreed')).agreed,
  agree: (agreed) => chrome.storage.local.set({ agreed }),
  /** The language they chose for her: 'ur' or 'en'. */
  tongue: async () => (await chrome.storage.local.get('tongue')).tongue,
  chose: (tongue) => chrome.storage.local.set({ tongue }),
};

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m.do === 'wake') {
    wakeHer().then(reply);
    return true;
  }
  // Only she is served, not whatever may be speaking from inside a web page.
  if (sender.url !== chrome.runtime.getURL('vexa.html') || !Object.hasOwn(DO, m.do)) return;
  Promise.resolve(DO[m.do](...m.args)).then((value) => reply({ value }), (e) => reply({ error: e.message }));
  return true;
});
