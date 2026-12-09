import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text as RNText,
  View,
} from 'react-native';
import { Text, TextInput } from '../../src/ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { doc, updateDoc } from 'firebase/firestore';

import { api } from '../../src/api/client';
import type { MyReferral } from '../../src/api/client';
import { useAuth } from '../../src/auth/AuthContext';
import { db } from '../../src/firebase';
import { useMyProfile } from '../../src/hooks/passenger';
import { useGenderPref } from '../../src/hooks/genderPref';
import { colors } from '../../src/config';
import { useDriverProfile, vehicleCheckStatus } from '../../src/hooks/driver';
import { PRIVACY_URL, TERMS_URL } from '../../src/share/links';
import { otherLanguageLabel, toggleLanguage } from '../../src/i18n';
import { getThemeMode, toggleTheme, themed } from '../../src/theme';

/**
 * Opens a legal page in the browser. Play requires the privacy policy and the
 * account-deletion instructions to be reachable from inside the app, and both
 * are served from the website rather than duplicated as native screens.
 */
function openLegal(url: string) {
  Linking.openURL(url).catch(() =>
    Alert.alert('Could not open the page', url),
  );
}

function Row({
  icon,
  label,
  value,
  onPress,
  danger,
}: {
  icon: string;
  label: string;
  value?: string;
  onPress?: () => void;
  danger?: boolean;
}) {
  return (
    <Pressable style={styles.row} onPress={onPress} disabled={!onPress}>
      <Text style={styles.rowIcon}>{icon}</Text>
      <Text style={[styles.rowLabel, danger && { color: colors.danger }]}>{label}</Text>
      {value ? <Text style={styles.rowValue}>{value}</Text> : null}
      {onPress && !danger ? <Text style={styles.chevron}>›</Text> : null}
    </Pressable>
  );
}

export default function Settings() {
  const router = useRouter();
  const { user, role, signOut, signOutAll } = useAuth();
  const [push, setPush] = useState(true);
  const [dark, setDark] = useState(getThemeMode() === 'dark');

  // ── Name and gender ──
  // Both live on users/{uid}. The rules let the owner rewrite the name at will,
  // but set the gender only ONCE (while it is still 'unspecified'): women-only
  // shared rides are gated on it, so a later change goes through support.
  const me = useMyProfile(user?.uid);
  const { gender } = useGenderPref();
  const genderSet = gender === 'male' || gender === 'female';
  const [name, setName] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  useEffect(() => {
    if (me?.name) setName(me.name);
  }, [me?.name]);
  const nameChanged = name.trim() !== (me?.name ?? '') && name.trim().length > 0;

  async function saveName() {
    const next = name.trim();
    if (!user || next.length < 2 || next.length > 40) {
      Alert.alert('Check your name', 'Use between 2 and 40 characters.');
      return;
    }
    setSavingProfile(true);
    try {
      await updateDoc(doc(db, 'users', user.uid), { name: next, displayName: next });
    } catch {
      Alert.alert('Could not save your name', 'Please try again.');
    } finally {
      setSavingProfile(false);
    }
  }

  function chooseGender(next: 'male' | 'female') {
    if (!user) return;
    Alert.alert(
      next === 'male' ? 'You are male?' : 'You are female?',
      'This decides which shared rides you can sit in, so it cannot be changed later from the app.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          onPress: () => {
            updateDoc(doc(db, 'users', user.uid), { gender: next }).catch(() =>
              Alert.alert('Could not save', 'Please try again.'),
            );
          },
        },
      ],
    );
  }

  // ── WhatsApp ride alerts (drivers only) ──
  // The switch reads its truth from the driver document, because the backend
  // owns this flag: it can turn itself off when Meta refuses the number or the
  // driver replies STOP on WhatsApp, and the screen has to show that rather
  // than whatever the user last tapped here.
  const driverProfile = useDriverProfile(role === 'driver' ? user?.uid : undefined);
  const waOptIn = driverProfile?.whatsappAlerts?.optIn === true;
  // Last four digits only. Enough for a driver to recognise which of their SIMs
  // the alerts are going to, without printing the whole number on a screen
  // somebody may well be showing to a passenger.
  const waNumber = driverProfile?.whatsappAlerts?.number;
  const waNumberLabel = waNumber ? `…${waNumber.slice(-4)}` : 'no number';
  // Whether the car photo behind this driver's plate is still live.
  const carCheck = vehicleCheckStatus(driverProfile);

  async function handleThemeToggle() {
    setDark((d) => !d);
    const reloaded = await toggleTheme();
    if (!reloaded) {
      Alert.alert('Theme saved ✅', 'Close and reopen Velocity Rides to apply the new theme everywhere.');
    }
  }

  // Referral-code state, re-fetched on focus so the row updates right after
  // the user comes back from applying a code.
  const [referral, setReferral] = useState<MyReferral | null>(null);
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      api
        .getMyReferral({})
        .then((r) => {
          if (!cancelled) setReferral(r);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, []),
  );
  const referralValue = referral
    ? referral.bound
      ? (referral.partnerName ?? referral.code ?? 'Linked')
      : 'Enter code'
    : undefined;

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Pressable
          style={styles.backButton}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/passenger/home'))}
          hitSlop={12}
        >
          <Text style={styles.backText}>←</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Settings</Text>
        <View style={{ width: 32 }} />
      </View>

      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.sectionLabel}>YOUR PROFILE</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <Text style={styles.rowIcon}>👤</Text>
            <TextInput
              style={styles.nameInput}
              value={name}
              onChangeText={setName}
              placeholder="Your name"
              placeholderTextColor={colors.muted}
              maxLength={40}
              autoCapitalize="words"
              returnKeyType="done"
              onSubmitEditing={() => nameChanged && void saveName()}
            />
            {nameChanged ? (
              <Pressable style={styles.saveBtn} onPress={() => void saveName()} disabled={savingProfile}>
                {savingProfile ? (
                  <ActivityIndicator size="small" color={colors.btnText} />
                ) : (
                  <Text style={styles.saveTxt}>Save</Text>
                )}
              </Pressable>
            ) : null}
          </View>
          <View style={styles.divider} />
          <View style={styles.row}>
            <Text style={styles.rowIcon}>⚧</Text>
            <Text style={styles.rowLabel}>Gender</Text>
            {genderSet ? (
              <Text style={styles.rowValue}>{gender === 'male' ? 'Male' : 'Female'} 🔒</Text>
            ) : (
              <View style={styles.genderChips}>
                {(['male', 'female'] as const).map((g) => (
                  <Pressable key={g} style={styles.genderChip} onPress={() => chooseGender(g)}>
                    <Text style={styles.genderChipTxt}>{g === 'male' ? '♂ Male' : '♀ Female'}</Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        </View>
        <Text style={styles.hint}>
          {genderSet
            ? 'Your gender decides which shared rides you can join, so it is locked. If it is wrong, contact Support.'
            : 'Choose your gender once — it decides which shared rides (like women only) you can join.'}
        </Text>
        {genderSet ? (
          <Pressable onPress={() => router.push('/support')} hitSlop={6}>
            <Text style={styles.supportLink}>Contact Support ›</Text>
          </Pressable>
        ) : null}

        <Text style={styles.sectionLabel}>ACCOUNT</Text>
        <View style={styles.card}>
          <Row icon="📧" label="Email" value={user?.email ?? '—'} />
          <View style={styles.divider} />
          <Row icon="🎫" label="Account type" value={role ?? 'passenger'} />
        </View>

        {/* Where someone handed an ambassador's code enters it. Its own
            section so nobody has to hunt for it. */}
        <Text style={styles.sectionLabel}>REFERRAL</Text>
        <View style={styles.card}>
          <Row
            icon="🎁"
            label="Referral code"
            value={referralValue}
            onPress={() => router.push('/referral-code')}
          />
        </View>
        <Text style={styles.hint}>
          {referral?.bound
            ? `You used ${referral.partnerName ?? 'someone'}'s code — your fares never change because of it.`
            : 'Got a 5-digit code from a Velocity Rides ambassador? Riders and drivers enter it here.'}
        </Text>

        <Text style={styles.sectionLabel}>PREFERENCES</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <Text style={styles.rowIcon}>🔔</Text>
            <Text style={styles.rowLabel}>Push notifications</Text>
            <Switch
              value={push}
              onValueChange={setPush}
              trackColor={{ true: colors.primary, false: colors.border }}
              thumbColor="#fff"
            />
          </View>
          <View style={styles.divider} />
          <View style={styles.row}>
            <Text style={styles.rowIcon}>🌙</Text>
            <Text style={styles.rowLabel}>Dark mode</Text>
            <Switch
              value={dark}
              onValueChange={handleThemeToggle}
              trackColor={{ true: colors.primary, false: colors.border }}
              thumbColor="#fff"
            />
          </View>
          <View style={styles.divider} />
          {/* Language switch — one tap, no picker. The row names the language
              you'd GET, in that language, so the button explains itself; the
              raw <RNText> keeps "English" out of the translator, which would
              otherwise render it as "انگریزی" for the one user who needs to
              read it in Latin script. */}
          <Pressable
            style={styles.row}
            onPress={() => {
              toggleLanguage().catch(() => {});
            }}
            accessibilityLabel={`Switch to ${otherLanguageLabel()}`}
          >
            <Text style={styles.rowIcon}>🌐</Text>
            <Text style={styles.rowLabel}>Language</Text>
            <RNText style={styles.langValue}>{otherLanguageLabel()}</RNText>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
        </View>
        <Text style={styles.hint}>Tap Language to switch the whole app instantly.</Text>

        {/* Drivers only. The car a driver is in today is not a signup detail —
            it changes, and when it does the plate on the passenger's screen has
            to change with it. The cog on /driver/home lands here, so this is
            where a driver looks for it. */}
        {role === 'driver' && (
          <>
            <Text style={styles.sectionLabel}>YOUR CAR</Text>
            <View style={styles.card}>
              <Row
                icon="🚗"
                label={driverProfile?.vehicleLabel ?? 'Your cars'}
                value={driverProfile?.plate ?? undefined}
                onPress={() => router.push('/driver/vehicles')}
              />
              <View style={styles.divider} />
              <Row
                icon="📸"
                label="Car photo verification"
                value={carCheck.needsPhoto ? 'Needed' : 'Confirmed'}
                onPress={() => router.push('/driver/car-verification')}
              />
            </View>
            <Text style={styles.hint}>
              {carCheck.needsPhoto
                ? 'Take a photo of the car you are driving before you go online — it is what stands behind the plate your passenger is watching for.'
                : 'Confirmed. We will tell you when a fresh photo is needed, and straight away if you switch cars.'}
            </Text>
          </>
        )}

        {/* Drivers only. WhatsApp is the one way to reach a driver whose app is
            closed — which is exactly when they are missing fares. This row
            navigates rather than toggling in place: the number matters as much
            as the switch (a driver's WhatsApp is often a different SIM), and
            one screen owning both is what stops the two from disagreeing. */}
        {role === 'driver' && (
          <>
            <Text style={styles.sectionLabel}>RIDE ALERTS</Text>
            <View style={styles.card}>
              <Row
                icon="💬"
                label="WhatsApp ride alerts"
                value={waOptIn ? `On · ${waNumberLabel}` : 'Off'}
                onPress={() => router.push('/driver/whatsapp-alerts')}
              />
            </View>
            <Text style={styles.hint}>
              {waOptIn
                ? 'When the app is closed and a ride comes up near you, we send one WhatsApp message so you can open it. Never while you are already in the app. A few a day at most, and nothing between 10pm and 7am.'
                : 'A closed app receives no notifications. Turn this on and we will WhatsApp you instead when a ride comes up nearby.'}
            </Text>
          </>
        )}

        <Text style={styles.sectionLabel}>SUPPORT</Text>
        <View style={styles.card}>
          <Row icon="🎧" label="Contact support" onPress={() => router.push('/passenger/support-chat')} />
          <View style={styles.divider} />
          <Row icon="📄" label="Privacy Policy" onPress={() => openLegal(PRIVACY_URL)} />
          <View style={styles.divider} />
          <Row icon="📜" label="Terms of Service" onPress={() => openLegal(TERMS_URL)} />
          <View style={styles.divider} />
          {/* In-app, not a link out: App Store guideline 5.1.1(v) treats a web
              page as no deletion path at all. Drivers reach this same screen —
              the header cog on /driver/home routes here. */}
          <Row icon="🗑️" label="Delete my account" danger onPress={() => router.push('/passenger/delete-account')} />
        </View>

        <View style={[styles.card, { marginTop: 16 }]}>
          <Row icon="🚪" label="Sign out" danger onPress={signOut} />
          <Row icon="🔒" label="Sign out of all devices" danger onPress={() => Alert.alert(
            'Sign out of all devices?', 'Every device will need a code and your PIN next time.',
            [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: signOutAll }],
          )} />
        </View>

        <Text style={styles.version}>
          Velocity Rides v{Constants.expoConfig?.version ?? '1.0.0'}
        </Text>
      </ScrollView>

    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backButton: { width: 32 },
  backText: { fontSize: 24, color: colors.text },
  headerTitle: { fontSize: 18, fontWeight: '800', color: colors.text },
  container: { padding: 16, gap: 8 },
  sectionLabel: { fontSize: 12, fontWeight: '800', color: colors.muted, marginTop: 12, marginLeft: 4, letterSpacing: 0.5 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 15 },
  rowIcon: { fontSize: 18, width: 24, textAlign: 'center' },
  rowLabel: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  rowValue: { fontSize: 14, color: colors.muted },
  chevron: { fontSize: 22, color: colors.muted },
  divider: { height: 1, backgroundColor: colors.border, marginLeft: 52 },
  hint: { fontSize: 11, color: colors.muted, lineHeight: 16, marginLeft: 4, marginTop: -2 },
  nameInput: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text, paddingVertical: 0 },
  saveBtn: {
    minWidth: 60, height: 32, borderRadius: 10, paddingHorizontal: 12,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.btnBg,
  },
  saveTxt: { fontSize: 13, fontWeight: '900', color: colors.btnText },
  genderChips: { flexDirection: 'row', gap: 8 },
  genderChip: {
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999,
    borderWidth: 1.5, borderColor: colors.primary,
  },
  genderChipTxt: { fontSize: 13, fontWeight: '800', color: colors.primary },
  supportLink: { fontSize: 12.5, fontWeight: '800', color: colors.primary, marginLeft: 4 },
  version: { textAlign: 'center', color: colors.muted, fontSize: 12, marginTop: 20 },

  /* The language the switch would take you to — same weight as a row value,
     tinted so it reads as the action rather than the current setting. */
  langValue: { fontSize: 15, fontWeight: '700', color: colors.primary },
}));
