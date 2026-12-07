/**
 * Velocity Ambassador Program — apply, approve, and the ambassador's own board.
 * ----------------------------------------------------------------------------
 * A campus ambassador applies, an admin approves them, and they then work ONE
 * target for a salary: 75 active users pays PKR 20,000 a month and 150 pays
 * PKR 50,000 (owner, 2026-12-07). See ./config.ts for the money and for what
 * "active" means.
 *
 * WHAT WE ASK FOR, AND WHAT WE DO NOT
 * -----------------------------------
 * A CV *or* a CNIC photo. One document, their choice. The name and the phone
 * number come off the account they are already signed in with — the same
 * profile the app built when they signed up — because asking a student to
 * retype their own name under a heading that already greets them by it is the
 * kind of form that does not get finished.
 *
 * The bank account is NOT asked for here. It is added after approval
 * (`setAmbassadorPayout`), because an account number collected from somebody
 * who is then rejected is a bank detail we are holding for no reason.
 *
 * COUNTING IS COMPUTED, NOT STORED
 * --------------------------------
 * An active user is one who signed up on the code AND saved a route in My
 * Routes AND has taken a ride. Only the first of those is true when the code is
 * typed, so there is no moment at which a counter could be incremented and be
 * right. `activeUserCount` below resolves all three from the live documents
 * every time it is asked.
 *
 * `usersOnboarded` is still incremented by the referral claim (./referrals.ts),
 * inside the transaction that makes it true. It is no longer a target — it is
 * the "signed up" number next to the active one on the ambassador's board, and
 * the gap between the two is the thing their nudge button exists to close.
 * ----------------------------------------------------------------------------
 */
import { onCall } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import { z } from 'zod';

import { db, FieldValue } from '../lib/firebase';
import { docId, invalid, requireAdmin, requireAuth } from '../lib/guards';
import { notifyUser } from '../lib/fcm';
import { rateLimit } from '../lib/ratelimit';
// The same bucket check the advertising applications use: a document must live
// in our own storage, never at a URL the client made up.
import { isOwnStorageUrl } from '../businessAds/applications';
import { getAmbassadorSettings, progress } from './config';

export type AmbassadorStatus = 'pending' | 'approved' | 'rejected' | 'resubmit' | 'suspended';

/**
 * A five-digit code no partner AND no ambassador already holds.
 *
 * It shares the numbering with the partner program on purpose: one box in the
 * profile takes one code, and a recruit must never have to know which kind of
 * person gave it to them. That is exactly why both collections are checked —
 * a code that resolved to two owners would pay the wrong one.
 */
async function mintAmbassadorCode(): Promise<string> {
  for (let attempt = 0; attempt < 12; attempt++) {
    const code = String(Math.floor(10000 + Math.random() * 90000));
    // Only ambassadors hold codes now: Earn with Velocity, the other kind of
    // code-holder, was removed from the app (owner, 2026-12-03).
    const clash = await db
      .collection('ambassadors')
      .where('referralCode', '==', code)
      .limit(1)
      .get();
    if (clash.empty) return code;
  }
  throw new Error('Could not mint a unique ambassador code.');
}

const applySchema = z
  .object({
    /** Their CV. Either this or `cnicUrl` — one document, their choice. */
    cvUrl: z.string().url().max(2048).optional(),
    cnicUrl: z.string().url().max(2048).optional(),
    /** Optional: a line about themselves. Never required. */
    about: z.string().trim().max(600).optional(),
    acceptedTerms: z.literal(true, {
      errorMap: () => ({ message: 'You must accept the Ambassador Program terms.' }),
    }),
  })
  .refine((d) => !!d.cvUrl || !!d.cnicUrl, {
    message: 'Attach your CV or a photo of your CNIC.',
    path: ['cvUrl'],
  });

export const applyAmbassador = onCall(async (req) => {
  const { uid } = requireAuth(req);
  // Cheap to file, expensive to read. Three an hour is far more than a real
  // applicant needs and far less than a script.
  await rateLimit(uid, 'ambassadorApply', 3, 3600);

  const parsed = applySchema.safeParse(req.data);
  if (!parsed.success) invalid(parsed.error.issues[0]?.message ?? 'Invalid application.');
  const data = parsed.data;

  for (const url of [data.cvUrl, data.cnicUrl]) {
    if (url && !isOwnStorageUrl(url)) {
      invalid('Upload your document to Velocity Rides rather than linking to it.');
    }
  }

  // An approved ambassador re-applying would mint a second code and orphan the
  // recruits counted against the first.
  const existing = await db.doc(`ambassadors/${uid}`).get();
  if (existing.exists && existing.get('status') === 'approved') {
    invalid('You are already a Velocity Ambassador.');
  }

  const appRef = db.doc(`ambassadorApplications/${uid}`);
  const prior = await appRef.get();
  if (prior.get('status') === 'pending') {
    invalid('Your ambassador application is already waiting for approval.');
  }

  // The name and number come off the account, not off a form (owner).
  const me = (await db.doc(`users/${uid}`).get()).data() ?? {};
  const fullName =
    (typeof me.name === 'string' && me.name.trim()) ||
    (typeof me.displayName === 'string' && me.displayName.trim() && me.displayName !== 'New User'
      ? (me.displayName as string).trim()
      : '') ||
    '';
  if (!fullName) {
    invalid('Add your name to your Velocity Rides profile first, then apply.');
  }

  await appRef.set({
    uid,
    status: 'pending' as AmbassadorStatus,
    fullName,
    mobile: (me.phoneNumber as string | undefined) ?? null,
    cvUrl: data.cvUrl ?? null,
    cnicUrl: data.cnicUrl ?? null,
    about: data.about ?? null,
    acceptedTerms: true,
    // A resubmission is a fresh queue entry, so the old verdict goes.
    rejectionReason: null,
    reviewedAt: null,
    reviewedBy: null,
    submittedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  logger.info('Ambassador application submitted', { uid });
  return { ok: true, status: 'pending' as AmbassadorStatus };
});

const reviewSchema = z.object({
  uid: docId,
  decision: z.enum(['approve', 'reject', 'resubmit']),
  reason: z.string().trim().max(500).optional(),
});

export const adminReviewAmbassador = onCall(async (req) => {
  const admin = requireAdmin(req);
  const parsed = reviewSchema.safeParse(req.data);
  if (!parsed.success) invalid(parsed.error.issues[0]?.message ?? 'Invalid review.');
  const { uid, decision, reason } = parsed.data;

  if (decision !== 'approve' && !reason) {
    invalid('Give the applicant a reason so they know what to fix.');
  }

  const appRef = db.doc(`ambassadorApplications/${uid}`);
  const snap = await appRef.get();
  if (!snap.exists) invalid('No ambassador application found for this user.');
  if (snap.get('status') === 'approved') invalid('This application is already approved.');

  const status: AmbassadorStatus =
    decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'resubmit';

  // An ambassador approved once keeps the code they already handed out. Minting
  // a second one would strand every poster and every recruit on the first.
  const already = await db.doc(`ambassadors/${uid}`).get();
  const existingCode = already.get('referralCode') as string | undefined;
  // Minting queries for collisions, so it happens before the transaction —
  // Firestore forbids reading after writing.
  const code =
    decision === 'approve' ? (existingCode ?? (await mintAmbassadorCode())) : null;

  await db.runTransaction(async (tx) => {
    const now = FieldValue.serverTimestamp();

    tx.update(appRef, {
      status,
      rejectionReason: decision === 'approve' ? null : reason,
      reviewedAt: now,
      reviewedBy: admin.uid,
      updatedAt: now,
    });

    if (decision === 'approve' && code) {
      tx.set(
        db.doc(`ambassadors/${uid}`),
        {
          uid,
          status: 'approved' as AmbassadorStatus,
          referralCode: code,
          fullName: snap.get('fullName') ?? 'Velocity Ambassador',
          mobile: snap.get('mobile') ?? null,
          cvUrl: snap.get('cvUrl') ?? null,
          cnicUrl: snap.get('cnicUrl') ?? null,
          // The targets are NOT snapshotted onto the ambassador any more. They
          // used to be, so that a change to the program could not move the
          // goalposts under somebody halfway to them — but the 2026-12-07
          // program lowered the primary target from 100 to 75 and dropped the
          // second one, so every ambassador is better off on today's ladder
          // than on the one they applied under. One ladder, in ./config.ts,
          // and nobody is left working a target that no longer exists.
          // Counters survive a re-approval: they are the work already done.
          usersOnboarded: already.get('usersOnboarded') ?? 0,
          payoutAccount: already.get('payoutAccount') ?? null,
          approvedAt: now,
          approvedBy: admin.uid,
          // `?? now` is not belt and braces: the referral claim creates this
          // same document with `merge` to bump a counter, so it can exist with
          // no `createdAt` on it — and an undefined in a write makes Firestore
          // throw, which would fail the approval itself.
          createdAt: (already.exists ? already.get('createdAt') : null) ?? now,
          updatedAt: now,
        },
        { merge: true },
      );
    }

    tx.set(db.collection('auditLogs').doc(), {
      type: `ambassador.application.${status}`,
      actor: admin.uid,
      targetUid: uid,
      code: code ?? null,
      reason: reason ?? null,
      createdAt: now,
    });
  });

  const copy: Record<AmbassadorStatus, { title: string; body: string }> = {
    approved: {
      title: 'You are a Velocity Ambassador 🎉',
      body: `Your code is ${code}. Open Earn with Velocity to see your targets and add the account you want to be paid into.`,
    },
    rejected: {
      title: 'Ambassador application not approved',
      body: reason ?? 'Your ambassador application could not be approved.',
    },
    resubmit: {
      title: 'Ambassador application — more detail needed',
      body: reason ?? 'Please check your document and apply again.',
    },
    pending: { title: '', body: '' },
    suspended: { title: '', body: '' },
  };
  if (copy[status].title) {
    await notifyUser(uid, copy[status].title, copy[status].body, 'system', {
      screen: 'ambassador',
    });
  }

  logger.info('Ambassador application reviewed', { uid, status, by: admin.uid });
  return { ok: true, status, code };
});

/**
 * The account an approved ambassador is paid into.
 *
 * Only after approval, and only their own — this is a bank detail, so it is
 * never collected from somebody who may be rejected and never written by
 * anyone but its owner.
 */
const payoutSchema = z.object({
  accountTitle: z.string().trim().min(2).max(120),
  accountNumber: z.string().trim().min(5).max(40),
  bankName: z.string().trim().min(2).max(80),
});

export const setAmbassadorPayout = onCall(async (req) => {
  const { uid } = requireAuth(req);
  const parsed = payoutSchema.safeParse(req.data);
  if (!parsed.success) invalid(parsed.error.issues[0]?.message ?? 'Check your account details.');

  const ref = db.doc(`ambassadors/${uid}`);
  const snap = await ref.get();
  if (!snap.exists || snap.get('status') !== 'approved') {
    invalid('Your ambassador application has not been approved yet.');
  }

  await ref.set(
    {
      payoutAccount: {
        accountTitle: parsed.data.accountTitle,
        accountNumber: parsed.data.accountNumber,
        bankName: parsed.data.bankName,
        updatedAt: FieldValue.serverTimestamp(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  logger.info('Ambassador payout account set', { uid });
  return { ok: true };
});

/** Nobody is asked to recruit more than this, so nobody needs a longer list. */
const FLEET_LIMIT = 500;

/**
 * Every uid that has saved at least one route in My Routes.
 *
 * One pass over the `dailyRoutes` collection group, keys only. That is the same
 * group the route reminder job reads every fifteen minutes, so it is not a new
 * kind of read for this database — but it is a nationwide one, and the reason
 * it is acceptable here is that an ambassador board is opened rarely.
 *
 * shortcut: one read per saved route in the country, per call. Fine while that
 * is thousands. When it is millions, keep a `hasDailyRoute` flag on the user
 * document, written where the route is saved, and read that instead.
 */
async function uidsWithASavedRoute(): Promise<Set<string>> {
  const snap = await db.collectionGroup('dailyRoutes').select().get();
  const out = new Set<string>();
  for (const d of snap.docs) {
    // users/{uid}/dailyRoutes/{routeId}
    const uid = d.ref.parent.parent?.id;
    if (uid) out.add(uid);
  }
  return out;
}

export interface Recruit {
  uid: string;
  name: string;
  joinedAtMs: number | null;
  trips: number;
  hasSavedRoute: boolean;
  /** All three conditions met — see the header of ./config.ts. */
  active: boolean;
}

/**
 * Everyone on this ambassador's code, with the owner's three conditions
 * resolved for each of them.
 *
 * One query for the edges and ONE batched read for the people, rather than a
 * read per recruit. `routeOwners` is passed in so that a caller resolving
 * several ambassadors pays for the route scan once.
 */
async function recruitsOf(ambassadorId: string, routeOwners: Set<string>): Promise<Recruit[]> {
  const edges = await db
    .collection('ambassador_referrals')
    .where('ambassadorId', '==', ambassadorId)
    .limit(FLEET_LIMIT)
    .get();
  if (edges.empty) return [];

  const people = await db.getAll(...edges.docs.map((e) => db.doc(`users/${e.id}`)));
  const byUid = new Map(people.map((p) => [p.id, p]));

  return edges.docs.map((e) => {
    const person = byUid.get(e.id);
    const trips = Math.max(0, Math.floor((person?.get('totalTrips') as number | undefined) ?? 0));
    const boundAt = e.get('boundAt') as { toMillis?: () => number } | undefined;
    const hasSavedRoute = routeOwners.has(e.id);
    return {
      uid: e.id,
      // A recruit who has not set a name yet is still a recruit.
      name: ((person?.get('name') as string | undefined) ?? '').trim() || 'Velocity user',
      joinedAtMs: typeof boundAt?.toMillis === 'function' ? boundAt.toMillis() : null,
      trips,
      hasSavedRoute,
      // The edge existing IS condition one, so being in this list is already
      // half the test: what is left is the route and the ride.
      active: hasSavedRoute && trips > 0,
    };
  });
}

/** How many of an ambassador's recruits are active. The salary turns on this. */
async function activeUserCount(ambassadorId: string): Promise<number> {
  const recruits = await recruitsOf(ambassadorId, await uidsWithASavedRoute());
  return recruits.filter((r) => r.active).length;
}

/**
 * The ambassador's own board: where they stand and what they are owed.
 *
 * Returns `stage: 'none'` rather than throwing for somebody who has never
 * applied — the screen that calls this is the one that offers the application,
 * so "you are not an ambassador" is its normal first answer, not an error.
 */
export const getMyAmbassador = onCall(async (req) => {
  const { uid } = requireAuth(req);
  const [appSnap, ambSnap, settings] = await Promise.all([
    db.doc(`ambassadorApplications/${uid}`).get(),
    db.doc(`ambassadors/${uid}`).get(),
    getAmbassadorSettings(),
  ]);

  const appStatus = appSnap.get('status') as AmbassadorStatus | undefined;
  const ambStatus = ambSnap.get('status') as AmbassadorStatus | undefined;

  if (!appSnap.exists && !ambSnap.exists) {
    return { ok: true, stage: 'none' as const, settings };
  }

  if (ambStatus === 'approved' || ambStatus === 'suspended') {
    return {
      ok: true,
      stage: ambStatus === 'suspended' ? ('suspended' as const) : ('active' as const),
      settings,
      referralCode: (ambSnap.get('referralCode') as string) ?? null,
      fullName: (ambSnap.get('fullName') as string) ?? null,
      payoutAccount: (ambSnap.get('payoutAccount') as Record<string, unknown> | null) ?? null,
      // Signed up, for the board's second number. Not a target any more.
      usersOnboarded: Math.max(0, Math.floor((ambSnap.get('usersOnboarded') as number | undefined) ?? 0)),
      progress: progress({ activeUsers: await activeUserCount(uid) }, settings),
    };
  }

  return {
    ok: true,
    stage: (appStatus ?? 'none') as 'pending' | 'rejected' | 'resubmit' | 'none',
    settings,
    rejectionReason: (appSnap.get('rejectionReason') as string | null) ?? null,
  };
});

/**
 * Admin: every ambassador, with how far each one is from their targets.
 *
 * The active-user count is resolved per ambassador, and the route scan is paid
 * for once for the whole page.
 *
 * shortcut: one edge query and one batched people read per ambassador. Fine for
 * the tens of ambassadors this program has; past a few hundred, read the
 * `ambassador_referrals` collection once and group it by `ambassadorId`.
 */
export const adminListAmbassadors = onCall({ timeoutSeconds: 120 }, async (req) => {
  requireAdmin(req);
  const [settings, snap, routeOwners] = await Promise.all([
    getAmbassadorSettings(),
    db.collection('ambassadors').limit(500).get(),
    uidsWithASavedRoute(),
  ]);
  return {
    ok: true,
    settings,
    ambassadors: await Promise.all(
      snap.docs.map(async (d) => {
        const recruits = await recruitsOf(d.id, routeOwners);
        return {
          uid: d.id,
          fullName: (d.get('fullName') as string) ?? '',
          mobile: (d.get('mobile') as string | null) ?? null,
          referralCode: (d.get('referralCode') as string) ?? '',
          status: (d.get('status') as AmbassadorStatus) ?? 'approved',
          payoutAccount: (d.get('payoutAccount') as Record<string, unknown> | null) ?? null,
          usersOnboarded: Math.max(0, Math.floor((d.get('usersOnboarded') as number | undefined) ?? 0)),
          progress: progress({ activeUsers: recruits.filter((r) => r.active).length }, settings),
        };
      }),
    ),
  };
});

/** The ambassador's own record, or a refusal. Used by both fleet calls. */
async function requireApprovedAmbassador(uid: string) {
  const snap = await db.doc(`ambassadors/${uid}`).get();
  if (!snap.exists || snap.get('status') !== 'approved') {
    invalid('Only an approved Velocity Ambassador has a fleet.');
  }
  return snap;
}

/**
 * Everyone this ambassador brought in, and what each of them has actually done.
 *
 * The same `recruitsOf` the salary is decided by, so the number on this list and
 * the number on the target bar can never disagree: one definition of "active",
 * in one function. Each row says which of the two outstanding conditions is
 * missing, because "34 of your 60 people are not active" is useless to an
 * ambassador who cannot see whether to ask them for a route or for a ride.
 *
 * What comes back is a name and what they have done. Not a phone number: an
 * ambassador needs to tell their recruits apart and send one a nudge, and
 * neither of those needs somebody else's number.
 */
export const getMyAmbassadorFleet = onCall(async (req) => {
  const { uid } = requireAuth(req);
  await requireApprovedAmbassador(uid);

  const fleet = await recruitsOf(uid, await uidsWithASavedRoute());
  // `activeRiders` keeps its name for the apps already installed, and now means
  // the full three-condition count the targets use.
  return { ok: true, activeRiders: fleet.filter((f) => f.active).length, fleet };
});

/**
 * "Book a ride" — an ambassador nudging the people they brought in.
 *
 * Either one of them or all of them, which is the whole feature: a nudge to
 * everybody is how a campus ambassador fills a morning, and a nudge to one
 * person is how they chase the friend who installed the app and stopped.
 *
 * Three things make this safe to expose to a few hundred students:
 *
 *  - **The words are ours.** No free text field. An ambassador with a message
 *    box and a hundred recipients is a spam channel with our name on the
 *    notification, and nobody asked for one.
 *  - **Only their own recruits.** A uid that is not on this ambassador's
 *    edge is refused, so the callable cannot be used to push to any account
 *    somebody can guess.
 *  - **Rationed.** Everyone, once a day; one person, a few times a day. The
 *    recruit who is nudged every hour uninstalls the app, and that costs the
 *    ambassador the very target this is meant to help them hit.
 */
export const notifyMyFleet = onCall({ timeoutSeconds: 120 }, async (req) => {
  const { uid } = requireAuth(req);
  const me = await requireApprovedAmbassador(uid);

  const parsed = z.object({ to: docId.optional() }).safeParse(req.data ?? {});
  if (!parsed.success) invalid('Invalid request.');
  const { to } = parsed.data;

  await rateLimit(uid, to ? 'ambassadorNudgeOne' : 'ambassadorNudgeAll', to ? 20 : 1, 86_400);

  let targets: string[];
  if (to) {
    const edge = await db.doc(`ambassador_referrals/${to}`).get();
    if (!edge.exists || edge.get('ambassadorId') !== uid) {
      invalid('That person is not in your fleet.');
    }
    targets = [to];
  } else {
    const edges = await db
      .collection('ambassador_referrals')
      .where('ambassadorId', '==', uid)
      .limit(FLEET_LIMIT)
      .get();
    targets = edges.docs.map((e) => e.id);
  }
  if (!targets.length) invalid('Nobody has used your code yet.');

  const who = ((me.get('fullName') as string | undefined) ?? '').trim() || 'Your Velocity Ambassador';
  const title = 'Book your ride with Velocity';
  const body = `${who} is inviting you to book a ride. Open Velocity Rides and go.`;

  // In chunks: a hundred sequential pushes is a two-minute function, and a
  // hundred at once is a thundering herd on FCM.
  let sent = 0;
  for (let i = 0; i < targets.length; i += 20) {
    const chunk = targets.slice(i, i + 20);
    const results = await Promise.allSettled(
      chunk.map((target) => notifyUser(target, title, body, 'system', { screen: 'home' })),
    );
    sent += results.filter((r) => r.status === 'fulfilled').length;
  }

  logger.info('Ambassador nudged their fleet', { uid, asked: targets.length, sent });
  return { ok: true, sent, asked: targets.length };
});
