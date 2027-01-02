import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';

import { db, FieldValue } from '../lib/firebase';
import { requireAdmin, requireAuth } from '../lib/guards';
import { rateLimit } from '../lib/ratelimit';
import { currentWorkspace, deskCall, sdb } from './workspace';
import { SAFETY_POLICY_VERSION } from './safety';

const reports = () => db.collection('socialSafetyReports');

export const socialReportPost = deskCall('content', async (req) => {
  const uid = requireAuth(req).uid;
  await rateLimit(uid, 'socialReportPost', 10, 86_400);
  const parsed = z
    .object({
      postId: z.string().trim().min(1).max(64),
      reason: z.enum([
        'sexual_content',
        'sexualized_person',
        'child_safety',
        'violence',
        'harassment',
        'self_harm',
        'other',
      ]),
      detail: z.string().trim().max(1000).optional(),
    })
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Choose a report reason.');

  const postRef = sdb.collection('socialPosts').doc(parsed.data.postId);
  const postSnap = await postRef.get();
  if (!postSnap.exists) throw new HttpsError('not-found', 'That content is no longer available.');
  const post = postSnap.data()!;
  const report = await reports().add({
    workspace: currentWorkspace(),
    postId: parsed.data.postId,
    reason: parsed.data.reason,
    detail: parsed.data.detail ?? '',
    reportedBy: uid,
    reportedAtMs: Date.now(),
    status: 'open',
    contentExcerpt: {
      caption: typeof post.caption === 'string' ? post.caption.slice(0, 3000) : '',
      hook: typeof post.script?.hook === 'string' ? post.script.hook.slice(0, 1000) : '',
    },
  });

  const results = post.results as Record<string, { ok?: unknown } | undefined> | undefined;
  const alreadyPublished = Object.values(results ?? {}).some((result) => result?.ok === true);
  await postRef.set(
    {
      safety: { status: 'blocked', policyVersion: SAFETY_POLICY_VERSION, reviewedAtMs: Date.now() },
      ...(!alreadyPublished
        ? {
            status: 'awaiting_approval',
            publishQueuedAtMs: FieldValue.delete(),
            scheduled: false,
          }
        : {}),
      error: 'Reported for content-safety review.',
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return { ok: true, reportId: report.id, message: 'Report sent. This content is held from future publication while it is reviewed.' };
});

export const adminListSocialSafetyReports = onCall(async (req) => {
  requireAdmin(req);
  const snap = await reports().orderBy('reportedAtMs', 'desc').limit(100).get();
  return { reports: snap.docs.map((doc) => ({ id: doc.id, ...doc.data() })) };
});

export const adminResolveSocialSafetyReport = onCall(async (req) => {
  const uid = requireAdmin(req).uid;
  const parsed = z
    .object({
      reportId: z.string().trim().min(1).max(128),
      outcome: z.enum(['resolved', 'dismissed']),
      note: z.string().trim().max(1000).optional(),
    })
    .safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Choose a report and review outcome.');

  const ref = reports().doc(parsed.data.reportId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'That report is no longer available.');
  await ref.set(
    {
      status: parsed.data.outcome,
      resolutionNote: parsed.data.note ?? '',
      reviewedBy: uid,
      reviewedAtMs: Date.now(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return { ok: true };
});
