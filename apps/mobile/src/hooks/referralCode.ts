/**
 * The referral code box — parking a code until there is an account to put it on.
 *
 * This is what is left of `hooks/partner.ts` after Earn with Velocity was
 * removed from the app (owner, 2026-12-03). The codes it plays are ambassadors'
 * now (backend ambassadors/referrals.ts), and nothing here was ever about
 * fleets: a code arrives before the account does — a tap on a WhatsApp link
 * opens the app while the visitor is still signed out — so it is parked in
 * AsyncStorage and played the moment a user exists.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Device from 'expo-device';

import { api } from '../api/client';

const PENDING_CODE_KEY = 'velocity_pending_referral_code';

/** Park a code that arrived before the user had an account. */
export async function stashReferralCode(code: string): Promise<void> {
  await AsyncStorage.setItem(PENDING_CODE_KEY, code.trim().toUpperCase()).catch(() => {});
}

export async function readStashedReferralCode(): Promise<string | null> {
  return AsyncStorage.getItem(PENDING_CODE_KEY).catch(() => null);
}

/**
 * Play a parked referral code against the freshly created account.
 *
 * Clears the code whatever the outcome. A code that failed to bind — the
 * account is already linked, the code is not live — will fail identically
 * forever, and retrying it on every launch would just mean a fresh error toast
 * every time the app opens.
 */
export async function claimStashedReferral(): Promise<{ ok: boolean; partnerName?: string }> {
  const code = await readStashedReferralCode();
  if (!code) return { ok: false };

  try {
    const res = await api.claimPartnerReferral({
      code,
      // Recorded on the edge for support. It was a device-farming guard when a
      // code paid commission per ride; an ambassador is paid on targets a human
      // approves, so it no longer refuses anybody.
      deviceId: deviceFingerprint(),
    });
    return { ok: true, partnerName: res.partnerName ?? undefined };
  } catch {
    return { ok: false };
  } finally {
    await AsyncStorage.removeItem(PENDING_CODE_KEY).catch(() => {});
  }
}

/**
 * A stable-enough per-device id. Not a security boundary — a determined
 * fraudster can factory-reset — but it stops the cheap version of device
 * farming, which is signing up ten accounts on one phone in one afternoon.
 */
export function deviceFingerprint(): string | undefined {
  const parts = [Device.osInternalBuildId, Device.modelId, Device.modelName, Device.osBuildId]
    .filter(Boolean)
    .join('-');
  return parts.length >= 8 ? parts : undefined;
}
