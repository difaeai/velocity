/**
 * The passenger's gender eligibility for shared rides.
 *
 * The passenger's saved preference controls whether they personally consent to
 * mixed-gender travel. A mixed ride still requires every passenger's consent.
 *
 * One Firestore listener is shared by every mounted consumer, so choosing on
 * home updates the pool browser behind it in the same frame, and the last known
 * answer is kept in module memory — re-entering home never flashes the prompt at
 * someone who has already answered.
 */
import { doc, onSnapshot, updateDoc } from 'firebase/firestore';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { useAuth } from '../auth/AuthContext';
import { db } from '../firebase';

export type SharedRideGenderPref = 'same_gender' | 'mixed_opt_in';

/** The field on `users/{uid}` that records the explicit answer. */
export const GENDER_PREF_FIELD = 'sharedRideGenderPref';

export interface GenderPrefState {
  /** False until the profile has been read once, so nothing is prompted blind. */
  loaded: boolean;
  /** The rider's answer, or null if they have not given one. */
  pref: SharedRideGenderPref | null;
  /** The rider's own gender, from their profile: 'male' | 'female' | 'unspecified'. */
  gender: string;
  /** What every gender gate in the app actually reads. */
  mixedRideOk: boolean;
  saving: boolean;
}

const EMPTY: GenderPrefState = {
  loaded: false,
  pref: null,
  gender: 'unspecified',
  mixedRideOk: false,
  saving: false,
};

let state: GenderPrefState = EMPTY;
/** The account the cached state belongs to — a different one must not inherit it. */
let cachedFor: string | null = null;
/** The account the live listener is attached to, null when nothing is mounted. */
let listeningTo: string | null = null;
let detach: (() => void) | null = null;
let consumers = 0;

const listeners = new Set<() => void>();

function publish(next: Partial<GenderPrefState>): void {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

function read(uid: string): void {
  detach = onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      const d = (snap.data() ?? {}) as Record<string, unknown>;
      const gender = typeof d.gender === 'string' ? d.gender : 'unspecified';
      const hasKnownGender = gender === 'male' || gender === 'female';
      publish({
        loaded: true,
        gender,
        mixedRideOk: d.mixedRideOk === true,
        pref: d.sharedRideGenderPref === 'mixed_opt_in' || d.mixedRideOk === true
          ? 'mixed_opt_in'
          : hasKnownGender
            ? 'same_gender'
            : null,
      });
    },
    // Offline, or a rules change we have not deployed yet. Mark it read rather
    // than leaving a spinner in the home sheet forever.
    () => publish({ loaded: true }),
  );
}

function retain(uid: string | null): void {
  consumers += 1;
  // A different account must never inherit the last one's answer.
  if (uid !== cachedFor) {
    state = EMPTY;
    cachedFor = uid;
    for (const l of listeners) l();
  }
  if (listeningTo === uid) return;
  // Includes signing out while a screen is still mounted: the listener on the
  // previous account has to go, or it publishes that account's preference back
  // over the empty state we just set.
  detach?.();
  detach = null;
  listeningTo = uid;
  if (uid) read(uid);
}

function release(): void {
  consumers = Math.max(0, consumers - 1);
  if (consumers > 0) return;
  detach?.();
  detach = null;
  listeningTo = null;
  // `state` and `cachedFor` survive on purpose: the next screen to mount paints
  // the known answer on its first frame instead of prompting again.
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

function snapshot(): GenderPrefState {
  return state;
}

export interface GenderPrefApi extends GenderPrefState {
  /** Records the answer, and with it the `mixedRideOk` flag every gate reads. */
  choose: (pref: SharedRideGenderPref) => Promise<void>;
}

export function useGenderPref(): GenderPrefApi {
  const { user } = useAuth();
  const uid = user?.uid ?? null;

  useEffect(() => {
    retain(uid);
    return release;
  }, [uid]);

  const store = useSyncExternalStore(subscribe, snapshot, snapshot);
  /**
   * `retain` runs in an effect, so the FIRST render after a second account
   * signs in on the same handset would otherwise paint the previous account's
   * answer — the module keeps it on purpose, to avoid re-prompting someone who
   * has already chosen. Falling back to EMPTY until the uid matches costs that
   * account one frame of "not loaded", which renders as nothing at all, and
   * never shows one rider another's preference.
   */
  const live = cachedFor === uid ? store : EMPTY;

  const choose = useCallback(
    async (pref: SharedRideGenderPref) => {
      if (!uid) return;
      const mixedRideOk = pref === 'mixed_opt_in';
      // Optimistic: the chips must answer the tap now, not after a round trip
      // on a Pakistani mobile connection. The snapshot overwrites this with the
      // server's version a moment later, and the catch below puts it back if the
      // write never landed.
      const previous = { pref: state.pref, mixedRideOk: state.mixedRideOk };
      publish({ pref, mixedRideOk, saving: true });
      try {
        await updateDoc(doc(db, 'users', uid), {
          [GENDER_PREF_FIELD]: pref,
          mixedRideOk,
        });
      } catch (err) {
        publish(previous);
        throw err;
      } finally {
        publish({ saving: false });
      }
    },
    [uid],
  );

  return { ...live, choose };
}

/** The chip caption for choosing "my own gender only", given who is asking. */
export function sameGenderLabel(gender: string): string {
  if (gender === 'female') return '♀ Women only';
  if (gender === 'male') return '♂ Men only';
  return 'Same gender only';
}

export function sharedRidePrefLabel(pref: SharedRideGenderPref | null, gender: string): string {
  return pref === 'mixed_opt_in' ? 'Open to mixed-gender' : sameGenderLabel(gender);
}

/** One line describing the standing choice, for rows that only report it. */
export function genderPrefSummary(pref: SharedRideGenderPref | null, gender: string): string {
  if (pref === 'mixed_opt_in') return 'Open to mixed-gender rides';
  if (pref === 'same_gender') return `Sharing with ${sameGenderLabel(gender).replace(/^[♀♂]\s*/, '').toLowerCase()}`;
  return 'No preference chosen yet';
}
