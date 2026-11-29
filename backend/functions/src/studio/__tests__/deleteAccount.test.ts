/**
 * A customer deleting their own account, against the emulators.
 *
 * Both stores require this to happen in the app and to be real, so what is
 * tested is that it actually empties: the workspace and what is under it, the
 * user record, and the sign-in. And that it stops where it should — somebody
 * else's workspace is not theirs to delete, and the payments stay as figures
 * because money that changed hands is a record the business keeps.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../mailer', () => ({ sendStudioMail: async () => undefined }));
vi.mock('../paymentCheck', () => ({ checkStudioPayment: async () => undefined }));

const deleted: string[] = [];
vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({
    deleteUser: async (uid: string) => {
      deleted.push(uid);
    },
  }),
}));

import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { studioDeleteAccount } from '../deleteAccount';

const UID = 'leaving-customer';
const WID = 'ws-of-the-leaver';

const run = (uid = UID) => (studioDeleteAccount as unknown as { run: (r: unknown) => Promise<unknown> }).run({ data: {}, auth: { uid, token: { email: 'bye@example.com' } } });

describe('a customer deleting their own account', () => {
  beforeEach(async () => {
    await clearFirestore();
    deleted.length = 0;
    await db().doc(`workspaces/${WID}`).set({ ownerUid: UID, name: 'Theirs', plan: 'all', paidUntilMs: Date.now() + 86_400_000 });
    await db().doc(`workspaces/${WID}/content/a-post`).set({ text: 'something she wrote' });
    await db().doc(`workspaces/${WID}/creditLog/one`).set({ days: 5 });
    await db().doc(`studioUsers/${UID}`).set({ wid: WID, trialUsedAtMs: 1 });
    await db().doc('studioPayments/pay-1').set({ uid: UID, email: 'bye@example.com', business: 'Theirs', amountUsd: 32, status: 'approved' });
  });

  it('takes the workspace, everything under it, and the sign-in', async () => {
    expect(await run()).toMatchObject({ ok: true, workspaces: 1 });

    expect((await db().doc(`workspaces/${WID}`).get()).exists).toBe(false);
    expect((await db().doc(`workspaces/${WID}/content/a-post`).get()).exists).toBe(false);
    expect((await db().doc(`workspaces/${WID}/creditLog/one`).get()).exists).toBe(false);
    expect((await db().doc(`studioUsers/${UID}`).get()).exists).toBe(false);
    expect(deleted).toEqual([UID]);
  });

  it('keeps the payment as a figure, with the person taken out of it', async () => {
    await run();
    const pay = (await db().doc('studioPayments/pay-1').get()).data() ?? {};
    expect(pay.amountUsd).toBe(32);
    expect(pay.email).toBeNull();
    expect(pay.business).toBeNull();
    expect(pay.uid).not.toBe(UID);
    expect(pay.accountDeletedAtMs).toBeGreaterThan(0);
  });

  it('never deletes a workspace somebody else owns', async () => {
    await db().doc('workspaces/ws-of-another').set({ ownerUid: 'someone-else', name: 'Not theirs' });
    await run();
    expect((await db().doc('workspaces/ws-of-another').get()).exists).toBe(true);
  });

  it('wants somebody signed in', async () => {
    await expect((studioDeleteAccount as unknown as { run: (r: unknown) => Promise<unknown> }).run({ data: {} })).rejects.toMatchObject({
      message: expect.stringMatching(/signed in/i),
    });
    expect((await db().doc(`studioUsers/${UID}`).get()).exists).toBe(true);
  });

  it('is harmless for somebody who never finished signing up', async () => {
    expect(await run('never-got-started')).toMatchObject({ ok: true, workspaces: 0 });
    expect(deleted).toEqual(['never-got-started']);
  });
});
