/**
 * Staying signed in between launches.
 *
 * `store.ts` lives in memory, so until now every launch started at the sign-in
 * screen — the account was real, the session was not. Only the refresh token is
 * kept here, and only it has to be: Google trades one for a fresh hour-long ID
 * token (`refresh()` in `api.ts`), so the next launch carries on as the same
 * customer without this app ever holding a password.
 *
 * Logging out deletes the file, and so does a refusal from Google — a revoked
 * token, a changed password. A phone that is merely offline keeps it: being on
 * a plane is not a reason to be signed out.
 *
 * shortcut: the token sits in this app's private document directory in plain
 * text, which is what the Firebase JS SDK itself does with AsyncStorage. Move
 * it to expo-secure-store (Keychain / Keystore) the next time this app needs a
 * native rebuild for something else anyway.
 */
import { File, Paths } from 'expo-file-system';

import { ApiError, refresh, type Account } from './api';

/** The least that buys back a session. No ID token: an hour old, it is waste. */
type Kept = { uid: string; email: string; refreshToken: string };

const file = () => new File(Paths.document, 'vexa-session.json');

/** Remember this account, so the next launch does not ask again. */
export function keepSession(a: Account): void {
  if (!a.refreshToken) return;
  try {
    const f = file();
    if (f.exists) f.delete();
    f.create();
    f.write(JSON.stringify({ uid: a.uid, email: a.email, refreshToken: a.refreshToken } satisfies Kept));
  } catch {
    // A phone that cannot write this still signs in — it just asks again next time.
  }
}

/** Nobody is signed in on this phone any more. */
export function forgetSession(): void {
  try {
    const f = file();
    if (f.exists) f.delete();
  } catch {
    // Already gone is the state that was asked for.
  }
}

/** Whether the last launch left somebody signed in, without asking the network. */
export function hasSession(): boolean {
  try {
    return file().exists;
  } catch {
    return false;
  }
}

/**
 * The account this phone left off with, or null. One network call: the token
 * exchange. The caller hydrates from it exactly as a fresh sign-in would.
 */
export async function resumeSession(): Promise<Account | null> {
  let kept: Kept | null = null;
  try {
    const f = file();
    if (!f.exists) return null;
    kept = JSON.parse(f.textSync()) as Kept;
  } catch {
    forgetSession(); // unreadable; it will never be readable
    return null;
  }
  if (!kept?.refreshToken) return null;
  try {
    return await refresh({
      uid: kept.uid,
      email: kept.email,
      idToken: '',
      refreshToken: kept.refreshToken,
      emailVerified: false,
      wid: null,
      atMs: 0,
    });
  } catch (e) {
    // A refusal means this token is dead and the sign-in screen is the answer.
    // No network means try again later, with the token still in hand.
    if (!(e instanceof ApiError && e.offline)) forgetSession();
    return null;
  }
}
