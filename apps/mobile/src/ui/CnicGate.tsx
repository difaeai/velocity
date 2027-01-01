/**
 * "Upload your CNIC" — the safety ask every rider meets, and the red marker
 * that stays until they answer it.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * Velocity's promise is that everyone in the car is a known person. That is
 * only true if we know who the riders are, so the card is asked for at sign-in
 * rather than at the courier counter — where it used to live, and where most
 * riders never went (see app/passenger/verify-cnic.tsx and backend users/cnic.ts).
 *
 * ── It stops the ride ──────────────────────────────────────────────────────
 * Owner, 2026-12-31: "cnic k baghair ride nae honi chahiye". So no card, no
 * booking — on the server, in assertRiderCanBook and the four booking paths
 * that do not go through it. The dialog still has a cross, and the cross still
 * works, because being refused a ride is a thing a rider should meet with the
 * reason already on screen rather than as a dead button: closing it leaves a
 * red pill on the map and a red bar over "Where to?", and from there every ride
 * tile goes to the upload screen instead of to a fare they cannot pay.
 *
 * Everything the client does here is a courtesy — the gate is the server's. The
 * app only spares the rider naming a destination, a fare and a payment method
 * before being turned away at the end.
 *
 * ── When the red clears ────────────────────────────────────────────────────
 * The moment the card is accepted — not when an admin gets to it. The server
 * reads the expiry off the front at submit and answers straight away: a card
 * that has run out comes back `rejected` with the date, and the red stays and
 * says why; anything else is `pending`, which is the rider's part done. The
 * admin review behind `pending` still gates couriers, and only couriers.
 *
 * ── Colours ────────────────────────────────────────────────────────────────
 * Light-on-dark literals rather than theme tokens, for the same reason
 * ShareGenderSelector uses them: the pill floats over a dark map and the sheet
 * is dark in both themes, so `colors.text` would turn near-black on it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, StyleSheet, View } from 'react-native';

import { useAuth } from '../auth/AuthContext';
import { useCnicVerification } from '../hooks/passenger';
import { themed } from '../theme';
import { Text } from './Text';

/** Brand danger red, fixed: see the note on the colours at the top of this file. */
const RED = '#ef4444';

/**
 * Whether this rider still owes us a card.
 *
 * `undefined` is "still reading the profile" and must NOT count: a red warning
 * that fires on a slow connection is a red warning every rider sees. A rejected
 * card counts as owing one — that is the expired-card case, and it is the one
 * the red most needs to be shown for.
 */
export function useNeedsCnic(): boolean {
  const { user } = useAuth();
  const verification = useCnicVerification(user?.uid);
  if (verification === undefined) return false;
  return verification === null || verification.status === 'rejected';
}

/** Why the last card was sent back, when it was. Null otherwise. */
export function useCnicRejection(): string | null {
  const { user } = useAuth();
  const verification = useCnicVerification(user?.uid);
  if (verification?.status !== 'rejected') return null;
  return verification.rejectionReason ?? 'Please submit clearer photos of your CNIC.';
}

/**
 * The uid the dialog has already been shown to, for the life of this process.
 *
 * Module-level on purpose: home remounts whenever a rider comes back to it from
 * a trip or the drawer, and a dialog that reopened on every remount would be a
 * dialog nobody could get past. Keyed by uid rather than a bare flag so signing
 * out and in as somebody else asks again — that is a different rider's card.
 */
let askedFor: string | null = null;

/** Opens the dialog once per sign-in, and only while a card is still missing. */
export function useCnicAskOnLogin(): { open: boolean; dismiss: () => void } {
  const { user } = useAuth();
  const needs = useNeedsCnic();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!needs || !user?.uid || askedFor === user.uid) return;
    askedFor = user.uid;
    setOpen(true);
  }, [needs, user?.uid]);

  return { open, dismiss: useCallback(() => setOpen(false), []) };
}

/* ── The ask, at sign-in ───────────────────────────────────────────────────
   A full dialog rather than a pill, once, because the four things it has to
   say do not fit on a pill and a rider who has not read them has not been
   told. It closes to the pill below. ── */
export function CnicDialog({
  open,
  onClose,
  onUpload,
}: {
  open: boolean;
  onClose: () => void;
  onUpload: () => void;
}) {
  const rejection = useCnicRejection();
  const rise = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(rise, {
      toValue: open ? 1 : 0,
      duration: open ? 240 : 160,
      easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [open, rise]);

  const translateY = rise.interpolate({ inputRange: [0, 1], outputRange: [360, 0] });

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Animated.View style={[styles.sheetWrap, { transform: [{ translateY }] }]}>
          <View style={styles.sheet}>
            <View style={styles.grabber} />

            {/* The cross the owner asked for. It closes, it does not defer:
                the pill is already on the map behind this. */}
            <Pressable
              style={styles.close}
              onPress={onClose}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <Text style={styles.closeTxt}>✕</Text>
            </Pressable>

            <Text style={styles.title}>Please upload your CNIC</Text>
            <Text style={styles.body}>
              Both sides — front and back. A ride cannot be booked without it. It is for your own
              security, and your details stay private: your CNIC is never shown to your driver or
              to anyone you travel with.
            </Text>

            {rejection ? (
              <View style={styles.rejectBox}>
                <Text style={styles.rejectTxt}>{rejection}</Text>
              </View>
            ) : null}

            <View style={styles.pointCol}>
              <Point
                icon="🎥"
                title="Your ride is recorded for 24 hours"
                detail="Every ride is recorded and kept for 24 hours, then deleted automatically."
              />
              <Point
                icon="🔒"
                title="Nobody gets the footage — not you, not the driver"
                detail="The recording cannot be opened by you or by your driver. It is only ever looked at by Velocity, and only to settle a complaint."
              />
              <Point
                icon="⏱"
                title="Report any problem within 24 hours"
                detail="If anything at all goes wrong on a ride, file a complaint inside 24 hours so we can look at the recording and resolve it immediately. After 24 hours the recording is gone and we cannot."
              />
            </View>

            <Pressable
              style={({ pressed }) => [styles.cta, pressed && { opacity: 0.88 }]}
              onPress={onUpload}
              accessibilityRole="button"
              accessibilityLabel="Upload CNIC"
            >
              <Text style={styles.ctaTxt}>Upload CNIC</Text>
            </Pressable>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

function Point({ icon, title, detail }: { icon: string; title: string; detail: string }) {
  return (
    <View style={styles.point}>
      <Text style={styles.pointIcon}>{icon}</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.pointTitle}>{title}</Text>
        <Text style={styles.pointDetail}>{detail}</Text>
      </View>
    </View>
  );
}

/* ── The red marker on the map ─────────────────────────────────────────────
   What the cross leaves behind. Red and breathing while the card is missing,
   and gone entirely once it is in — there is no settled state for this one,
   unlike the sharing pill, because a card that is in has nothing left to say
   on the map. ── */
export function CnicWarningPill({ onPress }: { onPress: () => void }) {
  const needs = useNeedsCnic();
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!needs) {
      pulse.stopAnimation();
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1100,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 1100,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [needs, pulse]);

  if (!needs) return null;

  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.035] });

  return (
    <Animated.View style={{ transform: [{ scale }], alignSelf: 'flex-start' }}>
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [styles.pill, pressed && { opacity: 0.85 }]}
        accessibilityRole="button"
        accessibilityLabel="Upload your CNIC"
      >
        <Text style={styles.pillIcon}>!</Text>
        <Text style={styles.pillLabel} numberOfLines={2}>
          Upload your CNIC
        </Text>
        <View style={styles.pillCta}>
          <Text style={styles.pillCtaTxt}>UPLOAD</Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

/* ── The red bar over "Where to?" ──────────────────────────────────────────
   The second place the owner asked for it: while a rider is naming a pickup
   and a drop-off. A bar and not a dialog — this screen is mid-task, and a
   modal over a half-typed address is how an address gets lost. ── */
export function CnicWarningBanner({ onPress }: { onPress: () => void }) {
  const needs = useNeedsCnic();
  const rejection = useCnicRejection();
  if (!needs) return null;

  return (
    <Pressable
      style={({ pressed }) => [styles.banner, pressed && { opacity: 0.9 }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Upload your CNIC first"
    >
      <Text style={styles.bannerIcon}>!</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.bannerTitle}>Upload your CNIC first</Text>
        <Text style={styles.bannerBody} numberOfLines={2}>
          {rejection ?? 'Front and back. We cannot book your ride without it — it is what keeps every ride between known people.'}
        </Text>
      </View>
      <Text style={styles.bannerChevron}>›</Text>
    </Pressable>
  );
}

const styles = themed(() => StyleSheet.create({
  /* ── Dialog ── */
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheetWrap: { width: '100%' },
  sheet: {
    backgroundColor: '#151917',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 30,
    gap: 10,
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    marginBottom: 6,
  },
  close: { position: 'absolute', top: 12, right: 16, padding: 4, zIndex: 2 },
  closeTxt: { color: '#9aa2a0', fontSize: 17, fontWeight: '900' },

  title: { color: '#ffffff', fontSize: 19, fontWeight: '900', letterSpacing: -0.2, paddingRight: 28 },
  body: { color: '#9aa2a0', fontSize: 12.5, fontWeight: '600', lineHeight: 18 },

  rejectBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.45)',
    backgroundColor: 'rgba(239,68,68,0.12)',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  rejectTxt: { color: '#ffb4ab', fontSize: 12, fontWeight: '700', lineHeight: 17 },

  pointCol: { gap: 10, marginTop: 4 },
  point: { flexDirection: 'row', gap: 11, alignItems: 'flex-start' },
  pointIcon: { fontSize: 15, width: 20, textAlign: 'center', marginTop: 1 },
  pointTitle: { color: '#ffffff', fontSize: 13, fontWeight: '800', lineHeight: 18 },
  pointDetail: { color: '#7d8482', fontSize: 11.5, fontWeight: '600', lineHeight: 16, marginTop: 1 },

  cta: {
    marginTop: 8,
    borderRadius: 14,
    backgroundColor: RED,
    paddingVertical: 14,
    alignItems: 'center',
  },
  ctaTxt: { color: '#ffffff', fontSize: 15, fontWeight: '900', letterSpacing: 0.2 },

  /* ── Map pill ── */
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginLeft: 16,
    marginTop: 8,
    paddingLeft: 11,
    paddingRight: 8,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: RED,
    backgroundColor: 'rgba(16,19,18,0.94)',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
  pillIcon: { color: RED, fontSize: 13, fontWeight: '900' },
  pillLabel: { flexShrink: 1, color: '#ffffff', fontSize: 11.5, fontWeight: '800' },
  pillCta: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: RED },
  pillCtaTxt: { color: '#ffffff', fontSize: 9, fontWeight: '900', letterSpacing: 0.6 },

  /* ── "Where to?" bar ── */
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.45)',
    backgroundColor: 'rgba(239,68,68,0.12)',
  },
  bannerIcon: {
    color: '#ffffff',
    backgroundColor: RED,
    width: 22,
    height: 22,
    borderRadius: 11,
    textAlign: 'center',
    lineHeight: 22,
    fontSize: 13,
    fontWeight: '900',
    overflow: 'hidden',
  },
  bannerTitle: { color: RED, fontSize: 13.5, fontWeight: '900' },
  bannerBody: { color: RED, fontSize: 11.5, fontWeight: '600', lineHeight: 16, opacity: 0.85, marginTop: 1 },
  bannerChevron: { color: RED, fontSize: 18, fontWeight: '900' },
}));
