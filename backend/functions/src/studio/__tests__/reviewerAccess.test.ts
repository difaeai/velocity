/**
 * An admin opening a ready-made account, against the emulators.
 *
 * It exists because both stores refuse to create an account to review an app,
 * and normal sign-up cannot make one without an emailed code and a cleared
 * payment. So what matters here is that it does the whole job — verified,
 * workspace, paid days, the `ws` claim — and that it stays an admin's tool:
 * nobody else can call it, and it never quietly opens a second workspace for
 * somebody who already has one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../mailer', () => ({ sendStudioMail: async () => undefined }));
vi.mock('../paymentCheck', () => ({ checkStudioPayment: async () => undefined }));

const users = new Map<string, { uid: string; email: string; emailVerified: boolean; customClaims?: Record<string, unknown> }>();
vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({
    getUserByEmail: async (email: string) => {
      const hit = [...users.values()].find((u) => u.email === email);
      if (!hit) throw new Error('auth/user-not-found');
      return hit;
    },
    updateUser: async (uid: string, patch: { emailVerified?: boolean }) => {
      const u = users.get(uid)!;
      Object.assign(u, patch);
    },
    setCustomUserClaims: async (uid: string, claims: Record<string, unknown>) => {
      users.get(uid)!.customClaims = claims;
    },
  }),
}));

import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { adminStartStudioAccount } from '../reviewerAccess';

const ADMIN = { uid: 'an-admin', token: { role: 'admin' }, role: 'admin' };
const REVIEWER = 'playreview@velocityrides.app';

const run = (data: unknown, auth: unknown = ADMIN) =>
  (adminStartStudioAccount as unknown as { run: (r: unknown) => Promise<unknown> }).run({ data, auth });

const refused = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return 'no refusal';
  } catch (e) {
    const err = e as { canonicalName?: string; status?: string; message?: string };
    return `${err.canonicalName ?? err.status ?? 'unknown'} ${err.message ?? ''}`.trim();
  }
};

describe('an account an admin opens for somebody', () => {
  beforeEach(async () => {
    await clearFirestore();
    users.clear();
    users.set('reviewer-uid', { uid: 'reviewer-uid', email: REVIEWER, emailVerified: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('verifies the address, opens a paid workspace, and hands over the claim', async () => {
    const out = (await run({ email: REVIEWER, days: 60 })) as { workspaceId: string; paidUntilMs: number };
    expect(out.workspaceId).toBeTruthy();

    const ws = (await db().doc(`workspaces/${out.workspaceId}`).get()).data() ?? {};
    expect(ws).toMatchObject({ ownerUid: 'reviewer-uid', ownerEmail: REVIEWER, plan: 'all', trialEndsAtMs: 0 });
    expect(ws.paidUntilMs).toBeGreaterThan(Date.now() + 59 * 86_400_000);
    expect(ws.accessUntilMs).toBe(ws.paidUntilMs);
    // Not a sale: the reports can tell.
    expect(ws.comped).toMatchObject({ by: ADMIN.uid, days: 60 });

    expect(users.get('reviewer-uid')!.emailVerified).toBe(true);
    expect(users.get('reviewer-uid')!.customClaims).toMatchObject({ ws: out.workspaceId });

    const user = (await db().doc('studioUsers/reviewer-uid').get()).data() ?? {};
    expect(user).toMatchObject({ emailVerified: true, wid: out.workspaceId, comped: true });
  });

  it('shows the customer why their plan is running, at zero', async () => {
    const out = (await run({ email: REVIEWER, reason: 'Play review' })) as { workspaceId: string };
    const pay = (await db().doc(`studioPayments/comp_${out.workspaceId}`).get()).data() ?? {};
    expect(pay).toMatchObject({ amountUsd: 0, kind: 'comp', method: 'comp', status: 'approved', note: 'Play review' });
  });

  it('is an admin tool and nobody else can call it', async () => {
    expect(await refused(run({ email: REVIEWER }, { uid: 'a-customer', token: {}, role: 'passenger' }))).toMatch(
      /PERMISSION_DENIED|permission-denied|admin/i,
    );
    expect((await db().collection('workspaces').get()).empty).toBe(true);
    expect(users.get('reviewer-uid')!.emailVerified).toBe(false);
  });

  it('never opens a second workspace for the same person', async () => {
    const first = (await run({ email: REVIEWER })) as { workspaceId: string };
    expect(await refused(run({ email: REVIEWER }))).toMatch(/already has a workspace/i);
    expect((await db().collection('workspaces').get()).size).toBe(1);
    expect((await db().doc(`workspaces/${first.workspaceId}`).get()).exists).toBe(true);
  });

  it('asks for an account that exists, and a sane number of days', async () => {
    expect(await refused(run({ email: 'nobody@example.com' }))).toMatch(/No account with that address/i);
    // The refusal carries zod's own words, which say what is wrong with it.
    expect(await refused(run({ email: REVIEWER, days: 0 }))).toMatch(/greater than or equal to 1/i);
    expect(await refused(run({ email: 'not-an-address' }))).toMatch(/email|Which account/i);
  });
});
