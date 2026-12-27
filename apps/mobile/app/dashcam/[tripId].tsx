import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { Text } from '../../src/ui/Text';
import { colors } from '../../src/config';

export default function DashcamViewer() {
  const router = useRouter();

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.content}>
        <Text style={styles.title}>Ride recording</Text>
        <Text style={styles.message}>
          For privacy and safety, ride recordings are available only to authorized Velocity Rides staff.
          Contact support if you need help with a ride.
        </Text>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
          <Text style={styles.back}>← Back</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0a0a0a' },
  content: { flex: 1, justifyContent: 'center', padding: 24, gap: 18 },
  title: { color: colors.primary, fontSize: 24, fontWeight: '700' },
  message: { color: '#fff', fontSize: 16, lineHeight: 24 },
  back: { color: colors.primary, fontSize: 16, fontWeight: '600' },
});
