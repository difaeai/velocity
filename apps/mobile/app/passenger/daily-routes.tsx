import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../../src/ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';

import { db } from '../../src/firebase';
import { useAuth } from '../../src/auth/AuthContext';
import { usePassengerTrips, usePoolMemberTrips } from '../../src/hooks/passenger';
import { clockTime } from '../../src/lib/rideSearch';
import { colors } from '../../src/config';
import { themed } from '../../src/theme';
import { RIDE_TYPE_LABELS, type Trip, type TripStatus } from '../../src/domain/types';
import { SkeletonRows } from '../../src/ui/states';

type PlaceCategory = 'home' | 'work' | 'other';
type Tab = 'history' | 'records' | 'places';

const TABS: [Tab, string][] = [
  ['history', 'History'],
  ['records', 'Records'],
  ['places', 'Places'],
];

/** How long a ride's dash cam video is kept after it ends — backend domain/dashcam DASHCAM_KEEP_MS. */
const RECORD_KEEP_MS = 24 * 60 * 60 * 1000;

interface TravelRecord {
  trip: Trip;
  live: boolean;
  /** This rider's own ride, not the car's: their start and their drop-off where those exist. */
  fromMs: number | null;
  toMs: number | null;
  expiresMs: number | null;
}

/**
 * The rides of the last 24 hours that still have video — the rider's travel
 * record, there to look back at (or keep a marked copy of) after an emergency.
 */
function travelRecords(trips: Trip[], uid: string | undefined, now: number): TravelRecord[] {
  const ms = (t?: { seconds: number } | null) => (t?.seconds ? t.seconds * 1000 : null);
  return trips
    .filter((t) => !uid || !t.poolNoShows?.includes(uid))
    .map((t) => {
      const seats: { uid: string; boardedAt?: { seconds: number } | null; droppedAt?: { seconds: number } | null }[] =
        t.poolRiders?.length ? t.poolRiders : t.poolRoster ?? [];
      const seat = seats.find((s) => s.uid === uid);
      const completedMs = ms(t.completedAt);
      return {
        trip: t,
        live: t.status === 'in_progress',
        fromMs: ms(seat?.boardedAt) ?? ms(t.startedAt),
        toMs: ms(seat?.droppedAt) ?? completedMs,
        expiresMs: completedMs ? completedMs + RECORD_KEEP_MS : null,
      };
    })
    .filter((r) => r.live || (r.trip.status === 'completed' && r.expiresMs !== null && r.expiresMs > now))
    .sort((a, b) => (b.toMs ?? Infinity) - (a.toMs ?? Infinity));
}

interface SavedPlace {
  id: string;
  category: PlaceCategory;
  label: string;
  address: string;
  createdAt: Timestamp | null;
}

const CATEGORIES: { key: PlaceCategory; icon: string; color: string; label: string }[] = [
  { key: 'home',  icon: '🏠', color: '#3b82f6', label: 'Home'  },
  { key: 'work',  icon: '💼', color: '#f59e0b', label: 'Work'  },
  { key: 'other', icon: '📍', color: colors.primary, label: 'Other' },
];

const DEFAULT_PLACE_LABELS: Record<PlaceCategory, string> = {
  home:  'Home',
  work:  'Work',
  other: 'Saved Place',
};

const STATUS_META: Record<TripStatus, { label: string; color: string }> = {
  requested: { label: 'Finding driver', color: '#ccff00' },
  matched: { label: 'Driver assigned', color: '#ccff00' },
  arriving: { label: 'On the way', color: '#ccff00' },
  arrived: { label: 'Driver arrived', color: '#ccff00' },
  in_progress: { label: 'In progress', color: '#ccff00' },
  completed: { label: 'Completed', color: '#10b981' },
  cancelled: { label: 'Cancelled', color: '#ef4444' },
  merged: { label: 'Moved to shared ride', color: '#ccff00' },
};

export default function DailyRoutesScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { trips, loading: tripsLoading } = usePassengerTrips(user?.uid);
  // Somebody else's shared ride they rode in is part of their travel record too.
  const memberTrips = usePoolMemberTrips(user?.uid);
  const records = travelRecords(
    [...trips, ...memberTrips.filter((m) => !trips.some((t) => t.id === m.id))],
    user?.uid,
    Date.now(),
  );

  // The screen is "Ride History": the rides, their dash cam video and the
  // rider's saved addresses. It no longer edits routes at all (owner,
  // 2026-12-05) — a route is saved in ONE place in this app, My Routes on
  // app/passenger/daily-travel.tsx, which is what home's tile opens. A `?tab=`
  // is read once as the initial value: a later param change must never move the
  // tab under someone who has since picked another.
  const { tab: tabParam } = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(() =>
    TABS.some(([t]) => t === tabParam) ? (tabParam as Tab) : 'history',
  );
  const [places, setPlaces] = useState<SavedPlace[]>([]);
  const [loading, setLoading] = useState(true);

  // Places editor modal state
  const [showPlacesModal, setShowPlacesModal] = useState(false);
  const [editPlace, setEditPlace] = useState<SavedPlace | null>(null);
  const [placeCategory, setPlaceCategory] = useState<PlaceCategory>('other');
  const [placeLabel, setPlaceLabel] = useState('');
  const [placeAddress, setPlaceAddress] = useState('');
  const [savingPlace, setSavingPlace] = useState(false);

  useEffect(() => {
    if (!user?.uid) return;
    const q = query(
      collection(db, 'users', user.uid, 'savedPlaces'),
      orderBy('createdAt', 'asc'),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setPlaces(snap.docs.map(d => ({ id: d.id, ...d.data() } as SavedPlace)));
        setLoading(false);
      },
      () => setLoading(false),
    );
    return unsub;
  }, [user?.uid]);

  function openAddPlace() {
    setEditPlace(null);
    setPlaceCategory('other');
    setPlaceLabel('');
    setPlaceAddress('');
    setShowPlacesModal(true);
  }

  function openEditPlace(place: SavedPlace) {
    setEditPlace(place);
    setPlaceCategory(place.category);
    setPlaceLabel(place.label);
    setPlaceAddress(place.address);
    setShowPlacesModal(true);
  }

  async function savePlace() {
    if (!placeAddress.trim()) { Alert.alert('Missing', 'Enter an address.'); return; }
    if (!user?.uid) return;

    setSavingPlace(true);
    const finalLabel = placeLabel.trim() || DEFAULT_PLACE_LABELS[placeCategory];
    try {
      if (editPlace) {
        await updateDoc(doc(db, 'users', user.uid, 'savedPlaces', editPlace.id), {
          category: placeCategory,
          label:   finalLabel,
          address: placeAddress.trim(),
        });
      } else {
        await addDoc(collection(db, 'users', user.uid, 'savedPlaces'), {
          category: placeCategory,
          label:     finalLabel,
          address:   placeAddress.trim(),
          createdAt: Timestamp.now(),
        });
      }
      setShowPlacesModal(false);
    } catch (e: unknown) {
      Alert.alert('Error', (e as { message?: string }).message ?? 'Failed to save place.');
    } finally {
      setSavingPlace(false);
    }
  }

  async function deletePlace(place: SavedPlace) {
    if (!user?.uid) return;
    Alert.alert(
      'Delete Place',
      `Remove "${place.label}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteDoc(doc(db, 'users', user.uid!, 'savedPlaces', place.id));
            } catch {
              Alert.alert('Error', 'Failed to delete place.');
            }
          },
        },
      ],
    );
  }

  const isLoading = tab === 'history' || tab === 'records' ? tripsLoading : loading;

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Pressable
          style={styles.backBtn}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/passenger/home'))}
          hitSlop={12}
        >
          <Text style={styles.backTxt}>←</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Ride History</Text>
        {tab === 'places' && (
          <Pressable style={styles.addBtn} onPress={openAddPlace} hitSlop={8}>
            <Text style={styles.addBtnTxt}>+ Add</Text>
          </Pressable>
        )}
        {(tab === 'history' || tab === 'records') && <View style={{ width: 40 }} />}
      </View>

      {/* Tab Navigation */}
      <View style={styles.tabBar}>
        {TABS.map(([key, label]) => (
          <Pressable key={key} style={[styles.tab, tab === key && styles.tabActive]} onPress={() => setTab(key)}>
            <Text style={[styles.tabText, tab === key && styles.tabTextActive]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      {isLoading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <SkeletonRows />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {tab === 'history' && (
            <>
              {trips.length === 0 ? (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyIcon}>🛺</Text>
                  <Text style={styles.emptyTitle}>No rides yet</Text>
                  <Text style={styles.emptyDesc}>Your trips will show up here once you book one.</Text>
                  <Pressable style={styles.emptyBtn} onPress={() => router.replace('/passenger/home')}>
                    <Text style={styles.emptyBtnTxt}>Book a ride</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={styles.tripsList}>
                  {trips.map((t) => {
                    const meta = STATUS_META[t.status];
                    return (
                      <Pressable key={t.id} style={styles.tripCard} onPress={() => router.push(`/passenger/trip/${t.id}`)}>
                        <View style={styles.tripTop}>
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
                        <View style={styles.tripBottom}>
                          <Text style={styles.fare}>{t.fare ?? t.offeredFare} PKR</Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </>
          )}

          {tab === 'records' && (
            <>
              <Text style={styles.intro}>
                The dash cam video of your own time in the car, from when your ride started to when it
                ended. Each ride&apos;s video is kept for 24 hours — watch it, or download a copy marked
                &quot;Velocity Rides Travel Proof&quot; to keep in case you ever need it.
              </Text>

              {records.length === 0 ? (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyIcon}>🎥</Text>
                  <Text style={styles.emptyTitle}>No records right now</Text>
                  <Text style={styles.emptyDesc}>
                    A ride&apos;s dash cam video shows here while it runs and for 24 hours after it ends.
                  </Text>
                </View>
              ) : (
                <View style={styles.tripsList}>
                  {records.map((r) => (
                    <Pressable
                      key={r.trip.id}
                      style={styles.tripCard}
                      onPress={() => router.push(`/dashcam/${r.trip.id}`)}
                      accessibilityRole="button"
                      accessibilityLabel={`Dash cam record of your ${RIDE_TYPE_LABELS[r.trip.rideType]}. Watch or download.`}
                    >
                      <View style={styles.tripTop}>
                        <Text style={styles.rideType}>{RIDE_TYPE_LABELS[r.trip.rideType]}</Text>
                        <View style={[styles.statusPill, { borderColor: r.live ? colors.danger : colors.primary }]}>
                          <Text style={[styles.statusText, { color: r.live ? colors.danger : colors.primary }]}>
                            {r.live ? '● Recording' : `Kept until ${clockTime(r.expiresMs ?? 0)}`}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.recordSpan}>
                        {r.fromMs ? clockTime(r.fromMs) : 'Start'} → {r.live ? 'now' : r.toMs ? clockTime(r.toMs) : 'end'}
                        {r.fromMs ? ` · ${new Date(r.fromMs).toDateString()}` : ''}
                      </Text>
                      <View style={styles.routeRow}>
                        <Text style={styles.routeDot}>👤</Text>
                        <Text style={styles.routeText} numberOfLines={1}>{r.trip.pickup?.address ?? 'Pickup'}</Text>
                      </View>
                      <View style={styles.routeRow}>
                        <Text style={styles.routeDot}>🏁</Text>
                        <Text style={styles.routeText} numberOfLines={1}>{r.trip.dropoff?.address ?? 'Drop-off'}</Text>
                      </View>
                      <View style={styles.tripBottom}>
                        <Text style={styles.fare}>Watch & download ›</Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              )}
            </>
          )}

          {tab === 'places' && (
            <>
              <Text style={styles.intro}>
                Save your frequently visited places — home, work, or anywhere else. Quick access when booking a ride.
              </Text>

              {places.length === 0 ? (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyIcon}>📍</Text>
                  <Text style={styles.emptyTitle}>No saved places yet</Text>
                  <Text style={styles.emptyDesc}>
                    Add your home, work, or other favorite locations for quick access.
                  </Text>
                  <Pressable style={styles.emptyBtn} onPress={openAddPlace}>
                    <Text style={styles.emptyBtnTxt}>Add your first place</Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  {places.map((place) => {
                    const cat = CATEGORIES.find(c => c.key === place.category);
                    return (
                      <View key={place.id} style={styles.placeCard}>
                        <View style={styles.placeTop}>
                          <View style={{ flex: 1 }}>
                            <View style={styles.placeIconRow}>
                              <Text style={styles.placeIcon}>{cat?.icon}</Text>
                              <Text style={styles.placeLabel}>{place.label}</Text>
                            </View>
                            <Text style={styles.placeAddress} numberOfLines={2}>{place.address}</Text>
                          </View>
                          <View style={{ flexDirection: 'row', gap: 8 }}>
                            <Pressable style={styles.editBtn} onPress={() => openEditPlace(place)} hitSlop={8}>
                              <Text style={styles.editBtnTxt}>Edit</Text>
                            </Pressable>
                            <Pressable style={styles.deleteBtn} onPress={() => deletePlace(place)} hitSlop={8}>
                              <Text style={styles.deleteBtnTxt}>✕</Text>
                            </Pressable>
                          </View>
                        </View>
                      </View>
                    );
                  })}

                  <Pressable style={styles.addMoreBtn} onPress={openAddPlace}>
                    <Text style={styles.addMoreTxt}>+ Add another place</Text>
                  </Pressable>
                </>
              )}
            </>
          )}
        </ScrollView>
      )}

      <Modal visible={showPlacesModal} transparent animationType="slide" onRequestClose={() => setShowPlacesModal(false)}>
        <View style={{ flex: 1 }}>
          <Pressable style={styles.modalOverlay} onPress={() => setShowPlacesModal(false)} />
          <View style={styles.modalSheet}>
            <View style={styles.modalHandle} />
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Text style={styles.modalTitle}>{editPlace ? 'Edit place' : 'Add place'}</Text>

              <Text style={styles.fieldLabel}>CATEGORY</Text>
              <View style={styles.categoryRow}>
                {CATEGORIES.map((cat) => (
                  <Pressable
                    key={cat.key}
                    style={[styles.categoryChip, placeCategory === cat.key && styles.categoryChipActive]}
                    onPress={() => setPlaceCategory(cat.key)}
                  >
                    <Text style={styles.categoryIcon}>{cat.icon}</Text>
                    <Text style={[styles.categoryLabel, placeCategory === cat.key && styles.categoryLabelActive]}>
                      {cat.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.fieldLabel}>LABEL</Text>
              <TextInput
                style={styles.fieldInput}
                value={placeLabel}
                onChangeText={setPlaceLabel}
                placeholder="e.g. My home"
                placeholderTextColor={colors.muted}
                maxLength={50}
              />

              <Text style={styles.fieldLabel}>ADDRESS</Text>
              <TextInput
                style={styles.fieldInput}
                value={placeAddress}
                onChangeText={setPlaceAddress}
                placeholder="Full address"
                placeholderTextColor={colors.muted}
                maxLength={200}
              />

              <Pressable style={[styles.saveBtn, savingPlace && { opacity: 0.5 }]} onPress={savePlace} disabled={savingPlace}>
                {savingPlace ? <ActivityIndicator color="#000" /> : <Text style={styles.saveBtnTxt}>{editPlace ? 'Save changes' : 'Add place'}</Text>}
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>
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
  backBtn: { width: 40 },
  backTxt: { fontSize: 24, color: colors.text },
  headerTitle: { fontSize: 17, fontWeight: '800', color: colors.text },
  addBtn: { backgroundColor: colors.primary, borderRadius: 99, paddingHorizontal: 14, paddingVertical: 6 },
  addBtnTxt: { fontSize: 13, fontWeight: '900', color: '#000' },

  tabBar: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.background,
  },
  tab: {
    flex: 1,
    paddingVertical: 12,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
    alignItems: 'center',
  },
  tabActive: {
    borderBottomColor: colors.primary,
  },
  tabText: { fontSize: 13, fontWeight: '600', color: colors.muted },
  tabTextActive: { color: colors.primary, fontWeight: '800' },

  content: { padding: 16, gap: 10, paddingBottom: 40 },
  intro: { fontSize: 13, color: colors.muted, lineHeight: 19, marginBottom: 4 },

  emptyState: { alignItems: 'center', paddingTop: 50, paddingHorizontal: 32, gap: 12 },
  emptyIcon: { fontSize: 52 },
  emptyTitle: { fontSize: 18, fontWeight: '800', color: colors.text, textAlign: 'center' },
  emptyDesc: { fontSize: 14, color: colors.muted, textAlign: 'center', lineHeight: 20 },
  emptyBtn: { height: 50, backgroundColor: colors.primary, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, marginTop: 8 },
  emptyBtnTxt: { fontSize: 15, fontWeight: '900', color: '#000' },



  editBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: colors.border },
  editBtnTxt: { fontSize: 12, fontWeight: '700', color: colors.text },
  deleteBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: 'rgba(239,68,68,0.10)', borderWidth: 1, borderColor: colors.danger + '40' },
  deleteBtnTxt: { fontSize: 12, fontWeight: '900', color: colors.danger },

  addMoreBtn: {
    height: 52,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  addMoreTxt: { fontSize: 14, fontWeight: '700', color: colors.muted },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  modalSheet: {
    maxHeight: '88%',
    backgroundColor: colors.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    padding: 20,
    paddingBottom: 34,
  },
  modalHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.border, alignSelf: 'center', marginBottom: 10 },
  modalTitle: { fontSize: 18, fontWeight: '800', color: colors.text, marginBottom: 4 },

  fieldLabel: { fontSize: 11, fontWeight: '800', color: colors.muted, letterSpacing: 0.6, marginTop: 12 },
  fieldInput: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: colors.text,
    marginTop: 6,
  },




  saveBtn: { height: 52, backgroundColor: colors.primary, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  saveBtnTxt: { fontSize: 16, fontWeight: '900', color: '#000' },

  // History/Trips styles
  tripsList: { gap: 12 },
  tripCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 8,
  },
  tripTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rideType: { fontSize: 16, fontWeight: '800', color: colors.text },
  statusPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  statusText: { fontSize: 11, fontWeight: '800' },
  routeRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  routeDot: { fontSize: 13 },
  routeText: { flex: 1, fontSize: 13, color: colors.muted },
  tripBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  fare: { fontSize: 16, fontWeight: '900', color: colors.primary },
  recordSpan: { fontSize: 13, fontWeight: '700', color: colors.text },

  // Saved Places styles
  placeCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 8,
  },
  placeTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  placeIconRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  placeIcon: { fontSize: 20 },
  placeLabel: { fontSize: 15, fontWeight: '800', color: colors.text, flex: 1 },
  placeAddress: { fontSize: 13, color: colors.muted },

  categoryRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  categoryChip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  categoryChipActive: { borderColor: colors.primary, backgroundColor: colors.primary + '20' },
  categoryIcon: { fontSize: 22, marginBottom: 4 },
  categoryLabel: { fontSize: 12, fontWeight: '600', color: colors.muted },
  categoryLabelActive: { color: colors.primary, fontWeight: '700' },
}));
