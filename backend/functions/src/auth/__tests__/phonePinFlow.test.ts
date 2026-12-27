import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type CallableRequest } from 'firebase-functions/v2/https';
import { clearFirestore } from '../../travelMate/__tests__/helpers';
import { auth, db } from '../../lib/firebase';
import { allowAppSession } from '../../lib/sessionCallable';
import { loginPhonePin, setPhonePin, startPhonePin, validPin, verifyPhonePinOtp } from '../phonePin';
import { accountRef, digest, endPinSession, rotatePinSession } from '../pinSession';
import { verifyWhatsAppOtp } from '../whatsappOtp';
import { deliverPinOtp } from '../pinDelivery';

vi.mock('../pinDelivery', () => ({ deliverPinOtp: vi.fn(async () => ({ channel: 'whatsapp' })) }));
const phone = '+923031234567';
const device = { phone, deviceName: 'Test phone', deviceId: randomUUID() };
const other = { ...device, deviceName: 'Other phone', deviceId: randomUUID() };
const req = (data: unknown, identity?: unknown) =>
  ({ data, auth: identity, rawRequest: { ip: '127.0.0.1' } }) as CallableRequest;
const pin = '042';
async function challenge(target = device, reset = false, method = 'pin') {
  await db.collection('pinSendLimits').doc(digest(phone)).delete(); // simulate the resend cooldown elapsing
  const result = await startPhonePin.run(req({ ...target, reset, method }));
  if (!('challengeId' in result) || !result.challengeId) throw new Error('Expected OTP');
  return {
    ...target,
    challengeId: result.challengeId,
    code: vi.mocked(deliverPinOtp).mock.calls.at(-1)![1],
  };
}
async function enroll() {
  const otp = await challenge();
  const proof = await verifyPhonePinOtp.run(req(otp));
  expect(proof).toMatchObject({ next: 'create' });
  expect(proof).not.toHaveProperty('customToken');
  if (proof.next !== 'create') throw new Error('Expected PIN setup proof');
  return setPhonePin.run(req({ ...device, pin, setupToken: proof.setupToken }));
}
function claims(session: { customToken: string; uid: string }) {
  const body = JSON.parse(Buffer.from(session.customToken.split('.')[1], 'base64url').toString());
  return { uid: session.uid, rawToken: session.customToken, token: body.claims };
}

beforeEach(async () => {
  await clearFirestore();
  process.env.PHONE_PIN_PEPPER = 'emulator-only-secret';
  vi.mocked(deliverPinOtp).mockClear();
});

describe('phone and PIN authentication', () => {
  it('sends an OTP directly for a first-time number instead of showing the returning-user choice', async () => {
    const result = await startPhonePin.run(req({ ...device, method: 'auto' }));
    expect(result).toMatchObject({ next: 'otp', channel: 'whatsapp' });
  });

  it('enrolls the existing Firebase uid and accepts leading zeroes, then logs back in by PIN', async () => {
    const existing = await auth
      .getUserByPhoneNumber(phone)
      .catch(() => auth.createUser({ phoneNumber: phone }));
    const session = await enroll();
    expect(session.uid).toBe(existing.uid);
    const identity = claims(session);
    const exchange = await fetch(
      'http://' +
        process.env.FIREBASE_AUTH_EMULATOR_HOST +
        '/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=emulator',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: session.customToken, returnSecureToken: true }),
      },
    );
    expect(exchange.ok).toBe(true);
    const { idToken } = (await exchange.json()) as { idToken: string };
    const firebaseToken = await auth.verifyIdToken(idToken);
    expect(firebaseToken.uid).toBe(existing.uid);
    expect(
      await allowAppSession({ uid: firebaseToken.uid, rawToken: idToken, token: firebaseToken }, {}),
    ).toBe(true);
    expect(await allowAppSession(identity, {})).toBe(true);
    expect(await allowAppSession({ uid: session.uid, token: {} } as never, {})).toBe(false);
    await endPinSession.run(req({}, identity));
    expect(await allowAppSession(identity, {})).toBe(false);
    expect(await startPhonePin.run(req(device))).toEqual({ next: 'pin' });
    expect(await startPhonePin.run(req({ ...device, method: 'auto' }))).toEqual({ next: 'choice' });
    expect(await startPhonePin.run(req({ ...device, method: 'pin' }))).toEqual({ next: 'pin' });
    const second = await loginPhonePin.run(req({ ...device, pin }));
    expect(second.uid).toBe(existing.uid);
    expect(deliverPinOtp).toHaveBeenCalledTimes(1);
  });

  it('binds OTP and setup to the device, purpose and epoch', async () => {
    const otp = await challenge();
    await expect(verifyWhatsAppOtp.run(req(otp))).rejects.toThrow();
    await expect(verifyPhonePinOtp.run(req({ ...otp, deviceId: other.deviceId }))).rejects.toThrow();
    const proof = await verifyPhonePinOtp.run(req(otp));
    if (proof.next !== 'create') throw new Error('Expected PIN setup proof');
    await expect(verifyPhonePinOtp.run(req(otp))).rejects.toThrow();
    await expect(
      setPhonePin.run(req({ ...other, pin, setupToken: proof.setupToken })),
    ).rejects.toThrow();
    const session = await setPhonePin.run(req({ ...device, pin, setupToken: proof.setupToken }));
    await expect(
      setPhonePin.run(req({ ...device, pin, setupToken: proof.setupToken })),
    ).rejects.toThrow();

    await expect(loginPhonePin.run(req({ ...other, pin }))).rejects.toThrow();
    const newDevice = await verifyPhonePinOtp.run(req(await challenge(other)));
    expect(newDevice).toEqual({ next: 'pin' });
    const otherLogin = await loginPhonePin.run(req({ ...other, pin }));
    const reset = await verifyPhonePinOtp.run(req(await challenge(other, true)));
    if (reset.next !== 'create') throw new Error('Expected PIN reset proof');
    const changed = await setPhonePin.run(req({ ...other, pin: '493', setupToken: reset.setupToken }));
    expect(await allowAppSession(claims(session), {})).toBe(false);
    expect(await allowAppSession(claims(otherLogin), {})).toBe(false);
    expect(await allowAppSession(claims(changed), {})).toBe(true);
    await expect(loginPhonePin.run(req({ ...other, pin }))).rejects.toThrow('Incorrect PIN');
    await challenge(device);
  });

  it('lets an enrolled user choose WhatsApp OTP as a complete sign-in', async () => {
    const enrolled = await enroll();
    await db.collection('pinSendLimits').doc(digest(phone)).delete();
    const start = await startPhonePin.run(req({ ...other, method: 'otp' }));
    if (!('challengeId' in start)) throw new Error('Expected OTP challenge');
    const code = vi.mocked(deliverPinOtp).mock.calls.at(-1)![1];
    const result = await verifyPhonePinOtp.run(
      req({ ...other, challengeId: start.challengeId, code }),
    );
    if (result.next !== 'session') throw new Error('Expected OTP sign-in session');
    expect(result).toMatchObject({ next: 'session', uid: enrolled.uid });
    expect(result).toHaveProperty('customToken');
    expect(await allowAppSession(claims(result), {})).toBe(true);
    expect(await startPhonePin.run(req({ ...other, method: 'auto' }))).toEqual({ next: 'choice' });
    expect(await startPhonePin.run(req({ ...other, method: 'pin' }))).toEqual({ next: 'pin' });
  });

  it('revokes only the reused family and requires OTP everywhere after logout-all', async () => {
    const initial = await enroll();
    const data = { refreshToken: initial.refreshToken, deviceId: device.deviceId };
    const rotated = await rotatePinSession.run(req(data));
    await expect(rotatePinSession.run(req(data))).rejects.toThrow();
    expect(await allowAppSession(claims(rotated), {})).toBe(false);
    await expect(
      rotatePinSession.run(req({ ...data, refreshToken: rotated.refreshToken })),
    ).rejects.toThrow();
    const login = await loginPhonePin.run(req({ ...device, pin }));
    await endPinSession.run(req({ all: true }, claims(login)));
    await expect(loginPhonePin.run(req({ ...device, pin }))).rejects.toThrow();
    await challenge(device);
  });

  it('applies the account-wide PIN lockout ladder and clears attempts after a successful login', async () => {
    const login = await enroll();
    const account = accountRef(login.uid);
    const wrong = () => loginPhonePin.run(req({ ...device, pin: '491' }));
    for (const [before, minutes] of [
      [4, 15],
      [7, 60],
    ]) {
      await account.update({ attempts: before, lockedUntil: 0 });
      await expect(wrong()).rejects.toThrow('PIN locked');
      expect((await account.get()).get('lockedUntil')).toBeGreaterThan(
        Date.now() + (minutes - 1) * 60_000,
      );
      await expect(loginPhonePin.run(req({ ...device, pin }))).rejects.toThrow('PIN locked');
    }
    await account.update({ attempts: 8, lockedUntil: 0 });
    await loginPhonePin.run(req({ ...device, pin }));
    expect((await account.get()).get('attempts')).toBe(0);
    await account.update({ attempts: 9 });
    await expect(wrong()).rejects.toThrow('Forgot PIN');
    await expect(loginPhonePin.run(req({ ...device, pin }))).rejects.toThrow('Forgot PIN');
  });

  it('enforces OTP cooldown and rolling limits before delivery and burns a code after five guesses', async () => {
    const otp = await challenge();
    await expect(startPhonePin.run(req(other))).rejects.toMatchObject({ code: 'resource-exhausted' });
    const limit = db.collection('pinSendLimits').doc(digest(phone));
    for (const sends of [[100, 200, 300], Array.from({ length: 10 }, (_, i) => 1000 + i * 70)]) {
      await limit.set({ sends: sends.map((s) => Date.now() - s * 1000).reverse() });
      await expect(startPhonePin.run(req(other))).rejects.toMatchObject({ code: 'resource-exhausted' });
    }
    expect(deliverPinOtp).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5; i++)
      await expect(
        verifyPhonePinOtp.run(req({ ...otp, code: otp.code === '000000' ? '111111' : '000000' })),
      ).rejects.toThrow();
    await expect(verifyPhonePinOtp.run(req(otp))).rejects.toThrow('Request a new');
  });

  it('applies three-digit PIN rules', () => {
    for (const value of ['111', '123', '210', '567', 'ab1', '12', '1234'])
      expect(validPin(value, phone)).toBe(false);
    expect(validPin('042', phone)).toBe(true);
  });
});
