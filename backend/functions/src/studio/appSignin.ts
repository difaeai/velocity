/**
 * Hands a sign-in done in the browser to the Vexa phone app.
 *
 * Why this exists: the app signs in with an email and password, and Vexa's web
 * front door stopped offering those on 2026-12-07 — it is Google only now. A
 * customer who signs up on the web has no password at all, so without this the
 * app could not let them in.
 *
 * Why not Google's native sign-in instead: that wants an OAuth client id for
 * each bundle id, added to the Cloud project whose consent screen Google has
 * just verified, and Google's own approval mail says any change to that screen
 * needs a fresh verification request. The browser already does a sign-in that
 * is verified and working. This carries its result back, and the approved
 * screen is never touched. It also keeps the app's rule of reaching the back
 * end "without a single library": no OAuth SDK, no PKCE, no native module.
 *
 * The flow, and where each secret lives:
 *
 *   1. `vexaAppSigninStart` — the app asks, before any browser opens, and gets
 *      back an `id` and a `claimKey`. The claimKey is answered straight to the
 *      app and never goes near the browser.
 *   2. The app opens /studio/app-signin?s=<id>. The person signs in with
 *      Google there, and the page calls `vexaAppSigninAttach` to write whose
 *      sign-in it was. Then the page sends the device to `vexa://auth?s=<id>`.
 *   3. `vexaAppSigninClaim` — the app returns with `id` **and** `claimKey` and
 *      is given a custom token for that uid. The row is deleted in the same
 *      transaction, so it works once.
 *
 * That split is the whole security argument. Another app registering the
 * `vexa://` scheme can intercept step 2 and learn the `id`, which on its own
 * buys nothing: the claimKey it would also need was handed to the real app
 * over HTTPS and never travelled through the browser or the deep link. It is
 * the same reasoning as PKCE, with a secret the server made instead of a hash
 * the device computed — which is what lets the app carry no crypto library.
 *
 * Both unauthenticated calls are rate limited by IP, because a caller at step 1
 * has no account yet and a caller at step 3 is holding the only credential that
 * matters.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';

import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';

import { auth, db } from '../lib/firebase';
import { requireAuth } from '../lib/guards';
import { rateLimit } from '../lib/ratelimit';

/** Top-level, and so denied to every client by the catch-all rule. */
const PATH = 'vexaAppSignins';
/** Long enough to sign in with Google on a phone, short enough to be forgotten. */
const TTL_MS = 10 * 60_000;

const ref = (id: string) => db.doc(`${PATH}/${id}`);
const secret = () => randomBytes(24).toString('base64url');
const fresh = (row: { createdAtMs?: number }) => Date.now() - (row.createdAtMs ?? 0) < TTL_MS;

/** Constant time, so a wrong key cannot be guessed a character at a time. */
function sameKey(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The caller's address, for the rate limit. Unauthenticated callers have nothing else. */
const from = (req: { rawRequest?: { ip?: string } }) => req.rawRequest?.ip ?? 'unknown';

const idSchema = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{32}$/) });
const claimSchema = idSchema.extend({ claimKey: z.string().regex(/^[A-Za-z0-9_-]{32}$/) });

/** 1. The app, before it opens the browser. */
export const vexaAppSigninStart = onCall(async (req) => {
  await rateLimit(from(req), 'vexaAppSigninStart', 20, 3600);
  const id = secret();
  const claimKey = secret();
  await ref(id).set({ claimKey, uid: null, createdAtMs: Date.now() });
  return { id, claimKey };
});

/** 2. The web page, once somebody is signed in on it. */
export const vexaAppSigninAttach = onCall(async (req) => {
  const ctx = requireAuth(req);
  const parsed = idSchema.safeParse(req.data ?? {});
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref(parsed.data.id));
    const row = snap.data() as { uid?: string | null; createdAtMs?: number } | undefined;
    // Gone, stale, or already answered: all of them mean start again in the app.
    if (!row || !fresh(row) || row.uid) {
      throw new HttpsError('not-found', 'That sign-in has expired. Start again in the Vexa app.');
    }
    tx.set(ref(parsed.data.id), { uid: ctx.uid, attachedAtMs: Date.now() }, { merge: true });
  });
  return { ok: true };
});

/** 3. The app, back from the browser, with the key only it was given. */
export const vexaAppSigninClaim = onCall(async (req) => {
  await rateLimit(from(req), 'vexaAppSigninClaim', 20, 3600);
  const parsed = claimSchema.safeParse(req.data ?? {});
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Invalid request.');

  const uid = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref(parsed.data.id));
    const row = snap.data() as { claimKey?: string; uid?: string | null; createdAtMs?: number } | undefined;
    // One sentence for every refusal: which one it was is not the caller's business.
    const no = () => new HttpsError('not-found', 'That sign-in has expired. Start again in the Vexa app.');
    if (!row || !fresh(row) || !row.uid || !row.claimKey) throw no();
    if (!sameKey(row.claimKey, parsed.data.claimKey)) throw no();
    // Deleted here, inside the transaction: the row is good for exactly one app.
    tx.delete(ref(parsed.data.id));
    return row.uid;
  });

  return { token: await auth.createCustomToken(uid) };
});
