/**
 * Vexa's back end, reached the way the phone app reaches it (`apps/vexa/src/api.ts`): plain POSTs, no library, and the
 * same sign-in hand-off to the same account. The person signs in on Vexa's own website; no password and no AI key ever
 * comes near this extension.
 */

/** Velocity's public web config. A web API key is not a secret: the backend checks who is calling. */
const API_KEY = 'AIzaSyCymN-ML5eHNVrI7fGbLD9QSAzeWyJZyII';
const FUNCTIONS = 'https://asia-south1-velocity-fe379.cloudfunctions.net/';
const TOKENS = 'https://securetoken.googleapis.com/v1/token';
const SIGN_IN = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken';
const FILES = 'https://firebasestorage.googleapis.com/v0/b/velocity-fe379.firebasestorage.app/o';
const WEB = 'https://velocityrides.app';
const DATABASE = 'projects/velocity-fe379/databases/(default)/documents';
/** Google's tokens last an hour. */
const FRESH_MS = 55 * 60_000;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A refusal with the words to put on the screen. */
export class ApiError extends Error {}
/** The sign-in is over: show the sign-in button again. */
export class SignedOut extends ApiError {}

/** What background.js does for this page: `browser.open(url)`, `browser.page(tab, 'look')` and the rest of its list. */
export const browser = new Proxy({}, {
  get: (_, name) => async (...args) => {
    const { value, error } = await chrome.runtime.sendMessage({ do: name, args });
    if (error) throw new Error(error);
    return value;
  },
});

async function post(url, body, { token, ms = 130_000 } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ms),
    });
  } catch {
    throw new ApiError('No answer from the network. Check your connection and try again.');
  }
  const json = await res.json().catch(() => ({}));
  if (res.ok) return json;
  if (res.status === 401) throw new SignedOut('Sign in to Vexa again.');
  const said = json.error?.message;
  // The backend writes its refusals for people; anything in capitals is a code from Google.
  throw Object.assign(new ApiError(said && !/^[A-Z_ :]+$/.test(said) ? said : 'Vexa did not answer. Try again in a minute.'), { status: res.status, details: json.error?.details });
}

const keep = (idToken, refreshToken) => browser.keep({ idToken, refreshToken, atMs: Date.now() });

export const signedIn = async () => Boolean(await browser.account());

/** Open Vexa's sign-in page in a tab, wait for the person to finish there, and collect the sign-in once. */
export async function signIn() {
  const { id, claimKey } = (await post(`${FUNCTIONS}vexaAppSigninStart`, { data: {} })).result;
  const tab = await browser.open(`${WEB}/studio/app-signin?s=${encodeURIComponent(id)}`);
  for (let i = 0; ; i++) {
    await sleep(1000);
    const { url } = await browser.tab(tab.id).catch(() => {
      throw new ApiError('The sign-in page was closed before it finished.');
    });
    // Only Vexa's own page is read, never Google's.
    if (url?.startsWith(`${WEB}/`) && (await browser.page(tab.id, 'look').catch(() => null))?.text.includes('Done — back to the app')) break;
    if (i > 600) throw new ApiError('Signing in took too long. Try again.');
  }
  const { token } = (await post(`${FUNCTIONS}vexaAppSigninClaim`, { data: { id, claimKey } })).result;
  const account = await post(`${SIGN_IN}?key=${API_KEY}`, { token, returnSecureToken: true });
  await keep(account.idToken, account.refreshToken);
  await browser.close(tab.id).catch(() => {});
}

async function idToken(renewed) {
  const account = await browser.account();
  if (!account) throw new SignedOut('Sign in to Vexa first.');
  if (!renewed && Date.now() - account.atMs < FRESH_MS) return account.idToken;
  let next;
  try {
    next = await post(`${TOKENS}?key=${API_KEY}`, { grant_type: 'refresh_token', refresh_token: account.refreshToken });
  } catch (e) {
    // No network, or a busy Google, is not the end of a sign-in; a refused token is.
    throw e.status === 400 ? new SignedOut('Sign in to Vexa again.') : e;
  }
  await keep(next.id_token, next.refresh_token);
  return next.id_token;
}

/** Call one of Vexa's functions as the signed-in person: the same ones the phone app calls. */
export const call = async (name, data, ms) => (await post(FUNCTIONS + name, { data }, { token: await idToken(), ms })).result;

/** The first call after a quiet spell waits for a server to start; this starts it while the user is still talking. */
export const warm = () => void fetch(`${FUNCTIONS}vexaAgentStep`, { method: 'OPTIONS' }).catch(() => {});

// ── Paying comes first ──────────────────────────────────────────────────────

/** What the sign-in says of itself: who they are and, once something was paid, their workspace (`ws`). */
async function me(renewed) {
  const [, claims] = (await idToken(renewed)).split('.');
  return JSON.parse(atob(claims.replace(/-/g, '+').replace(/_/g, '/')));
}

/** Google takes pieces of this size and its multiples. */
const PIECE = 256 * 1024;

/**
 * Upload a copy of a video for her team, which reads it once and deletes it. Its name, for the call that needs it. It goes in
 * small pieces, each confirmed: Google broke off every second request that carried a whole one.
 */
export async function leaveCopy(bytes) {
  const { ws } = await me();
  const token = await idToken();
  const id = crypto.randomUUID();
  const name = `${ws ? `workspaces/${ws}/` : ''}socialUploads/vexa-in-chrome-${id}`;
  // Also when it is a row of pictures: her team looks at the file itself.
  const contentType = 'video/webm';
  const put = async (url, command, headers, body) => {
    const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-Goog-Upload-Command': command, ...headers }, body, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`${res.status}`);
    return res.headers;
  };
  let broke = 0;
  try {
    const begun = await put(`${FILES}?name=${encodeURIComponent(name)}`, 'start', {
      'Content-Type': 'application/json',
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Header-Content-Length': `${bytes.length}`,
      'X-Goog-Upload-Header-Content-Type': contentType,
    }, JSON.stringify({ name, contentType }));
    const url = begun.get('X-Goog-Upload-URL');
    for (let at = 0; at < bytes.length; ) {
      const end = Math.min(at + PIECE, bytes.length);
      try {
        await put(url, end < bytes.length ? 'upload' : 'upload, finalize', { 'X-Goog-Upload-Offset': `${at}` }, bytes.subarray(at, end));
        at = end;
      } catch (e) {
        if (++broke > 5) throw e;
        await sleep(1000);
        const there = await put(url, 'query');
        // The last piece came through, and only its answer was lost.
        if (there.get('X-Goog-Upload-Status') === 'final') break;
        at = Number(there.get('X-Goog-Upload-Size-Received'));
      }
    }
  } catch {
    throw new ApiError('The copy of the video did not get through. Check your connection and try again.');
  }
  return id;
}

/** Look something up as the signed-in person. The database shows everybody their own documents only. */
async function read(how, what) {
  const rows = await post(`https://firestore.googleapis.com/v1/${DATABASE}:${how}`, what, { token: await idToken() });
  // Whole numbers arrive as text.
  const plain = ({ fields = {} }) => Object.fromEntries(Object.entries(fields).map(([key, v]) => [key, 'integerValue' in v ? Number(v.integerValue) : Object.values(v)[0]]));
  return rows.map((row) => row.found ?? row.document).filter(Boolean).map(plain);
}

/** Their workspace with its plan, for `runsUntil` in core.js. Undefined while nothing was paid. */
export async function plan() {
  let { ws, role } = await me();
  if (!ws && role === 'admin') return { house: true }; // Velocity's own desk
  // A workspace opened since the sign-in was last renewed is not in it yet.
  if (!ws) ({ ws } = await me(true));
  if (!ws) return undefined;
  const [found] = await read('batchGet', { documents: [`${DATABASE}/workspaces/${ws}`], mask: { fieldPaths: ['plan', 'suspended', 'creditDays', 'paidUntilMs', 'trialEndsAtMs'] } });
  return found;
}

/** Our prices, which our website keeps, and whether we take cards at all (the switch on our Receiving accounts page). */
const priceList = () => fetch(`${WEB}/vexa/plans`, { cache: 'no-cache' }).then((res) => res.json());
const takesCards = async () => (await read('batchGet', { documents: [`${DATABASE}/config/settlementAccounts`], mask: { fieldPaths: ['cardLive'] } }))[0]?.cardLive;

/** What the card for used-up five hours sells: packs of credits, and what one costs. No packs: only the way to our website. */
export const credits = () =>
  Promise.all([priceList(), takesCards()]).then(([list, live]) => (live && list.credits) || {}, () => ({}));

/**
 * What the card in view.html sells to somebody without a running plan. `had` is the plan that ran out, if there was one.
 * With no plans in it the card only leads to our website.
 */
export async function offer(had) {
  const { email, email_verified: proved, user_id: uid } = await me();
  const mine = { fieldFilter: { field: { fieldPath: 'uid' }, op: 'EQUAL', value: { stringValue: uid } } };
  const [list, { raised }, paid, live] = await Promise.all([
    priceList(),
    call('studioPriceClock', {}),
    read('runQuery', { structuredQuery: { from: [{ collectionId: 'studioPayments' }], select: { fields: [{ fieldPath: 'status' }, { fieldPath: 'wid' }] }, where: mine } }),
    takesCards(),
  ]).catch(() => [{}, {}, [], false]);
  // Only while we take cards, and a first plan only to a proved address, as `studioCardCheckout` has it.
  const plans = (live && (had || proved) && (raised ? list.raised : list.today)) || [];
  return {
    email,
    plans,
    pick: plans.some(({ id }) => id === had?.plan) ? had.plan : 'all',
    // One day of it for a dollar is what a workspace may start on, not what it goes on with.
    day: had ? 0 : list.day,
    site: `${WEB}${had ? '/dashboard/social/billing' : '/studio/start'}`,
    /** A bank transfer nobody has looked at yet. */
    checking: paid.some(({ status }) => status === 'pending'),
    /** Paid and approved, but never back on our website, which opens the workspace. */
    arrived: !had && paid.some(({ status, wid }) => status === 'approved' && !wid),
  };
}

/** The address of Stripe's page for this choice. The server works out the price, and where the page leads back to. */
export async function checkout(choice) {
  const { ws } = await me();
  const { url } = await call('studioCardCheckout', { ...choice, where: ws ? 'billing' : 'start' });
  // It comes from our own server. Still, nothing but Stripe's page may ask for a card.
  if (!url.startsWith('https://checkout.stripe.com/')) throw new ApiError('The card page did not open. Try again, or pay on our website.');
  return url;
}

let followed;
/**
 * Open the page where they pay, or ours where a workspace is opened, and wait there until `running` says yes. Of that tab
 * only the address is looked at, never what is on it. The tab when it did, null when a newer press took over.
 */
export async function follow(url, running) {
  const tab = (followed = await browser.open(url));
  for (let looks = 0; followed === tab; await sleep(1500)) {
    const at = await browser.tab(tab.id).then((now) => now.url ?? '', () => null);
    if (at?.startsWith(`${WEB}/`) && at.includes('paid=cancelled')) throw new ApiError('Nothing was charged. Choose again when you are ready.');
    // Still on Stripe's page, or on their bank's.
    if (at !== null && !at.startsWith(`${WEB}/`)) continue;
    if (await running()) return tab;
    if (++looks > (at === null ? 4 : 40)) {
      throw new ApiError(at === null ? 'The page was closed. If you did pay, open me again in a minute.' : 'Your payment is not here yet. Look at the page I opened, then open me again.');
    }
  }
  return null;
}
