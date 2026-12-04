import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../src/ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { useAuth } from '../../src/auth/AuthContext';
import { usePassengerTrips } from '../../src/hooks/passenger';
import { colors } from '../../src/config';
import { themed } from '../../src/theme';
import { RIDE_TYPE_LABELS, type TripStatus } from '../../src/domain/types';
import { SkeletonRows } from '../../src/ui/states';
import { ListAd } from '../../src/ui/ListAd';

const STATUS_META: Record<TripStatus, { label: string; color: string }> = {
  requested: { label: 'Finding driver', color: '#ccff00' },
  matched: { label: 'Driver assigned', color: '#ccff00' },
  arriving: { label: 'On the way', color: '#ccff00' },
  arrived: { label: 'Driver arrived', color: '#ccff00' },
  in_progress: { label: 'In progress', color: '#ccff00' },
  completed: { label: 'Completed', color: '#10b981' },
  cancelled: { label: 'Cancelled', color: '#ef4444' },
  // Picked up onto a driver's pool along their route — the ride carries on over
  // on their trip, so this entry is history, not a live ride.
  merged: { label: 'Moved to shared ride', color: '#ccff00' },
};

const ACTIVE = new Set<TripStatus>(['requested', 'matched', 'arriving', 'arrived', 'in_progress']);

export default function Activity() {
  const router = useRouter();
  const { user } = useAuth();
  const { trips, loading } = usePassengerTrips(user?.uid);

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
        <Text style={styles.headerTitle}>Your rides</Text>
        <View style={{ width: 32 }} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <SkeletonRows />
        </View>
      ) : trips.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.emptyEmoji}>🛺</Text>
          <Text style={styles.emptyTitle}>No rides yet</Text>
          <Text style={styles.emptySub}>Your trips will show up here once you book one.</Text>
          <Pressable style={styles.bookBtn} onPress={() => router.replace('/passenger/home')}>
            <Text style={styles.bookBtnText}>Book a ride</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.list}>
          {trips.map((t, i) => {
            const meta = STATUS_META[t.status];
            const live = ACTIVE.has(t.status);
            const card = (
              <Pressable key={t.id} style={styles.card} onPress={() => router.push(`/passenger/trip/${t.id}`)}>
                <View style={styles.cardTop}>
                  <Text style={styles.rideType}>{RIDE_TYPE_LABELS[t.rideType]}</Text>
                  <View style={[styles.statusPill, { borderColor: meta.color }]}>
                    <Text style={[styles.statusText, { color: meta.color }]}>{meta.label}</Text>
                  </View>
                </View>
                <View style={styles.routeRow}>
                  <Text style={styles.routeDot}>👤</Text>
                  <Text style={styles.routeText} numberOfLines={1}>
                    {t.pickup?.address ?? 'Pickup'}
                  </Text>
                </View>
                <View style={styles.routeRow}>
                  <Text style={styles.routeDot}>🏁</Text>
                  <Text style={styles.routeText} numberOfLines={1}>
                    {t.dropoff?.address ?? 'Drop-off'}
                  </Text>
                </View>
                <View style={styles.cardBottom}>
                  <Text style={styles.fare}>{t.fare ?? t.offeredFare} PKR</Text>
                  {live ? <Text style={styles.resume}>Tap to resume →</Text> : null}
                </View>
              </Pressable>
            );
            // One card, after the third trip: far enough down that the screen
            // opens on the rider's own history, and only on a list long enough
            // to have scrolled. A second one lower down would be two ads in a
            // list of maybe six real rows.
            return i === 2 && trips.length > 3 ? (
              <View key={`${t.id}-with-ad`}>
                {card}
                <ListAd />
              </View>
            ) : (
              card
            );
          })}
        </ScrollView>
      )}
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
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30, gap: 8 },
  emptyEmoji: { fontSize: 44, marginBottom: 4 },
  emptyTitle: { fontSize: 18, fontWeight: '800', color: colors.text },
  emptySub: { fontSize: 14, color: colors.muted, textAlign: 'center' },
  bookBtn: {
    marginTop: 16,
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingHorizontal: 26,
    paddingVertical: 14,
  },
  bookBtnText: { color: '#000', fontWeight: '900', fontSize: 15 },
  list: { padding: 16, gap: 12 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 8,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rideType: { fontSize: 16, fontWeight: '800', color: colors.text },
  statusPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  statusText: { fontSize: 11, fontWeight: '800' },
  routeRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  routeDot: { fontSize: 13 },
  routeText: { flex: 1, fontSize: 13, color: colors.muted },
  cardBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  fare: { fontSize: 16, fontWeight: '900', color: colors.primary },
  resume: { fontSize: 12, fontWeight: '700', color: colors.text },
}));
