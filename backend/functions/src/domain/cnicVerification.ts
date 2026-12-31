/**
 * The two rules the passenger CNIC submit applies, with nothing around them.
 *
 * Here rather than in users/cnic.ts for the reason the rest of domain/ exists:
 * these are the decisions, and a decision that needs a bucket, a Firestore and
 * an OCR engine to exercise is a decision nobody exercises. The callable brings
 * the bytes and the writes; this file says what they mean.
 */
import { resolveExpiry } from './driverVerification';

/**
 * The object's own name inside this rider's CNIC folder, or null if the path is
 * not theirs.
 *
 * The caller names the path, so it is checked rather than trusted: it has to
 * start with the rider's own folder and name a file sitting directly in it.
 * Nested segments are refused too — `cnic/{uid}/../other/x` would otherwise walk
 * straight out of the folder it is supposed to be confined to.
 */
export function cnicObjectName(uid: string, path: string): string | null {
  const prefix = `cnic/${uid}/`;
  if (!path.startsWith(prefix)) return null;
  const objectName = path.slice(prefix.length);
  if (!objectName || objectName.includes('/')) return null;
  return objectName;
}

/**
 * Why this card is refused, from the expiry date read off the front of it, or
 * null to let it through.
 *
 * Only a date that was read AND has passed refuses anything. The three ways
 * there is no date — a card issued for life, a photograph the engine could not
 * read, an engine that would not start — all return null, because a rider whose
 * card is perfectly good must never be left stuck behind a refusal they cannot
 * do anything about. Those go to the admin queue like every other submission.
 */
export function expiredCnicReason(
  printedExpiry: string | null | undefined,
  now: number = Date.now(),
): string | null {
  const expiry = resolveExpiry({
    printed: printedExpiry,
    typed: null,
    now,
    // Nothing here objects to a card that is merely close to running out; only
    // one that already has.
    warnWithinDays: 0,
  });
  if (expiry.state !== 'expired') return null;
  return `The CNIC in this photo expired on ${expiry.resolved}. Please renew it and submit the new card.`;
}
