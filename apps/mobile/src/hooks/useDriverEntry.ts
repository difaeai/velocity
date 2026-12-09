import { useRouter } from 'expo-router';
import { useAuth } from '../auth/AuthContext';

/** Confirm the account PIN before entering driver registration or driver mode. */
export function useDriverEntry() {
  const router = useRouter();
  const { user } = useAuth();
  const go = () => {
    if (user) router.push('/passenger/become-driver/login');
    else router.push({ pathname: '/auth/sign-in', params: { entry: 'driver' } });
  };
  return { go };
}
