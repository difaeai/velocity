import { useRouter } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../../src/ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useOnboarding } from '../../../src/onboarding/context';
import { DateField, IdCardArt, OnbButton, StepHeader, UploadCard, oc, pickPhoto } from '../../../src/ui/onboarding';
import { themed } from '../../../src/theme';

export default function License() {
  const router = useRouter();
  const { data, documentChecks, set } = useOnboarding();

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <StepHeader title="Driver licence" />
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <UploadCard
          title="The front of your driver's licence"
          uri={data.licensePhoto}
          onPick={() => pickPhoto((uri) => set({ licensePhoto: uri }))}
          art={<IdCardArt label="LICENCE" />}
          feedback={documentChecks.licensePhoto}
        />
        <DateField
          label="Licence expiry date"
          optional
          value={data.licenseExpiry}
          onChange={(v) => set({ licenseExpiry: v })}
          placeholder="Select a date"
          minimumDate={new Date()}
        />
        <View style={styles.note}>
          <Text style={styles.noteText}>
            Upload a clear photo of your original licence. Only original documents are accepted.
          </Text>
        </View>
        <OnbButton
          label="Done"
          onPress={() => router.back()}
          disabled={!data.licensePhoto}
          disabledHint="Add a photo of the front of your driver's licence."
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  safe: { flex: 1, backgroundColor: oc.screen },
  container: { padding: 18, gap: 14 },
  note: { backgroundColor: oc.note, borderRadius: 12, padding: 14 },
  noteText: { color: oc.noteText, fontSize: 13, lineHeight: 19 },
}));
