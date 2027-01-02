/**
 * Reporting something Vexa wrote.
 *
 * The refusal rules (`social/safeContent.ts`) stop what can be stopped by
 * reading a prompt. This is the other half App Store guideline 1.2 asks for:
 * when something gets through anyway, the person who saw it can say so from the
 * screen they saw it on, and a human reads it.
 *
 * A report is never refused and never rate-limited into silence beyond what
 * stops a script: somebody reporting the same thing twice is somebody who felt
 * ignored the first time, and the cost of a duplicate row is nothing.
 */
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import { z } from 'zod';
import { db, FieldValue } from '../lib/firebase';
import { requireAdmin, requireAuth } from '../lib/guards';
import { rateLimit } from '../lib/ratelimit';
import { accountCall, currentWorkspace } from '../social/workspace';

/** Why it is being reported. The list is what the app shows, in this order. */
export const REPORT_REASONS = [
  'sexual',
  'hate',
  'violence',
  'harassment',
  'copyright',
  'false',
  'other',
] as const;

export const reportContent = accountCall(async (req) => {
  const { uid } = requireAuth(req);
  const input = z
    .object({
      /** Where it was seen: the chat, a post, a reel, a lead message. */
      where: z.enum(['chat', 'post', 'reel', 'picture', 'message', 'other']),
      /** The id of the thing, when it has one. */
      ref: z.string().trim().max(200).optional(),
      reason: z.enum(REPORT_REASONS),
      /** What they wrote about it, and the text complained of. */
      note: z.string().trim().max(2000).optional(),
      quote: z.string().trim().max(4000).optional(),
    })
    .safeParse(req.data);
  if (!input.success) throw new HttpsError('invalid-argument', 'Choose what is wrong with it.');
  // 40 an hour stops a script without ever stopping a person.
  await rateLimit(uid, 'contentReport', 40, 3600);

  const { where, ref, reason, note, quote } = input.data;
  const row = await db.collection('contentReports').add({
    uid,
    wid: currentWorkspace(),
    where,
    ref: ref ?? null,
    reason,
    note: note ?? '',
    quote: quote ?? '',
    state: 'open',
    atMs: Date.now(),
    createdAt: FieldValue.serverTimestamp(),
  });
  // Loud on purpose: this is the one queue a person has to read.
  logger.warn('vexa: content reported', { id: row.id, uid, where, reason });
  return {
    id: row.id,
    told: 'Thank you — this has been sent to our team and they read every report. We reply within one working day, and anything that breaks our rules is removed from your account.',
  };
});

/**
 * The queue a person actually reads.
 *
 * `contentReports` is written by the app and read by nobody: `firestore.rules`
 * does not open it, so without these two a report could only be seen by opening
 * the database by hand. We tell the customer a person replies within one working
 * day and we tell Apple the same, which is only true if the queue is on a screen.
 */
export const adminListContentReports = onCall(async (req) => {
  requireAdmin(req);
  const snap = await db.collection('contentReports').orderBy('atMs', 'desc').limit(100).get();
  return { reports: snap.docs.map((doc) => ({ id: doc.id, ...doc.data() })) };
});

export const adminResolveContentReport = onCall(async (req) => {
  const { uid } = requireAdmin(req);
  const input = z
    .object({
      id: z.string().trim().min(1).max(128),
      outcome: z.enum(['resolved', 'dismissed']),
      note: z.string().trim().max(1000).optional(),
    })
    .safeParse(req.data);
  if (!input.success) throw new HttpsError('invalid-argument', 'Choose a report and say what was done about it.');

  const ref = db.collection('contentReports').doc(input.data.id);
  if (!(await ref.get()).exists) throw new HttpsError('not-found', 'That report is no longer there.');
  await ref.set(
    {
      state: input.data.outcome,
      resolutionNote: input.data.note ?? '',
      reviewedBy: uid,
      reviewedAtMs: Date.now(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return { ok: true };
});
