import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { initializeSslPinning } from 'react-native-ssl-public-key-pinning';
import { signInWithCustomToken } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { doc, getDocFromServer } from 'firebase/firestore';
import { auth, db, emulatorHost, functions } from '../firebase';
import { firebaseConfig, FUNCTIONS_REGION } from '../config';

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const vault =
  Platform.OS === 'web'
    ? AsyncStorage
    : {
        getItem: (key: string) => SecureStore.getItemAsync(key, options),
        setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value, options),
        removeItem: (key: string) => SecureStore.deleteItemAsync(key, options),
      };
const namespace = emulatorHost ? 'velocity.demo.pin' : 'velocity.pin';
const SESSION = namespace + '.session';
const DEVICE = namespace + '.device';
const INSTALL = namespace + '.installed';
let devicePromise: Promise<string> | undefined;
async function readDevice() {
  // Keychain can survive uninstall on iOS. The installation marker cannot.
  const marker = await AsyncStorage.getItem(INSTALL);
  const id = marker && (await vault.getItem(DEVICE));
  if (id) return id;
  const created = Crypto.randomUUID();
  await vault.removeItem(SESSION);
  await vault.setItem(DEVICE, created);
  await AsyncStorage.setItem(INSTALL, '1');
  return created;
}
const deviceId = () =>
  (devicePromise ??= readDevice().catch((e) => {
    devicePromise = undefined;
    throw e;
  }));

let pinning: Promise<void> | undefined;
function secureTransport() {
  if (Platform.OS === 'web') return Promise.resolve();
  // SPKI SHA-256 of the GTS R1-R4 roots, covering Google's alternate chains.
  const pins = {
    publicKeyHashes: [
      'hxqRlPTu1bMS/0DITB1SSu0vd4u/8l8TjPgfaAp63Gc=',
      'Vfd95BwDeSQo+NUYxVEEIlvkOlWY2SalKK1lPhzOx78=',
      'QXnt2YHvdHR3tJYmQIr0Paosp6t/nggsEGD4QJZ3Q0g=',
      'mEflZT5enoR1FuXLgYYGqnVEoZvmf9c2bVBpiOjYQ0c=',
    ],
  };
  return (pinning ??= initializeSslPinning({
    [FUNCTIONS_REGION + '-' + firebaseConfig.projectId + '.cloudfunctions.net']: pins,
    'identitytoolkit.googleapis.com': pins,
    'securetoken.googleapis.com': pins,
  }).catch((e) => {
    pinning = undefined;
    throw e;
  }));
}

async function invoke<R>(name: string, data: Record<string, unknown>) {
  await secureTransport();
  return (await httpsCallable<Record<string, unknown>, R>(functions, name)(data)).data;
}
async function request<R>(name: string, phone: string, data: Record<string, unknown> = {}) {
  return invoke<R>(name, {
    phone,
    deviceId: await deviceId(),
    deviceName: [Device.modelName ?? Platform.OS, Device.osName, Device.osVersion]
      .filter(Boolean)
      .join(' ')
      .slice(0, 120),
    ...data,
  });
}
type AuthMethod = 'auto' | 'pin' | 'otp';
type Challenge = { next: 'otp'; challengeId: string; channel: 'sms' | 'native_sms' | 'whatsapp' };
type StartResult = Challenge | { next: 'pin' } | { next: 'choice' };
type Proof = { next: 'create'; setupToken: string } | { next: 'pin' } | { next: 'signed_in' };
type SessionResponse = Session & { next: 'session' };
type Session = { uid: string; refreshToken: string; accessUntil: number; customToken: string };
let lastWarm = 0;
export function warmPinStart() {
  if (Date.now() - lastWarm < 300_000) return;
  lastWarm = Date.now();
  void invoke('startPhonePin', { warm: true }).catch(() => {});
}
export const startPin = (
  phone: string,
  reset: boolean,
  preferSms: boolean,
  method: AuthMethod = 'auto',
) => request<StartResult>('startPhonePin', phone, { reset, preferSms, method });

// Serialize updates to the rotating refresh credential, including logout.
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(operation: () => Promise<T>) {
  const task = queue.then(operation, operation);
  queue = task.catch(() => {});
  return task;
}
async function acceptSession(result: Session) {
  const { customToken, ...stored } = result;
  await vault.setItem(SESSION, JSON.stringify(stored));
  await signInWithCustomToken(auth, customToken);
}
export async function verifyPinOtp(
  phone: string,
  challengeId: string,
  proof: { code: string } | { nativeToken: string },
): Promise<Proof> {
  const result = await request<Proof | SessionResponse>('verifyPhonePinOtp', phone, {
    challengeId,
    ...proof,
  });
  if (result.next === 'session') {
    await serialized(() => acceptSession(result));
    return { next: 'signed_in' };
  }
  return result;
}
export function submitPin(phone: string, pin: string, setupToken?: string) {
  return serialized(async () => {
    const result = setupToken
      ? await request<Session>('setPhonePin', phone, { pin, setupToken })
      : await request<Session>('loginPhonePin', phone, { pin });
    await acceptSession(result);
  });
}

let legacyCheck: { uid: string; until: number } | undefined;
export function renewPinSession() {
  return serialized(async () => {
    const user = auth.currentUser;
    if (!user) return;
    const device = await deviceId();
    const raw = await vault.getItem(SESSION);
    if (!raw) {
      if (legacyCheck?.uid === user.uid && legacyCheck.until > Date.now()) return;
      if ((await user.getIdTokenResult()).claims.pinFamily) {
        await auth.signOut();
        return;
      }
      // Older builds persisted only the Firebase session. Once this account
      // enrolls elsewhere the rules retire that session too.
      try {
        await getDocFromServer(doc(db, 'users', user.uid));
        legacyCheck = { uid: user.uid, until: Date.now() + 900_000 };
      } catch (e) {
        if ((e as { code?: string }).code === 'permission-denied') await auth.signOut();
        else throw e;
      }
      return;
    }
    const saved = JSON.parse(raw) as Omit<Session, 'customToken'>;
    if (saved.uid !== user.uid) {
      await vault.removeItem(SESSION);
      await auth.signOut();
      return;
    }
    const claims = (await user.getIdTokenResult()).claims;
    if (claims.pinUntil === saved.accessUntil && saved.accessUntil > Date.now() + 120_000) return;
    try {
      await acceptSession(
        await invoke<Session>('rotatePinSession', {
          refreshToken: saved.refreshToken,
          deviceId: device,
        }),
      );
    } catch (e) {
      if ((e as { code?: string }).code !== 'functions/unauthenticated') throw e;
      await vault.removeItem(SESSION);
      await auth.signOut();
    }
  });
}

export function closePinSession(all = false) {
  const close = () =>
    serialized(async () => {
      if (auth.currentUser && (all || (await vault.getItem(SESSION)))) {
        await invoke('endPinSession', { all }).catch((error) => {
          const code = (error as { code?: string }).code;
          if (
            all ||
            !['functions/unauthenticated', 'auth/user-token-expired', 'auth/user-disabled'].includes(
              code ?? '',
            )
          )
            throw error;
        });
      }
      await vault.removeItem(SESSION);
      legacyCheck = undefined;
      await auth.signOut();
    });
  return all ? renewPinSession().then(close) : close();
}
