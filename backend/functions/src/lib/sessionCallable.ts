import {
  onCall as firebaseOnCall,
  type CallableOptions,
  type CallableRequest,
  type CallableResponse,
} from 'firebase-functions/v2/https';
import { db } from './firebase';

export * from 'firebase-functions/v2/https';

// Apply the same device-session boundary to every business callable, including
// handlers that inspect req.auth directly and endpoints with optional sign-in.
export const allowAppSession: NonNullable<CallableOptions['authPolicy']> = async (identity) => {
  if (!identity) return true;
  const { uid, token } = identity;
  if (token.firebase?.sign_in_provider === 'phone') return false;
  const account = db.collection('pinAccounts').doc(uid);
  if (!token.pinFamily) return !(await account.get()).exists;
  if (
    typeof token.pinDevice !== 'string' ||
    typeof token.pinUntil !== 'number' ||
    token.pinUntil <= Date.now()
  )
    return false;
  const [profile, device] = await db.getAll(account, account.collection('devices').doc(token.pinDevice));
  return (
    profile.exists && profile.get('epoch') === token.pinEpoch && device.get('family') === token.pinFamily
  );
};

type Handler<T, R, S> = (request: CallableRequest<T>, response?: CallableResponse<S>) => R;
export const onCall: typeof firebaseOnCall = <T, R, S>(
  options: CallableOptions<T> | Handler<T, R, S>,
  handler?: Handler<T, R, S>,
) => {
  if (typeof options === 'function') return firebaseOnCall({ authPolicy: allowAppSession }, options);
  return firebaseOnCall({ ...options, authPolicy: allowAppSession }, handler!);
};
