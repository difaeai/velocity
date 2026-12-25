/**
 * Which connectors a customer may use yet.
 *
 * Every connector in this repo is finished code. What stops most of them is a
 * platform's own review — Meta publishing the app, TikTok auditing it, Google
 * verifying a scope — and that lands on a day nobody can predict, often at a
 * weekend. Before this file, approval day meant a code change and a deploy to
 * let customers in, and until then a customer pressing Connect was handed the
 * platform's own error, which says nothing they can act on.
 *
 * So the gate is one document an admin edits from the console:
 * `system/platformsLive`, global, because an approval belongs to the platform
 * and not to one workspace.
 *
 * Two deliberate choices:
 *
 * - **Absent means open.** `live()` is false only for a key written `false`.
 *   A missing document therefore behaves exactly as the code did before this
 *   existed, so deploying it cannot take a working connector away from anyone.
 *   Switching a platform on is removing its block, and the console draws that
 *   as the one tick the owner wanted.
 * - **The house is never gated.** Velocity's own desk connects before approval
 *   on purpose — that is how a platform's reviewer is shown a working
 *   integration in the first place, and how Threads was connected here weeks
 *   before its review was even filed. The gate exists for customers.
 */
import { HttpsError } from 'firebase-functions/v2/https';

import { db } from '../lib/firebase';
import { isHouse } from './scope';

/** The connectors that can be waiting on somebody else's approval. */
export const GATED = [
  'facebook',
  'instagram',
  'threads',
  'youtube',
  'tiktok',
  'x',
  'linkedin',
  'pinterest',
  'meta-ads',
  'google-ads',
  'tiktok-ads',
  'x-ads',
  'linkedin-ads',
  'pinterest-ads',
] as const;

export type Gated = (typeof GATED)[number];

export const isGated = (key: string): key is Gated => (GATED as readonly string[]).includes(key);

/** What each one is called when a customer is told it is not ready. */
const LABEL: Record<Gated, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  threads: 'Threads',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  x: 'X',
  linkedin: 'LinkedIn',
  pinterest: 'Pinterest',
  'meta-ads': 'Meta ads',
  'google-ads': 'Google Ads',
  'tiktok-ads': 'TikTok Ads',
  'x-ads': 'X Ads',
  'linkedin-ads': 'LinkedIn Ads',
  'pinterest-ads': 'Pinterest Ads',
};

const ref = () => db.doc('system/platformsLive');

/** Every connector's state, for the console. Absent is open, so the default is all true. */
export async function liveNow(): Promise<Record<Gated, boolean>> {
  const snap = await ref().get();
  return Object.fromEntries(GATED.map((key) => [key, snap.get(key) !== false])) as Record<Gated, boolean>;
}

/** Turn one connector on or off for customers. The console's tick; admins only. */
export async function setLive(key: Gated, live: boolean, uid: string): Promise<void> {
  await ref().set({ [key]: live, updatedBy: uid, updatedAt: new Date() }, { merge: true });
}

/**
 * Refuse a customer's connect attempt while the platform has not cleared.
 * Says what is waited on and that nothing is needed from them, because the
 * alternative a customer sees is the platform's own wording, which reads as a
 * fault in their account.
 */
export async function assertLive(key: Gated): Promise<void> {
  if (isHouse()) return;
  if ((await ref().get()).get(key) === false) {
    throw new HttpsError(
      'failed-precondition',
      `${LABEL[key]} has not finished its review yet, so it cannot be connected. Nothing is needed from you — it turns on here the day the review clears.`,
    );
  }
}
