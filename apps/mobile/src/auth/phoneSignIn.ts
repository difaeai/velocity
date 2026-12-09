/** Native SMS fallback. Phone proof advances the PIN flow on the server. */
import {
  connectAuthEmulator, getAuth as getNativeAuth, onAuthStateChanged as onNativeAuthStateChanged,
  signInWithPhoneNumber as nativeSignInWithPhoneNumber, signOut as nativeSignOut,
  type User as NativeUser,
} from '@react-native-firebase/auth';
import { closePinSession } from './pinClient';
import { clearResourceCache } from '../lib/cachedResource';
import { emulatorHost } from '../firebase';

export interface PhoneVerification {
  cancel(): void;
  confirm(code: string): Promise<void>;
}

export async function startSmsVerification(
  e164: string,
  onAutoVerified: (error?: unknown) => void,
  acceptProof: (user: NativeUser) => Promise<void>,
): Promise<PhoneVerification> {
  const nativeAuth = getNativeAuth();
  if (emulatorHost) connectAuthEmulator(nativeAuth, `http://${emulatorHost}:9099`, { disableWarnings: true });
  await nativeSignOut(nativeAuth).catch(() => {});

  // Android's automatic verification and manual confirm can complete together.
  // Only one may consume the server's single-use challenge.
  let bridged = false;
  // The in-flight auto-verification bridge, so a `confirm()` that arrives while
  // it is still running can wait for its result instead of racing it.
  let bridgeInFlight: Promise<void> | null = null;
  let unsubscribe: (() => void) | null = null;

  const cancel = () => {
    unsubscribe?.();
    unsubscribe = null;
  };

  // Instant verification: on many Android devices the native SDK reads the SMS and
  // signs in by itself, so nothing ever calls confirm(). Watching native auth state
  // is the only way to notice — and the watcher goes up *before* the request, since
  // on a fast device the sign-in can land before the send even resolves.
  // The immediate null from the signOut above is ignored by the guard.
  unsubscribe = onNativeAuthStateChanged(nativeAuth, (user) => {
    if (!user || bridged) return;
    bridged = true;
    cancel();
    bridgeInFlight = acceptProof(user).then(
      () => onAutoVerified?.(),
      (e) => {
        // Let the user fall back to typing the code.
        bridged = false;
        bridgeInFlight = null;
        onAutoVerified?.(e);
      },
    );
  });

  let confirmation: Awaited<ReturnType<typeof nativeSignInWithPhoneNumber>>;
  try {
    confirmation = await nativeSignInWithPhoneNumber(nativeAuth, e164);
  } catch (e) {
    // Never leave a listener behind on a send that failed.
    cancel();
    throw e;
  }

  return {
    cancel,
    async confirm(code: string) {
      // Auto-verification already consumed this verification, so Firebase has
      // nothing left to check the code against: calling confirm() now rejects
      // with auth/session-expired, which the screen renders as "that code has
      // expired" — to a user who just typed the correct code and is, or is about
      // to be, signed in. Wait for the bridge that is already running instead.
      // This check has to happen BEFORE confirm(), not after it; after is too
      // late, the throw has already happened.
      if (bridged) {
        if (bridgeInFlight) await bridgeInFlight;
        return;
      }

      // Claim ownership before the native sign-in lands. confirm() itself moves
      // native auth state, which wakes the watcher above — and without this it
      // would start a second, competing bridge for the same session.
      bridged = true;
      cancel();
      try {
        // Android may already have verified the code while the screen was open.
        const verified = nativeAuth.currentUser;
        if (verified) {
          await acceptProof(verified);
          return;
        }

        const credential = await confirmation.confirm(code);
        const user = credential?.user ?? nativeAuth.currentUser;
        if (!user) throw new Error('Verification did not return a user.');
        await acceptProof(user);
      } catch (e) {
        // Leave the door open for a retry rather than stranding a verified user.
        bridged = false;
        throw e;
      }
    },
  };
}

export async function signOutPhoneSession(all = false): Promise<void> {
  await nativeSignOut(getNativeAuth()).catch(() => {});
  await closePinSession(all);
  await clearResourceCache();
}
