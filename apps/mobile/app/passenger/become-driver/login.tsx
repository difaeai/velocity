import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '../../../src/auth/AuthContext';
import { PhonePinScreen } from '../../../src/auth/PhonePinScreen';
import { Text } from '../../../src/ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function DriverLogin() {
  const router = useRouter();
  const { user } = useAuth();
  if (!user) return <Redirect href={{ pathname: '/auth/sign-in', params: { entry: 'driver' } }} />;
  if (!user.phoneNumber) return <SafeAreaView style={{ padding: 24 }}>
    <Text>Sign in with your mobile number to register as a driver.</Text>
    <Text onPress={() => router.back()}>Back</Text>
  </SafeAreaView>;
  return <PhonePinScreen key={user.uid} driver accountPhone={user.phoneNumber}
    onBack={() => router.back()}
    onSignedIn={() => router.replace({ pathname: '/', params: { entry: 'driver' } })} />;
}
