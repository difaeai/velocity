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
const WEB = 'https://velocityrides.app';
/** Google's tokens last an hour. */
const FRESH_MS = 55 * 60_000;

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
  throw Object.assign(new ApiError(said && !/^[A-Z_ :]+$/.test(said) ? said : 'Vexa did not answer. Try again in a minute.'), { status: res.status });
}

const keep = (idToken, refreshToken) => browser.keep({ idToken, refreshToken, atMs: Date.now() });

export const signedIn = async () => Boolean(await browser.account());

/** Open Vexa's sign-in page in a tab, wait for the person to finish there, and collect the sign-in once. */
export async function signIn() {
  const { id, claimKey } = (await post(`${FUNCTIONS}vexaAppSigninStart`, { data: {} })).result;
  const tab = await browser.open(`${WEB}/studio/app-signin?s=${encodeURIComponent(id)}`);
  for (let i = 0; ; i++) {
    await new Promise((r) => setTimeout(r, 1000));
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

async function idToken() {
  const account = await browser.account();
  if (!account) throw new SignedOut('Sign in to Vexa first.');
  if (Date.now() - account.atMs < FRESH_MS) return account.idToken;
  let next;
  try {
    next = await post(`${TOKENS}?key=${API_KEY}`, { grant_type: 'refresh_token', refresh_token: account.refreshToken });
  } catch (e) {
    // No network is not the end of a sign-in; a refused token is.
    throw navigator.onLine ? new SignedOut('Sign in to Vexa again.') : e;
  }
  await keep(next.id_token, next.refresh_token);
  return next.id_token;
}

/** Call one of Vexa's functions as the signed-in person: the same ones the phone app calls. */
export const call = async (name, data, ms) => (await post(FUNCTIONS + name, { data }, { token: await idToken(), ms })).result;

/** The first call after a quiet spell waits for a server to start; this starts it while the user is still talking. */
export const warm = () => void fetch(`${FUNCTIONS}vexaAgentStep`, { method: 'OPTIONS' }).catch(() => {});
