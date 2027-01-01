/**
 * Vexa's real back end, reached without a single library.
 *
 * A Firebase callable is a POST carrying an ID token; an ID token is a POST to
 * Google's sign-in endpoint; a Firestore document is a GET and a query is a
 * POST. Written out, all of it fits in this file — so the app carries neither
 * the Firebase nor the Stripe SDK, nothing native has to be rebuilt to change
 * any of it, and Metro has nothing new to resolve.
 *
 * It is the same project, the same accounts and the same documents as the web
 * console: an account made here signs in there, and a payment made here shows
 * up on that Billing page. The security rules are what guard every read below,
 * exactly as they guard the console.
 */

/** Velocity's public web config (the site's `lib/config.ts`). A web API key is not a secret — the rules are the guard. */
const API_KEY = 'AIzaSyCymN-ML5eHNVrI7fGbLD9QSAzeWyJZyII';
const PROJECT = 'velocity-fe379';
/** Must match the backend's region (`FUNCTIONS_REGION`). */
const REGION = 'asia-south1';
const DOCS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

export type Account = {
  uid: string;
  email: string;
  idToken: string;
  refreshToken: string;
  /** Proved by the 6-digit code; the backend will not park a plan without it. */
  emailVerified: boolean;
  /** The workspace this account owns (the `ws` claim), once sign-up has opened one. */
  wid: string | null;
  atMs: number;
};

/** A refusal with the words to put on the screen. */
export class ApiError extends Error {
  /**
   * The request never reached Google, so nothing at all is known about the
   * account. A caller that would otherwise treat a refusal as "this token is
   * dead" has to tell the two apart — `session.ts` does.
   */
  offline = false;
}

const TIMEOUT_MS = 25_000;

async function send(url: string, init: RequestInit, timeout = TIMEOUT_MS): Promise<Record<string, unknown>> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeout);
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: stop.signal });
  } catch {
    const dead = new ApiError('No answer from the network. Check your connection and try again.');
    dead.offline = true;
    throw dead;
  } finally {
    clearTimeout(timer);
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(said(json));
  return json;
}

const post = (url: string, body: unknown, token?: string, timeout?: number) =>
  send(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  }, timeout);

/** What went wrong, in words a customer can act on. */
function said(json: Record<string, unknown>): string {
  const error = json.error as { message?: unknown } | undefined;
  const raw = typeof error?.message === 'string' ? error.message : '';
  const known: Record<string, string> = {
    INVALID_LOGIN_CREDENTIALS: 'That email and password do not match an account.',
    EMAIL_NOT_FOUND: 'There is no account with that email.',
    INVALID_PASSWORD: 'That password is wrong.',
    INVALID_EMAIL: 'That does not look like an email address.',
    MISSING_PASSWORD: 'Put in your password.',
    EMAIL_EXISTS: 'That email already has an account — sign in instead.',
    WEAK_PASSWORD: 'Use at least 6 characters for the password.',
    USER_DISABLED: 'That account has been turned off. Email business@velocityrides.app.',
    TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many tries. Wait a few minutes and try again.',
    PERMISSION_DENIED: 'Your account cannot see that.',
  };
  // A callable's own message is already written for the customer; Google's codes are not.
  return known[raw.split(' : ')[0].split(' ')[0]] ?? raw ?? 'That did not work.';
}

/* ───────────────────────────── who you are ───────────────────────────── */

/**
 * The workspace and the verified flag are claims on the token. They are asked
 * for rather than unpacked from it: a JWT payload is base64url, and whether
 * this engine has `atob` is not a thing to bet a sign-in on. `customAttributes`
 * is where a custom claim like `ws` comes back.
 */
async function claims(idToken: string): Promise<{ wid: string | null; emailVerified: boolean; uid: string; email: string }> {
  try {
    const json = await post(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${API_KEY}`, { idToken });
    const user = ((json.users as Array<Record<string, unknown>> | undefined) ?? [])[0] ?? {};
    const extra = typeof user.customAttributes === 'string' ? (JSON.parse(user.customAttributes) as { ws?: unknown }) : {};
    return {
      wid: typeof extra.ws === 'string' && extra.ws ? extra.ws : null,
      emailVerified: user.emailVerified === true,
      // Only a custom-token sign-in needs these: it answers with tokens and
      // nothing else, so who it signed in has to be looked up.
      uid: typeof user.localId === 'string' ? user.localId : '',
      email: typeof user.email === 'string' ? user.email : '',
    };
  } catch {
    // Signed in but we could not read the claims: treat it as a new account
    // with nothing opened yet, which is the safe way round.
    return { wid: null, emailVerified: false, uid: '', email: '' };
  }
}

const account = async (json: Record<string, unknown>, email: string): Promise<Account> => {
  const idToken = typeof json.idToken === 'string' ? json.idToken : '';
  if (!idToken) throw new ApiError('Signing in did not work. Try again.');
  const read = await claims(idToken);
  // A custom token answers with tokens alone, so the uid comes from the lookup.
  const uid = (typeof json.localId === 'string' ? json.localId : '') || read.uid;
  if (!uid) throw new ApiError('Signing in did not work. Try again.');
  return {
    uid,
    email: (typeof json.email === 'string' ? json.email : email) || read.email,
    idToken,
    refreshToken: typeof json.refreshToken === 'string' ? json.refreshToken : '',
    atMs: Date.now(),
    wid: read.wid,
    emailVerified: read.emailVerified,
  };
};

/** Sign in with the same email and password as the web console. */
export async function signIn(email: string, password: string): Promise<Account> {
  const json = await post(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    email: email.trim(),
    password,
    returnSecureToken: true,
  });
  return await account(json, email.trim());
}

/** A new Vexa account. The same account the web console would have made. */
export async function signUp(email: string, password: string): Promise<Account> {
  const json = await post(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`, {
    email: email.trim(),
    password,
    returnSecureToken: true,
  });
  return await account(json, email.trim());
}

/* ───────────────────────────── signing in with Google ───────────────────────────── */

/**
 * Vexa's front door is Google only, and the app has no password to offer.
 *
 * Google's own sign-in on a phone would want OAuth client ids for this bundle
 * id, added to the Cloud project whose consent screen Google has just verified
 * — and their approval mail says any change to that screen needs a fresh
 * verification. So the browser does the sign-in that is already verified, and
 * hands the result back here.
 *
 * Two calls, and the order is the security:
 *   `appSigninStart` answers with an `id` and a `claimKey` **over HTTPS, to
 *   this app**. Only the `id` then travels through the browser and the
 *   `vexa://` link. Another app answering that scheme learns the id and
 *   nothing else, and the id alone redeems nothing.
 */
export async function appSigninStart(): Promise<{ id: string; claimKey: string }> {
  const json = await post(`https://${REGION}-${PROJECT}.cloudfunctions.net/vexaAppSigninStart`, { data: {} });
  const out = json.result as { id?: unknown; claimKey?: unknown };
  if (typeof out?.id !== 'string' || typeof out?.claimKey !== 'string') {
    throw new ApiError('Could not start the sign-in. Try again.');
  }
  return { id: out.id, claimKey: out.claimKey };
}

/** Back from the browser: trade the pair for a session. Works once. */
export async function appSigninClaim(id: string, claimKey: string): Promise<Account> {
  const json = await post(`https://${REGION}-${PROJECT}.cloudfunctions.net/vexaAppSigninClaim`, {
    data: { id, claimKey },
  });
  const token = (json.result as { token?: unknown })?.token;
  if (typeof token !== 'string') throw new ApiError('That sign-in has expired. Try again.');
  const signed = await post(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${API_KEY}`, {
    token,
    returnSecureToken: true,
  });
  return await account(signed, '');
}

/** Where the browser does its half. The app opens this and waits for `vexa://auth`. */
export const appSigninUrl = (id: string) => `https://velocityrides.app/studio/app-signin?s=${encodeURIComponent(id)}`;

/**
 * A fresh token for the same account. Needed three times: when the hour runs
 * out, after the email is verified, and after sign-up opens a workspace —
 * `emailVerified` and `ws` are claims, and a claim just set is not in the token
 * already in hand.
 */
export async function refresh(a: Account): Promise<Account> {
  if (!a.refreshToken) throw new ApiError('Sign in again to carry on.');
  const json = await post(`https://securetoken.googleapis.com/v1/token?key=${API_KEY}`, {
    grant_type: 'refresh_token',
    refresh_token: a.refreshToken,
  });
  const idToken = typeof json.id_token === 'string' ? json.id_token : '';
  if (!idToken) throw new ApiError('Sign in again to carry on.');
  const read = await claims(idToken);
  return {
    ...a,
    idToken,
    refreshToken: typeof json.refresh_token === 'string' ? json.refresh_token : a.refreshToken,
    atMs: Date.now(),
    wid: read.wid,
    emailVerified: read.emailVerified,
    // The lookup answers with blanks when it is the one call that failed, and a
    // session with no uid reads nothing. Who this is was already known.
    uid: read.uid || a.uid,
    email: read.email || a.email,
  };
}

/** An ID token is good for an hour. */
export const tokenStale = (a: Account) => Date.now() - a.atMs > 55 * 60_000;

/**
 * The same account, with a token good for the next hour. The new values are
 * copied **into** the object the caller holds — which is the one `store.ts`
 * holds — so one exchange an hour serves every call. Returning a copy instead
 * left `atMs` stale, so every single call after the first hour paid for its own
 * refresh, and on a slow connection that reads as the session having ended.
 */
async function fresh(a: Account): Promise<Account> {
  if (!tokenStale(a)) return a;
  Object.assign(a, await refresh(a));
  return a;
}

/** Call one of Velocity's callables as the signed-in customer. */
export async function call<T>(name: string, data: unknown, a: Account): Promise<T> {
  const signed = await fresh(a);
  const timeout = name === 'vexaDraftFromChat' ? 915_000 : name === 'boosterSearch' ? 555_000 : name === 'vexaViralSubmit' ? 310_000 : name === 'vexaViralReview' ? 545_000 : name === 'vexaMeetingReply' || name === 'vexaChatSend' || name === 'studioDeleteAccount' ? 135_000 : TIMEOUT_MS;
  const json = await post(`https://${REGION}-${PROJECT}.cloudfunctions.net/${name}`, { data }, signed.idToken, timeout);
  return json.result as T;
}

/* ───────────────────────────── files ───────────────────────────── */

/** The same bucket the console uploads to (`lib/config.ts`). */
const BUCKET = 'velocity-fe379.firebasestorage.app';

/**
 * Put one file in the bucket, straight from the phone.
 *
 * Storage's REST upload is a POST with the object's path as `name` and the
 * bytes as the body — no SDK, nothing native, and `storage.rules` is the guard
 * exactly as it is for the console. The file is read off the device as a blob
 * first: a `file://` URI is not bytes, and React Native's own fetch is what
 * turns one into them.
 */
export async function uploadFile(
  params: { storagePath: string; uri: string; contentType: string },
  a: Account,
): Promise<string> {
  const signed = await fresh(a);
  const read = await fetch(params.uri).catch(() => {
    throw new ApiError('That file could not be read from your phone.');
  });
  if (!read.ok) throw new ApiError('That file could not be read from your phone.');
  const body = await read.blob();
  // 100 MB is well past anything this app sends; a bigger one is a mistake the
  // rules would refuse with a message nobody could read.
  if (body.size > 100 * 1024 * 1024) throw new ApiError('That file is too big. Pick a shorter one.');

  const url =
    `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o?uploadType=media&name=` +
    encodeURIComponent(params.storagePath);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': params.contentType, Authorization: `Bearer ${signed.idToken}` },
    body,
  }).catch(() => {
    throw new ApiError('The upload did not go through. Check your connection and try again.');
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    throw new ApiError(said(json) || 'The upload was refused.');
  }
  return params.storagePath;
}

/** Remove one of our own files. The rules allow it for the workspace that owns the folder. */
export async function deleteFile(storagePath: string, a: Account): Promise<void> {
  const signed = await fresh(a);
  const url = `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(storagePath)}`;
  const res = await fetch(url, { method: 'DELETE', headers: { Authorization: `Bearer ${signed.idToken}` } }).catch(() => {
    throw new ApiError('That file could not be removed. Try again.');
  });
  // Already gone is the state that was asked for.
  if (!res.ok && res.status !== 404) throw new ApiError('That file could not be removed.');
}

/* ───────────────────────────── what is written down ───────────────────────────── */

/** Firestore's typed JSON, turned back into the value it came from. */
function value(v: Record<string, unknown>): unknown {
  if ('nullValue' in v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('timestampValue' in v) return new Date(String(v.timestampValue)).getTime();
  if ('mapValue' in v) return fields((v.mapValue as { fields?: Record<string, Record<string, unknown>> }).fields);
  if ('arrayValue' in v) {
    const list = (v.arrayValue as { values?: Record<string, unknown>[] }).values ?? [];
    return list.map(value);
  }
  return null;
}

const fields = (f?: Record<string, Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(f ?? {}).map(([k, v]) => [k, value(v)]));

/** One document, or null when it does not exist. The rules decide what may be read. */
export async function getDoc<T>(path: string, a: Account): Promise<T | null> {
  try {
    const json = await send(`${DOCS}/${path}`, { headers: { Authorization: `Bearer ${a.idToken}` } });
    return fields(json.fields as Record<string, Record<string, unknown>>) as T;
  } catch (e) {
    // A document that is not there is an answer, not a failure.
    if (e instanceof ApiError && /not found|NOT_FOUND/i.test(e.message)) return null;
    throw e;
  }
}

/**
 * A collection, filtered on one field and newest first. Enough for every list
 * this app shows, and nothing more: a query builder is a library, and we are
 * not writing one.
 */
export async function queryDocs<T>(
  collection: string,
  where: { field: string; value: string } | null,
  a: Account,
  opts: { orderBy?: string; limit?: number } = {},
): Promise<Array<T & { docId: string }>> {
  const parts = collection.split('/');
  const collectionId = parts.pop()!;
  const parent = parts.length ? '/' + parts.map(encodeURIComponent).join('/') : '';
  const signed = await fresh(a);
  const json = await post(
    `${DOCS}${parent}:runQuery`,
    {
      structuredQuery: {
        from: [{ collectionId }],
        ...(where ? { where: {
          fieldFilter: { field: { fieldPath: where.field }, op: 'EQUAL', value: { stringValue: where.value } },
        } } : {}),
        ...(opts.orderBy ? { orderBy: [{ field: { fieldPath: opts.orderBy }, direction: 'DESCENDING' }] } : {}),
        limit: opts.limit ?? 50,
      },
    },
    signed.idToken,
  );
  const rows = (json as unknown as Array<{ document?: { name?: string; fields?: Record<string, Record<string, unknown>> } }>) ?? [];
  return rows
    .filter((r) => r.document)
    .map((r) => ({
      ...(fields(r.document!.fields) as T),
      docId: String(r.document!.name).split('/').pop() as string,
    }));
}
