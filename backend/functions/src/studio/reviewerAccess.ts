/**
 * Velocity Studio — an account a Velocity admin opens for somebody, already
 * paid for and ready to use.
 *
 * It exists for one reason: **both app stores refuse to create an account to
 * review an app.** Google says so in as many words — "We can't create new
 * accounts, use personal accounts to make purchases, or use free trials to
 * review your app" — so a submission needs a login that is already inside,
 * with the whole product running. The same is true of Apple's reviewers.
 *
 * Normal sign-up cannot produce one: `studioCreateWorkspace` wants an address
 * proved by the emailed code (and no sign-up mailbox is connected yet) and a
 * payment that has cleared. Both guards are right, and this does not weaken
 * either of them — it is an admin, who is already trusted to extend a trial or
 * give thirty days, vouching for an address and comping a workspace. Every call
 * is written to `auditLogs`, and the workspace it makes is marked `comped` so
 * nobody later reads it as a sale.
 *
 * Also useful for a demo account, or for putting a customer back on their feet
 * when a payment went astray.
 */
import { getAuth } from 'firebase-admin/auth';
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';

import { db } from '../lib/firebase';
import { requireAdmin } from '../lib/guards';
import { seedNewWorkspace } from './index';
import { PLAN_IDS, type PlanId, type Workspace } from './plans';

const schema = z.object({
  email: z.string().trim().email().max(200),
  /** How long it runs for. A store review can sit for a fortnight; the default covers it twice over. */
  days: z.number().int().min(1).max(365).optional().default(60),
  plan: z.enum(PLAN_IDS as [PlanId, ...PlanId[]]).optional().default('all'),
  /** Why it was given, kept on the workspace and in the audit log. */
  reason: z.string().trim().max(200).optional().default('App store review account'),
});

export const adminStartStudioAccount = onCall(async (req) => {
  const ctx = requireAdmin(req);
  const parsed = schema.safeParse(req.data ?? {});
  if (!parsed.success) throw new HttpsError('invalid-argument', parsed.error.issues[0]?.message ?? 'Which account?');
  const { email, days, plan, reason } = parsed.data;

  const auth = getAuth();
  const user = await auth.getUserByEmail(email).catch(() => null);
  if (!user) {
    throw new HttpsError('not-found', 'No account with that address. Have them sign up first, then open it from here.');
  }

  // One workspace per person, exactly as sign-up enforces it. An account that
  // already has one is extended from the customer list, not opened again.
  const owned = await db.collection('workspaces').where('ownerUid', '==', user.uid).limit(1).get();
  if (!owned.empty) {
    throw new HttpsError('already-exists', `That account already has a workspace (${owned.docs[0].id}). Give it days from the customer list instead.`);
  }

  const now = Date.now();
  const paidUntilMs = now + days * 86_400_000;

  // The admin is vouching for the address: there is no code to type when no
  // sign-up mailbox is connected, and a reviewer could not read it anyway.
  await auth.updateUser(user.uid, { emailVerified: true });

  const ref = db.collection('workspaces').doc();
  const workspace: Workspace & { comped?: unknown } = {
    name: (email ?? 'New workspace').slice(0, 80),
    ownerUid: user.uid,
    ownerEmail: email,
    plan,
    trialEndsAtMs: 0,
    paidUntilMs,
    accessUntilMs: paidUntilMs,
    createdAtMs: now,
    brand: { name: '', what: '', audience: '', market: '', language: '', differences: '', website: '' },
    platforms: [],
    setupAtMs: null,
    // Not a sale: the revenue reports and the admin list can both tell.
    comped: { by: ctx.uid, reason, days, atMs: now },
  };
  await ref.set(workspace);

  // The row the customer's own Billing page shows, so the months are not a mystery to them.
  await db.doc(`studioPayments/comp_${ref.id}`).set({
    wid: ref.id,
    uid: user.uid,
    business: workspace.name,
    email,
    plan,
    billing: 'month',
    amountUsd: 0,
    kind: 'comp',
    txnId: null,
    txnKey: null,
    screenshotPath: null,
    analysis: null,
    method: 'comp',
    status: 'approved',
    createdAtMs: now,
    decidedAtMs: now,
    decidedBy: ctx.uid,
    note: reason,
  });

  await seedNewWorkspace(ref.id, user.uid, now);

  await db.doc(`studioUsers/${user.uid}`).set(
    { emailVerified: true, verifiedAtMs: now, wid: ref.id, workspaceId: ref.id, comped: true, prepaid: FieldValue.delete() },
    { merge: true },
  );

  // Merged, never replaced: a person may also hold a role claim from the ride app.
  await auth.setCustomUserClaims(user.uid, { ...(user.customClaims ?? {}), ws: ref.id });

  await db.collection('auditLogs').add({
    type: 'studio.startAccount',
    actor: ctx.uid,
    wid: ref.id,
    detail: { email, plan, days, reason },
    createdAt: FieldValue.serverTimestamp(),
  });

  return { ok: true, workspaceId: ref.id, paidUntilMs, plan };
});
