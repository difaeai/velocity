import { createHmac } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { z } from 'zod';
import { auth, db, FieldValue, Timestamp } from '../lib/firebase';
import { rateLimit } from '../lib/ratelimit';
import { isWarmPing, warmUp } from '../lib/warmup';
import { notifyUser } from '../lib/fcm';
import { logger } from 'firebase-functions';
import { checkChallenge, CODE_TTL_SEC, generateCode, userForPhone } from './whatsappOtp';
import { checkExchangeable } from './sessionExchange';
import { deliverPinOtp } from './pinDelivery';
import {
  accountRef,
  audit,
  deviceRef,
  digest,
  directoryRef,
  issueSession,
  secret,
  sessionResponse,
} from './pinSession';

const deviceInput = z.object({
  phone: z.string().regex(/^\+923\d{9}$/),
  deviceId: z.string().uuid(),
  deviceName: z.string().trim().min(1).max(120),
});
const startInput = deviceInput.extend({
  reset: z.boolean().default(false),
  preferSms: z.boolean().default(false),
  method: z.enum(['auto', 'pin', 'otp']).optional(),
});
const otpInput = deviceInput.extend({
  challengeId: z.string().regex(/^[a-zA-Z0-9]{20}$/),
  code: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
  nativeToken: z.string().max(8192).optional(),
});
const pinInput = deviceInput.extend({ pin: z.string().regex(/^\d{3}$/) });
const setupInput = pinInput.extend({ setupToken: z.string().regex(/^[a-f0-9]{64}$/) });
const restart = () => new HttpsError('failed-precondition', 'Start again with your mobile number.');
const timestamp = () => FieldValue.serverTimestamp();
const day = 86_400_000;
type VerifiedOtpResult =
  | { next: 'session'; session: ReturnType<typeof issueSession> }
  | { next: 'pin' }
  | { next: 'create'; setupToken: string };

function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success)
    throw new HttpsError('invalid-argument', 'Check the number and digits you entered.');
  return result.data;
}

function keyed(value: string) {
  const pepper = process.env.PHONE_PIN_PEPPER;
  if (!pepper) throw new HttpsError('unavailable', 'Phone sign-in is temporarily unavailable.');
  return createHmac('sha256', pepper).update(value).digest('hex');
}

export function validPin(pin: string, phone: string) {
  return (
    /^\d{3}$/.test(pin) &&
    !/^(\d)\1\1$/.test(pin) &&
    !'0123456789'.includes(pin) &&
    !'9876543210'.includes(pin) &&
    !phone.endsWith(pin)
  );
}

async function throttle(req: CallableRequest, device: string) {
  await Promise.all([
    rateLimit(device, 'phonePinDevice', 80, 900),
    rateLimit(digest(req.rawRequest.ip ?? 'unknown'), 'phonePinIp', 300, 900),
  ]);
}

export const startPhonePin = onCall(async (req) => {
  if (isWarmPing(req.data)) return warmUp();
  const input = parse(startInput, req.data);
  const { phone } = input;
  const device = digest(input.deviceId);
  await throttle(req, device);
  const challenge = db.collection('otpChallenges').doc();
  const code = generateCode();
  const codeHash = keyed('otp:' + challenge.id + ':' + code);
  const dir = directoryRef(phone);
  const limit = db.collection('pinSendLimits').doc(dir.id);
  const next = await db.runTransaction(async (tx) => {
    const [directory, budget] = await tx.getAll(dir, limit);
    const uid = directory.get('uid') as string | undefined;
    // Same reads for a stranger on a new device and an unregistered number.
    const lookup = uid ?? dir.id;
    const [account, trusted] = await tx.getAll(accountRef(lookup), deviceRef(lookup, device));
    const epoch = account.get('epoch') ?? 0;
    const enrolled = Boolean(account.get('pinHash'));
    if (!input.reset && uid && enrolled && input.method === 'auto') return 'choice';
    if (
      !input.reset &&
      uid &&
      enrolled &&
      input.method !== 'otp' &&
      input.method !== 'auto' &&
      trusted.get('epoch') === epoch
    )
      return 'pin';
    const now = Date.now();
    const sends = ((budget.get('sends') ?? []) as number[]).filter((t) => now - t < day);
    if (
      sends.some((t) => now - t < 60_000) ||
      sends.filter((t) => now - t < 900_000).length >= 3 ||
      sends.length >= 10
    ) {
      throw new HttpsError('resource-exhausted', 'Code request limit reached. Please try later.', {
        retryAfter: Math.ceil(
          Math.max(
            0,
            (sends.at(-1) ?? 0) + 60_000 - now,
            sends.length >= 10 ? sends[0] + day - now : 0,
            sends.length >= 3 ? sends[sends.length - 3] + 900_000 - now : 0,
          ) / 1000,
        ),
      });
    }
    tx.set(limit, { sends: [...sends, now], expireAt: Timestamp.fromMillis(now + day) });
    if (!directory.exists)
      tx.create(dir, {
        phone,
        status: 'pending_verification',
        createdAt: timestamp(),
        expireAt: Timestamp.fromMillis(now + day),
      });
    tx.create(challenge, {
      protocol: 'pin',
      purpose: enrolled
        ? input.reset
          ? 'pin_reset'
          : input.method === 'otp'
            ? 'otp_login'
            : 'new_device'
        : 'registration',
      phone,
      uid: uid ?? null,
      device,
      epoch,
      codeHash,
      attempts: 0,
      consumed: false,
      createdMs: now,
      validUntilMs: now + CODE_TTL_SEC * 1000,
      expireAt: Timestamp.fromMillis(now + CODE_TTL_SEC * 1000),
    });
    return 'otp';
  });
  if (next === 'choice') return { next: 'choice' };
  if (next === 'pin') return { next: 'pin' };
  try {
    const delivery = await deliverPinOtp(phone, code, input.preferSms);
    await challenge.update(delivery);
    await db.collection('pinAudit').add(audit(req, 'otp_requested', device));
    return { next: 'otp', channel: delivery.channel, challengeId: challenge.id };
  } catch (error) {
    await challenge.delete();
    throw error;
  }
});

export const verifyPhonePinOtp = onCall(async (req) => {
  const input = parse(otpInput, req.data);
  const { phone, challengeId, deviceName } = input;
  const device = digest(input.deviceId);
  await throttle(req, device);
  const ref = db.collection('otpChallenges').doc(challengeId);
  let native: Awaited<ReturnType<typeof auth.verifyIdToken>> | undefined;
  if (input.nativeToken) {
    native = await auth.verifyIdToken(input.nativeToken, true).catch(() => undefined);
    if (!native || native.phone_number !== phone || checkExchangeable(native, Date.now() / 1000))
      throw restart();
  }
  const nativeProof = native;
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (
      !snap.exists ||
      snap.get('protocol') !== 'pin' ||
      snap.get('device') !== device ||
      snap.get('phone') !== phone ||
      !snap.get('channel')
    )
      throw restart();
    const isNative = snap.get('channel') === 'native_sms';
    if (
      isNative !== Boolean(nativeProof) ||
      (isNative && nativeProof!.auth_time < Math.floor(snap.get('createdMs') / 1000))
    )
      throw restart();
    const proofRef = nativeProof
      ? db.collection('pinNativeProofs').doc(digest(nativeProof.uid + ':' + nativeProof.auth_time))
      : null;
    if (proofRef && (await tx.get(proofRef)).exists) throw restart();
    const verdict = checkChallenge(
      {
        consumed: snap.get('consumed'),
        validUntilMs: snap.get('validUntilMs'),
        attempts: snap.get('attempts'),
        codeHash: snap.get('codeHash'),
      },
      isNative ? snap.get('codeHash') : keyed('otp:' + ref.id + ':' + input.code),
      Date.now(),
    );
    if (verdict !== 'ok') {
      if (verdict === 'wrong') tx.update(ref, { attempts: FieldValue.increment(1) });
      return { verdict };
    }
    if (proofRef) tx.create(proofRef, { expireAt: Timestamp.fromMillis(Date.now() + day) });
    tx.delete(ref);
    return {
      verdict,
      purpose: snap.get('purpose') as string,
      epoch: snap.get('epoch') as number,
      originalUid: snap.get('uid') as string | null,
    };
  });
  if (result.verdict !== 'ok')
    throw new HttpsError(
      'permission-denied',
      result.verdict === 'wrong' ? 'Incorrect verification code.' : 'Request a new verification code.',
    );
  const user = await userForPhone(phone);
  if (user.disabled || (result.originalUid && result.originalUid !== user.uid)) throw restart();
  const token = secret();
  const proof = await db.runTransaction<VerifiedOtpResult>(async (tx) => {
    const account = await tx.get(accountRef(user.uid));
    if ((account.get('epoch') ?? 0) !== result.epoch) throw restart();
    const enrolled = Boolean(account.get('pinHash'));
    if (enrolled && result.purpose === 'otp_login') {
      tx.set(
        deviceRef(user.uid, device),
        { deviceName, epoch: result.epoch, lastSeenAt: timestamp() },
        { merge: true },
      );
      tx.create(
        db.collection('pinAudit').doc(),
        audit(req, 'otp_login', device, user.uid),
      );
      return {
        next: 'session' as const,
        session: issueSession(tx, user.uid, device, result.epoch),
      };
    }
    if (enrolled && result.purpose === 'new_device') {
      tx.set(
        deviceRef(user.uid, device),
        { deviceName, epoch: result.epoch, lastSeenAt: timestamp() },
        { merge: true },
      );
      tx.create(db.collection('pinAudit').doc(), audit(req, 'device_verified', device, user.uid));
      return { next: 'pin' };
    }
    if (enrolled !== (result.purpose === 'pin_reset')) throw restart();
    if (!account.exists) {
      tx.create(account.ref, {
        uid: user.uid,
        phone,
        epoch: 0,
        status: 'active',
        createdAt: timestamp(),
        phoneVerifiedAt: timestamp(),
      });
      tx.set(directoryRef(phone), { uid: user.uid, phone, status: 'active' });
    }
    tx.create(db.collection('pinSetup').doc(digest(token)), {
      uid: user.uid,
      device,
      phone,
      epoch: result.epoch,
      purpose: result.purpose,
      expireAt: Timestamp.fromMillis(Date.now() + 600_000),
    });
    return { next: 'create', setupToken: token };
  });
  if (proof.next === 'session')
    return { next: 'session' as const, ...(await sessionResponse(proof.session)) };
  return proof;
});

export const setPhonePin = onCall(async (req) => {
  const { phone, deviceId, deviceName, pin, setupToken } = parse(setupInput, req.data);
  const device = digest(deviceId);
  await throttle(req, device);
  if (!validPin(pin, phone))
    throw new HttpsError(
      'invalid-argument',
      'Choose a PIN without identical or consecutive digits, different from the end of your number.',
    );
  const grantRef = db.collection('pinSetup').doc(digest(setupToken));
  const grant = await grantRef.get();
  if (
    grant.get('device') !== device ||
    grant.get('phone') !== phone ||
    grant.get('expireAt').toMillis() <= Date.now()
  )
    throw restart();
  const uid = grant.get('uid') as string;
  const user = await auth.getUser(uid);
  if (user.disabled || user.phoneNumber !== phone) throw restart();
  const pinHash = await bcrypt.hash(keyed('pin:' + uid + ':' + pin), 12);
  const reset = grant.get('purpose') === 'pin_reset';
  const session = await db.runTransaction(async (tx) => {
    const [current, account] = await tx.getAll(grantRef, accountRef(uid));
    if (
      !current.exists ||
      current.get('expireAt').toMillis() <= Date.now() ||
      !account.exists ||
      Boolean(account.get('pinHash')) !== reset ||
      account.get('epoch') !== current.get('epoch')
    )
      throw restart();
    const epoch = current.get('epoch') + 1;
    tx.delete(grantRef);
    tx.update(account.ref, {
      epoch,
      pinHash,
      pinSetAt: timestamp(),
      updatedAt: timestamp(),
      attempts: 0,
      lockedUntil: 0,
    });
    tx.set(deviceRef(uid, device), { deviceName }, { merge: true });
    tx.create(db.collection('pinAudit').doc(), audit(req, reset ? 'pin_reset' : 'pin_set', device, uid));
    return issueSession(tx, uid, device, epoch);
  });
  if (reset) {
    await auth.revokeRefreshTokens(uid);
    await notifyUser(
      uid,
      'Your Velocity PIN was changed',
      'Changed on ' +
        deviceName +
        ' at ' +
        new Date().toISOString() +
        '. If this was not you, contact support.',
      'system',
    ).catch(() => logger.warn('PIN change notification failed', { uid }));
  }
  return sessionResponse(session);
});

export const loginPhonePin = onCall(async (req) => {
  const { phone, deviceId, pin } = parse(pinInput, req.data);
  const device = digest(deviceId);
  await throttle(req, device);
  const uid = (await directoryRef(phone).get()).get('uid') as string | undefined;
  if (!uid) throw restart();
  const [account, trusted] = await db.getAll(accountRef(uid), deviceRef(uid, device));
  if (!account.exists || trusted.get('epoch') !== account.get('epoch')) throw restart();
  function checkLock(attempts: number, until: number) {
    if (attempts >= 10) throw new HttpsError('failed-precondition', 'Use Forgot PIN to set a new PIN.');
    if (until > Date.now()) {
      const seconds = Math.ceil((until - Date.now()) / 1000);
      throw new HttpsError(
        'resource-exhausted',
        'PIN locked. Try again in ' + Math.ceil(seconds / 60) + ' minutes.',
        { retryAfter: seconds },
      );
    }
  }
  checkLock(account.get('attempts'), account.get('lockedUntil'));
  const user = await auth.getUser(uid);
  if (user.disabled || user.phoneNumber !== phone) throw restart();
  const correct = await bcrypt.compare(keyed('pin:' + uid + ':' + pin), account.get('pinHash'));
  const session = await db.runTransaction(async (tx) => {
    const [current, currentDevice] = await tx.getAll(account.ref, trusted.ref);
    const epoch = current.get('epoch');
    if (epoch !== account.get('epoch') || currentDevice.get('epoch') !== epoch) throw restart();
    checkLock(current.get('attempts'), current.get('lockedUntil'));
    const attempts = correct ? 0 : current.get('attempts') + 1;
    const lockedUntil =
      attempts === 5 ? Date.now() + 900_000 : attempts === 8 ? Date.now() + 3_600_000 : 0;
    tx.update(account.ref, { attempts, lockedUntil });
    tx.create(
      db.collection('pinAudit').doc(),
      audit(req, correct ? 'login' : 'pin_failed', device, uid),
    );
    return correct ? { session: issueSession(tx, uid, device, epoch) } : { attempts, lockedUntil };
  });
  if (!session.session) {
    checkLock(session.attempts, session.lockedUntil);
    throw new HttpsError('permission-denied', 'Incorrect PIN.');
  }
  return sessionResponse(session.session);
});

export const purgeExpiredPhoneAuth = onSchedule('every 24 hours', async () => {
  for (const name of [
    'otpChallenges',
    'pinSetup',
    'pinRefresh',
    'pinNativeProofs',
    'pinSendLimits',
    'pinDirectory',
  ]) {
    for (;;) {
      const expired = await db
        .collection(name)
        .where('expireAt', '<=', Timestamp.now())
        .limit(400)
        .get();
      if (expired.empty) break;
      const batch = db.batch();
      expired.forEach((doc) => batch.delete(doc.ref, { lastUpdateTime: doc.updateTime }));
      await batch.commit();
      if (expired.size < 400) break;
    }
  }
});
