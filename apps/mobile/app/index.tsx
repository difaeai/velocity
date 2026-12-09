import { useEffect, useState } from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { doc, getDoc } from 'firebase/firestore';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { useAuth } from '../src/auth/AuthContext';
import { db } from '../src/firebase';
import { Text } from '../src/ui/Text';
import { themed } from '../src/theme';
import { welcomeSeenKey } from '../src/onboarding/welcomeSeen';
import { usernameDoneKey } from '../src/lib/username';
import { driverEntryRoute } from '../src/lib/driverEntryRoute';

/** Entry route: sends the user to the right experience based on auth + role. */
export default function Index() {
  const { initializing, user, role, refreshRole } = useAuth();
  const driverEntry = useLocalSearchParams<{ entry?: string }>().entry === 'driver';
  const entryParams = driverEntry ? { entry: 'driver' } : {};
  const [driverRoute, setDriverRoute] = useState<ReturnType<typeof driverEntryRoute>>('/passenger/become-driver/checklist');
  const [checkedUid, setCheckedUid] = useState<string | null>(null);
  const [failedUid, setFailedUid] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [profileComplete, setProfileComplete] = useState(false);
  // Whether this account has claimed a username yet — how fleet-mates add each
  // other. Asked on the same screen as the profile, right after sign-up.
  const [hasUsername, setHasUsername] = useState(false);
  // Driver application status (drivers/{uid}.verificationStatus). A "pending"
  // applicant is sent to the submitted-status screen so they always land back
  // on it until an admin approves them.
  const [driverStatus, setDriverStatus] = useState<string | null>(null);
  const [welcomeSeen, setWelcomeSeen] = useState(false);

  useEffect(() => {
    let active = true;
    setCheckedUid(null);
    setFailedUid(null);
    if (!user) return;
    async function check() {
      const key = `onboarding_done_${user!.uid}`;
      const unameKey = usernameDoneKey(user!.uid);
      const [driver, profile, local, localUname, seen] = await Promise.all([
        getDoc(doc(db, 'drivers', user!.uid)).catch(() => null),
        getDoc(doc(db, 'users', user!.uid)).catch(() => null),
        AsyncStorage.getItem(key).catch(() => null),
        AsyncStorage.getItem(unameKey).catch(() => null),
        AsyncStorage.getItem(welcomeSeenKey(user!.uid)).catch(() => null),
      ]);
      if (!active) return;
      setWelcomeSeen(seen === '1');
      setDriverStatus(driver?.get('verificationStatus') ?? null);
      if (driverEntry) {
        if (!driver) { setFailedUid(user!.uid); return; }
        const route = driverEntryRoute(driver.data());
        if (route === '/driver/home' && role !== 'driver') await refreshRole();
        if (!active) return;
        setDriverRoute(route);
      }
      if (driverEntry || driver?.exists()) {
        setProfileComplete(true);
        setHasUsername(true);
        setCheckedUid(user!.uid);
        return;
      }
      if (local === '1' && localUname === '1') {
        setProfileComplete(true);
        setHasUsername(true);
        setCheckedUid(user!.uid);
        return;
      }

      // Slow path: ask Firestore. One read answers both questions.
      try {
        const snap = profile;
        if (!snap) { setFailedUid(user!.uid); return; }
        if (!active) return;
        const data = snap.data();
        const named = !!data?.username;
        setHasUsername(named);
        if (named) AsyncStorage.setItem(unameKey, '1').catch(() => {});
        // Accept as complete if any field written by the onboarding form exists.
        // profileComplete is the canonical flag. name / dob / gender (not the
        // trigger default 'unspecified') are fallbacks for older accounts.
        const done = snap.exists() && (
          data?.profileComplete === true ||
          !!data?.name ||
          !!data?.dob ||
          (!!data?.gender && data.gender !== 'unspecified')
        );
        setProfileComplete(done);
        // Persist locally so a future Firestore failure doesn't re-trigger this.
        if (done) AsyncStorage.setItem(key, '1').catch(() => {});
      } catch {
        if (active) setFailedUid(user!.uid);
        return;
      }
      setCheckedUid(user!.uid);
    }

    void check().catch(() => { if (active) setFailedUid(user!.uid); });
    return () => { active = false; };
  }, [user?.uid, retry, driverEntry]);

  // A bare colour, deliberately.
  //
  // The animated brand splash used to live here and painted only half the
  // screen on iOS. It is now an overlay in the root layout (src/ui/BrandSplash)
  // that sizes itself from the screen edges instead of this route's layout, so
  // this route only holds the splash colour while auth resolves underneath it.
  // Do not move the splash back into a route.
  if (initializing) return <View style={styles.container} />;
  if (!user) return <Redirect href={{ pathname: '/auth/sign-in', params: entryParams }} />;
  if (failedUid === user.uid) return <View style={styles.container}>
    <Text style={{ color: 'white' }}>Could not load your profile.</Text>
    <Pressable onPress={() => setRetry(v => v + 1)}><Text style={{ color: '#ccff00', padding: 14 }}>Try again</Text></Pressable>
  </View>;
  if (checkedUid !== user.uid) return <View style={styles.container} />;
  // Approved drivers go straight to their dashboard — they never sign in again,
  // and nothing (a username included) stands between a driver and their work.
  // Every account signed up as a rider first, on the screen below.
  if (role === 'driver') return <Redirect href="/driver/home" />;
  // Straight after sign-up: username, photo, name, gender and date of birth on
  // ONE screen. An older account is only asked for whichever part it lacks.
  if (!welcomeSeen && !hasUsername && !profileComplete) return <Redirect href={{ pathname: '/welcome', params: entryParams }} />;
  if (!hasUsername || !profileComplete) {
    return (
      <Redirect
        href={{
          pathname: '/onboarding',
          params: { ...entryParams, username: hasUsername ? '0' : '1', profile: profileComplete ? '0' : '1' },
        }}
      />
    );
  }
  // A submitted (pending) driver applicant waits on the status screen.
  if (driverEntry) return <Redirect href={driverRoute} />;
  if (driverStatus === 'pending') return <Redirect href="/passenger/become-driver/submitted" />;
  return <Redirect href="/passenger/home" />;
}

const styles = themed(() => StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    // Matches the native splash's backgroundColor in app.json exactly, so the
    // handover from it is invisible.
    backgroundColor: '#101211',
  },
}));

