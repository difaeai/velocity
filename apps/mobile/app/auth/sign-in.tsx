import { useLocalSearchParams, useRouter } from 'expo-router';
import { PhonePinScreen } from '../../src/auth/PhonePinScreen';

export default function SignIn() {
  const router = useRouter();
  const driver = useLocalSearchParams<{ entry?: string }>().entry === 'driver';
  return <PhonePinScreen key={driver ? 'driver' : 'rider'} driver={driver}
    onDriverEntry={driver ? undefined : () => router.push({ pathname: '/auth/sign-in', params: { entry: 'driver' } })}
    onBack={driver ? () => router.replace('/auth/sign-in') : undefined} />;
}
