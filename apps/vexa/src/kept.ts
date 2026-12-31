/**
 * State that outlives the screen it belongs to.
 *
 * Every desk in this app is pushed as a `Detail` and unmounted the moment you
 * press back, so opening Content, glancing at it, going back and opening it
 * again used to mean a second round trip to Firestore and a second set of grey
 * skeletons. The data had not changed; only the component had gone.
 *
 * `useKept` is `useState` that remembers across those mounts: the second open
 * paints the last answer immediately and the fresh read lands behind it, so a
 * returning screen is instant and a first one behaves exactly as before. It is
 * a cache of what the server said, not a store of truth — `store.ts` is still
 * the only thing the app believes — and `clearStore()` empties it, so a logout
 * or a switch of account leaves nothing of the last customer behind.
 */
import { useCallback, useRef, useState } from 'react';

const seen = new Map<string, unknown>();

/** Nobody may see the last customer's data. Called from `clearStore()`. */
export const forgetKept = () => seen.clear();

/**
 * @param key  unique per screen and per slot, e.g. `ads.campaigns`
 * @returns the value, a setter, and whether this mount started with an answer
 *          already in hand (so a screen knows to skip its skeletons)
 */
export function useKept<T>(key: string, initial: T): [T, React.Dispatch<React.SetStateAction<T>>, boolean] {
  // Read once: after the first write `seen.has` is true, and a screen asking
  // "did I open with an answer?" means the mount, not the moment.
  const had = useRef(seen.has(key)).current;
  const [v, setV] = useState<T>(() => (seen.has(key) ? (seen.get(key) as T) : initial));

  const set = useCallback<React.Dispatch<React.SetStateAction<T>>>(
    (next) =>
      setV((old) => {
        const value = typeof next === 'function' ? (next as (prev: T) => T)(old) : next;
        seen.set(key, value);
        return value;
      }),
    [key],
  );

  return [v, set, had];
}
