import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getAuth, getIdToken, signOut } from '@react-native-firebase/auth';
import { Text, TextInput } from '../ui/Text';
import { LogoMark } from '../ui/LogoMark';
import { PRIVACY_URL, SUPPORT_EMAIL, TERMS_URL } from '../share/links';
import { startSmsVerification, type PhoneVerification } from './phoneSignIn';
import { startPin, submitPin, verifyPinOtp, warmPinStart } from './pinClient';

type Step = 'phone' | 'choice' | 'otp' | 'pin' | 'create' | 'confirm';
type Challenge = Extract<Awaited<ReturnType<typeof startPin>>, { next: 'otp' }>;
const titles: Record<Step, string> = {
  phone: 'Enter your mobile number',
  choice: 'Choose how to sign in',
  otp: 'Verify your number',
  pin: 'Enter your 3-digit PIN',
  create: 'Create your 3-digit PIN',
  confirm: 'Confirm your PIN',
};

function normalized(raw: string) {
  const digits = raw.replace(/\D/g, '');
  return digits.replace(/^(?:0092|92)(?=0?3)/, '').replace(/^0(?=3)/, '');
}

interface PhonePinScreenProps {
  onSignedIn?: () => void;
  onDriverEntry?: () => void;
  onBack?: () => void;
  accountPhone?: string;
  driver?: boolean;
}

export function PhonePinScreen({ onSignedIn, onDriverEntry, onBack, accountPhone, driver }: PhonePinScreenProps) {
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [digits, setDigits] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [resendAt, setResendAt] = useState(0);
  const version = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const working = useRef(false);
  const sms = useRef<PhoneVerification | null>(null);
  const setup = useRef('');
  const chosen = useRef('');
  const resetting = useRef(false);
  const method = useRef<'auto' | 'pin' | 'otp'>(accountPhone ? 'pin' : 'auto');

  useEffect(() => {
    warmPinStart();
    if (accountPhone) changePhone(accountPhone);
    return () => {
      version.current++;
      if (timer.current) clearTimeout(timer.current);
      sms.current?.cancel();
    };
  }, [accountPhone]);
  useEffect(() => {
    if (!resendAt) return;
    const tick = () => setRemaining(Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [resendAt]);

  function transition(next: Step) {
    setDigits('');
    setError('');
    setStep(next);
  }
  function clearAttempt() {
    version.current++;
    if (timer.current) clearTimeout(timer.current);
    sms.current?.cancel();
    sms.current = null;
    chosen.current = '';
    setup.current = '';
    resetting.current = false;
    method.current = accountPhone ? 'pin' : 'auto';
    working.current = false;
    setBusy(false);
    setChallenge(null);
    setResendAt(0);
    setRemaining(0);
    transition('phone');
  }
  function report(e: unknown) {
    const failure = e as { code?: string; message?: string; details?: { retryAfter?: number } };
    const seconds = failure.details?.retryAfter;
    if (seconds) {
      setRemaining(seconds);
      setResendAt(Date.now() + 1000 * seconds);
    }
    if (failure.code === 'auth/invalid-verification-code') setError('Incorrect verification code.');
    else if (failure.code === 'functions/unavailable' || failure.code === 'auth/network-request-failed')
      setError('Could not connect. Please try again.');
    else if (failure.code?.startsWith('functions/') && failure.code !== 'functions/internal')
      setError(failure.message ?? 'Please try again.');
    else setError('Could not complete this step. Please try again.');
  }
  async function acceptProof(proof: Awaited<ReturnType<typeof verifyPinOtp>>) {
    if (proof.next === 'signed_in') {
      await onSignedIn?.();
      return;
    }
    setup.current = proof.next === 'create' ? proof.setupToken : '';
    transition(proof.next);
  }
  async function start(
    number: string,
    reset = false,
    preferSms = false,
    authMethod: 'auto' | 'pin' | 'otp' = accountPhone ? 'pin' : 'auto',
  ) {
    if (working.current || !/^3\d{9}$/.test(number)) return;
    const seq = ++version.current;
    working.current = true;
    setBusy(true);
    setError('');
    sms.current?.cancel();
    sms.current = null;
    resetting.current = reset;
    const e164 = '+92' + number;
    try {
      const result = await startPin(e164, reset, preferSms, authMethod);
      if (seq !== version.current) return;
      if (result.next === 'choice') {
        transition('choice');
        return;
      }
      if (result.next === 'pin') {
        transition('pin');
        return;
      }
      setChallenge(result);
      setResendAt(Date.now() + 60_000);
      setRemaining(60);
      transition('otp');
      if (result.channel === 'native_sms') {
        const confirmation = await startSmsVerification(
          e164,
          (err) => {
            if (err && seq === version.current) report(err);
          },
          async (user) => {
            if (seq !== version.current || user.phoneNumber !== e164) return;
            const proof = await verifyPinOtp(e164, result.challengeId, {
              nativeToken: await getIdToken(user),
            });
            await signOut(getAuth()).catch(() => {});
            if (seq === version.current) await acceptProof(proof);
          },
        );
        if (seq === version.current) sms.current = confirmation;
        else confirmation.cancel();
      }
    } catch (e) {
      if (seq === version.current) report(e);
    } finally {
      if (seq === version.current) {
        working.current = false;
        setBusy(false);
      }
    }
  }
  function changePhone(raw: string) {
    clearAttempt();
    const value = normalized(raw);
    setPhone(value);
    if (/^3\d{9}$/.test(value))
      timer.current = setTimeout(() => {
        void start(value);
      }, 320);
    else if (value.length >= 10) setError('Enter a Pakistani mobile number, for example 0300 1234567.');
  }
  async function complete(input: string) {
    if (working.current) return;
    const seq = version.current;
    const e164 = '+92' + phone;
    if (step === 'create') {
      if (
        /^(\d)\1\1$/.test(input) ||
        '0123456789'.includes(input) ||
        '9876543210'.includes(input) ||
        phone.endsWith(input)
      ) {
        setDigits('');
        setError('Avoid identical or consecutive digits and the last three digits of your number.');
        return;
      }
      chosen.current = input;
      transition('confirm');
      return;
    }
    if (step === 'confirm' && input !== chosen.current) {
      chosen.current = '';
      transition('create');
      setError('The PINs did not match. Choose your PIN again.');
      return;
    }
    working.current = true;
    setBusy(true);
    setError('');
    try {
      if (step === 'otp' && challenge) {
        if (challenge.channel === 'native_sms') {
          if (!sms.current) throw new Error('SMS unavailable');
          await sms.current.confirm(input);
        } else {
          const proof = await verifyPinOtp(e164, challenge.challengeId, { code: input });
          if (seq === version.current) await acceptProof(proof);
        }
      } else if (step === 'confirm' || step === 'pin') {
        await submitPin(e164, input, step === 'confirm' ? setup.current : undefined);
        chosen.current = '';
        setup.current = '';
        await onSignedIn?.();
      }
    } catch (e) {
      if (seq === version.current) {
        setDigits('');
        report(e);
      }
    } finally {
      if (seq === version.current) {
        working.current = false;
        setBusy(false);
      }
    }
  }
  const otp = step === 'otp';
  const length = otp ? 6 : 3;
  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
          <View style={styles.brandBlock}>
            <LogoMark size={54} />
            <Text style={styles.brand}>{driver ? 'Drive with Velocity Rides' : 'Velocity Rides'}</Text>
          </View>
          <View style={styles.card}>
            <Text accessibilityRole="header" style={styles.title}>
              {titles[step]}
            </Text>
            {step === 'phone' ? (
              <View style={styles.row}>
                <Text style={styles.prefix}>🇵🇰 +92</Text>
                <TextInput
                  accessibilityLabel="Pakistani mobile number"
                  style={styles.phone}
                  value={phone}
                  editable={!accountPhone}
                  placeholder="300 1234567"
                  placeholderTextColor="#858981"
                  keyboardType="phone-pad"
                  autoComplete="tel"
                  onChangeText={changePhone}
                  maxLength={22}
                />
              </View>
            ) : (
              <>
                <Text style={styles.hint}>
                  {step === 'choice'
                    ? 'Choose a sign-in method for +92 ' + phone.slice(0, 3) + ' ' + phone.slice(3)
                    : otp
                    ? 'Enter the 6-digit code sent by ' +
                      (challenge?.channel === 'whatsapp' ? 'WhatsApp' : 'SMS') +
                      ' to +92 ' +
                      phone.slice(0, 3) +
                      ' ' +
                      phone.slice(3)
                    : '+92 ' + phone.slice(0, 3) + ' ' + phone.slice(3)}
                </Text>
                {step !== 'choice' && (
                  <TextInput
                    key={step}
                    autoFocus
                    value={digits}
                    keyboardType="number-pad"
                    maxLength={length}
                    editable={!busy}
                    accessibilityLabel={titles[step]}
                    style={styles.code}
                    secureTextEntry={!otp}
                    autoComplete={otp ? 'sms-otp' : 'off'}
                    textContentType={otp ? 'oneTimeCode' : 'none'}
                    onChangeText={(raw) => {
                      const next = raw.replace(/\D/g, '').slice(0, length);
                      setDigits(next);
                      setError('');
                      if (next.length === length) void complete(next);
                    }}
                  />
                )}
                {step === 'pin' && (
                  <Pressable disabled={busy} onPress={() => start(phone, true)}>
                    <Text style={styles.link}>Forgot PIN?</Text>
                  </Pressable>
                )}
                {otp && challenge?.channel === 'whatsapp' && (
                  <Pressable onPress={() => Linking.openURL('whatsapp://').catch(() => {})}>
                    <Text style={styles.link}>Open WhatsApp</Text>
                  </Pressable>
                )}
                {otp && (
                  <Pressable
                    disabled={busy || remaining > 0}
                    onPress={() => start(phone, resetting.current, true, method.current)}
                  >
                    <Text style={styles.link}>
                      {remaining
                        ? 'Resend in ' + remaining + 's'
                        : 'Didn’t receive the code? Send by SMS'}
                    </Text>
                  </Pressable>
                )}
                {step === 'choice' && (
                  <View style={styles.options}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => {
                        method.current = 'pin';
                        void start(phone, false, false, 'pin');
                      }}
                    >
                      <Text style={styles.link}>Use my 3-digit PIN</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => {
                        method.current = 'otp';
                        void start(phone, false, false, 'otp');
                      }}
                    >
                      <Text style={styles.link}>Get a WhatsApp OTP</Text>
                    </Pressable>
                  </View>
                )}
              </>
            )}
            {busy && <ActivityIndicator accessibilityLabel="Checking" color="#ccff00" />}
            {!!error && (
              <Text accessibilityLiveRegion="polite" style={styles.error}>
                {error}
              </Text>
            )}
            {step === 'phone' && !!error && /^3\d{9}$/.test(phone) && (
              <Pressable disabled={busy || remaining > 0} onPress={() => start(phone)}>
                <Text style={styles.link}>
                  {remaining ? 'Retry in ' + remaining + 's' : 'Try again'}
                </Text>
              </Pressable>
            )}
            {step !== 'phone' && !accountPhone && (
              <Pressable
                disabled={busy}
                onPress={() => {
                  clearAttempt();
                  setPhone('');
                }}
              >
                <Text style={styles.link}>Change number</Text>
              </Pressable>
            )}
          </View>
          {onDriverEntry && step === 'phone' && (
            <Pressable accessibilityRole="button" disabled={busy} onPress={onDriverEntry}>
              <Text style={[styles.footer, styles.link]}>Become a driver</Text>
            </Pressable>
          )}
          {onBack && <Pressable accessibilityRole="button" disabled={busy} onPress={onBack}>
            <Text style={[styles.footer, styles.link]}>Back</Text>
          </Pressable>}
          <Text style={styles.footer}>
            By continuing, you agree to our{' '}
            <Text style={styles.link} onPress={() => Linking.openURL(TERMS_URL)}>
              Terms of Service
            </Text>{' '}
            and{' '}
            <Text style={styles.link} onPress={() => Linking.openURL(PRIVACY_URL)}>
              Privacy Policy
            </Text>
            .
          </Text>
          <Text
            style={[styles.footer, styles.link]}
            onPress={() => Linking.openURL('mailto:' + SUPPORT_EMAIL)}
          >
            Contact support
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#101210' },
  flex: { flex: 1 },
  page: { padding: 24, paddingVertical: 44, gap: 24, flexGrow: 1 },
  brandBlock: { alignItems: 'center', gap: 8, marginVertical: 12 },
  brand: { color: 'white', fontSize: 34, fontWeight: '900', textAlign: 'center' },
  card: {
    backgroundColor: '#1a1d19',
    borderColor: '#39432b',
    borderWidth: 1,
    borderRadius: 24,
    padding: 22,
    gap: 18,
  },
  options: { gap: 12 },
  title: { color: 'white', fontSize: 26, fontWeight: '800' },
  hint: { color: '#d1d4cc', fontSize: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  prefix: { fontSize: 18, color: 'white' },
  phone: {
    flex: 1,
    fontSize: 20,
    color: 'white',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: '#ccff00',
  },
  code: {
    color: 'white',
    backgroundColor: '#101210',
    borderRadius: 12,
    padding: 14,
    textAlign: 'center',
    fontSize: 28,
    letterSpacing: 8,
  },
  link: { color: '#ccff00', fontWeight: '700', paddingVertical: 4 },
  error: { color: '#ffa59f' },
  footer: { color: '#bfc1ba', textAlign: 'center', lineHeight: 20 },
});
