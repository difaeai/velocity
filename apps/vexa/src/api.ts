/**
 * The two calls that make a payment real, and no SDK to make them with.
 *
 * A Firebase callable is a POST carrying an ID token, and an ID token is a POST
 * to Google's own sign-in endpoint. Written out, both fit in this file — so the
 * app carries neither the Firebase nor the Stripe library, nothing native has
 * to be rebuilt to change any of it, and Metro has nothing to resolve.
 *
 * The account is the same one as the web console (`/studio/login`): the email
 * and password a customer already has. Its token lives in memory for the hour
 * Google gives it and is never written to disk.
 */

/** Velocity's public web config (the site's `lib/config.ts`). A web API key is not a secret — the rules are the guard. */
const API_KEY = 'AIzaSyCymN-ML5eHNVrI7fGbLD9QSAzeWyJZyII';
const PROJECT = 'velocity-fe379';
/** Must match the backend's region (`FUNCTIONS_REGION`). */
const REGION = 'asia-south1';

export type Account = { uid: string; email: string; idToken: string; refreshToken: string; atMs: number };

/** A refusal with the words to put on the screen. */
export class ApiError extends Error {}

const TIMEOUT_MS = 25_000;

/** fetch with a deadline: a gateway that has stopped answering is an error, not a spinner. */
async function post(url: string, body: unknown, token?: string): Promise<Record<string, unknown>> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal: stop.signal,
    });
  } catch {
    throw new ApiError('No answer from the network. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(said(json));
  return json;
}

/** What went wrong, in words a customer can act on. */
function said(json: Record<string, unknown>): string {
  const error = json.error as { message?: unknown } | undefined;
  const raw = typeof error?.message === 'string' ? error.message : '';
  const known: Record<string, string> = {
    INVALID_LOGIN_CREDENTIALS: 'That email and password do not match an account.',
    EMAIL_NOT_FOUND: 'There is no account with that email.',
    INVALID_PASSWORD: 'That password is wrong.',
    INVALID_EMAIL: 'That does not look like an email address.',
    USER_DISABLED: 'That account has been turned off. Email business@velocityrides.app.',
    TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many tries. Wait a few minutes and try again.',
  };
  // A callable's own message is already written for the customer; Google's codes are not.
  return known[raw.split(' : ')[0]] ?? raw ?? 'That did not work.';
}

/** Sign in with the same email and password as the web console. */
export async function signIn(email: string, password: string): Promise<Account> {
  const json = await post(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    email: email.trim(),
    password,
    returnSecureToken: true,
  });
  const idToken = typeof json.idToken === 'string' ? json.idToken : '';
  const uid = typeof json.localId === 'string' ? json.localId : '';
  if (!idToken || !uid) throw new ApiError('Signing in did not work. Try again.');
  return {
    uid,
    email: typeof json.email === 'string' ? json.email : email.trim(),
    idToken,
    refreshToken: typeof json.refreshToken === 'string' ? json.refreshToken : '',
    atMs: Date.now(),
  };
}

/**
 * A fresh token for the same account. Needed twice: when the hour runs out
 * mid-payment, and after the email is verified — a claim the backend has just
 * set is not in the token already in hand, and the gate reads the token.
 */
export async function refresh(account: Account): Promise<Account> {
  if (!account.refreshToken) throw new ApiError('Sign in again to carry on.');
  const json = await post(`https://securetoken.googleapis.com/v1/token?key=${API_KEY}`, {
    grant_type: 'refresh_token',
    refresh_token: account.refreshToken,
  });
  const idToken = typeof json.id_token === 'string' ? json.id_token : '';
  if (!idToken) throw new ApiError('Sign in again to carry on.');
  return {
    ...account,
    idToken,
    refreshToken: typeof json.refresh_token === 'string' ? json.refresh_token : account.refreshToken,
    atMs: Date.now(),
  };
}

/** Call one of Velocity's callables as the signed-in customer. */
export async function call<T>(name: string, data: unknown, account: Account): Promise<T> {
  const json = await post(`https://${REGION}-${PROJECT}.cloudfunctions.net/${name}`, { data }, account.idToken);
  return json.result as T;
}

/** An ID token is good for an hour; past that the next call would fail as unauthenticated. */
export const tokenStale = (account: Account) => Date.now() - account.atMs > 55 * 60_000;
