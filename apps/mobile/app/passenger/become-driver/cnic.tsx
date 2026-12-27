import { useRouter } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useOnboarding } from '../../../src/onboarding/context';
import { DateField, Field, IdCardArt, OnbButton, OnbKeyboardView, StepHeader, UploadCard, oc, pickPhoto } from '../../../src/ui/onboarding';
import { themed } from '../../../src/theme';

const CNIC_RE = /^\d{5}-\d{7}-\d$/;

/** Digits only in, NNNNN-NNNNNNN-N out — the dashes appear as the user types. */
function formatCnic(t: string): string {
  const d = t.replace(/\D/g, '').slice(0, 13);
  if (d.length <= 5) return d;
  if (d.length <= 12) return `${d.slice(0, 5)}-${d.slice(5)}`;
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
}

export default function Cnic() {
  const router = useRouter();
  const { data, documentChecks, set } = useOnboarding();
  const valid = !!data.cnicFront && !!data.cnicBack && CNIC_RE.test(data.cnicNumber);

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <StepHeader title="CNIC" />
      <OnbKeyboardView>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <UploadCard
            title="CNIC (front side)"
            uri={data.cnicFront}
            onPick={() => pickPhoto((uri) => set({ cnicFront: uri }))}
            art={<IdCardArt label="CNIC" />}
            feedback={documentChecks.cnicFront}
          />
          <UploadCard
            title="CNIC (back side)"
            uri={data.cnicBack}
            onPick={() => pickPhoto((uri) => set({ cnicBack: uri }))}
            art={<IdCardArt label="CNIC" />}
            feedback={documentChecks.cnicBack}
          />
          <Field
            label="CNIC number"
            value={data.cnicNumber}
            onChangeText={(t) => set({ cnicNumber: formatCnic(t) })}
            placeholder="12345-1234567-1"
            keyboardType="number-pad"
            maxLength={15}
          />
          <DateField
            label="CNIC expiry date"
            optional
            value={data.cnicExpiry}
            onChange={(v) => set({ cnicExpiry: v })}
            placeholder="Select a date"
          />
          <OnbButton
            label="Done"
            onPress={() => router.back()}
            disabled={!valid}
            disabledHint="Add both CNIC photos and enter the full 13-digit CNIC number."
          />
        </ScrollView>
      </OnbKeyboardView>
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  safe: { flex: 1, backgroundColor: oc.screen },
  container: { padding: 18, gap: 14 },
}));
