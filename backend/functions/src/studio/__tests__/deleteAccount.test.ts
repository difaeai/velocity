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

const files = vi.hoisted(() => new Set<string>());
vi.mock('firebase-admin/storage', () => ({
  getStorage: () => ({ bucket: () => ({ deleteFiles: async ({ prefix }: { prefix: string }) => {
    for (const f of files) if (f.startsWith(prefix)) files.delete(f);
  } }) }),
}));
import { getAuth } from 'firebase-admin/auth';
import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { studioDeleteAccount } from '../deleteAccount';

const UID = 'leaving-customer';
const WID = 'ws-of-the-leaver';

const run = (uid = UID, auth_time = Math.floor(Date.now() / 1000)) => (studioDeleteAccount as unknown as { run: (r: unknown) => Promise<unknown> }).run({ data: {}, auth: { uid, token: { email: 'bye@example.com', auth_time } } });

describe('a customer deleting their own account', () => {
  beforeEach(async () => {
    await clearFirestore();
    await getAuth().deleteUser(UID).catch(() => undefined);
    await getAuth().createUser({ uid: UID, email: 'bye@example.com' });
    files.clear();
    files.add(`workspaces/${WID}/social/video.mp4`);
    files.add(`studioSignup/${UID}/payments/receipt.png`);
    files.add('workspaces/other/social/video.mp4');
    await db().doc(`studioUsers/${UID}/desks/${WID}/sessions/chat1/turns/q1`).set({ question: 'Private' });
    await db().doc(`studioUsers/${UID}/refusals/r1`).set({ rule: 'hate', text: 'what they asked for' });
    await db().doc('contentReports/theirs').set({ uid: UID, quote: 'an answer', note: 'what is wrong with it' });
    await db().doc('contentReports/another').set({ uid: 'someone-else', quote: 'an answer' });
    await db().doc('vexaPages/mypage').set({ wid: WID });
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
    await expect(getAuth().getUser(UID)).rejects.toMatchObject({ code: 'auth/user-not-found' });
    expect((await db().doc(`studioUsers/${UID}/desks/${WID}/sessions/chat1/turns/q1`).get()).exists).toBe(false);
    expect((await db().doc(`studioUsers/${UID}/refusals/r1`).get()).exists).toBe(false);
    expect((await db().doc('contentReports/theirs').get()).exists).toBe(false);
    expect((await db().doc('contentReports/another').get()).exists).toBe(true);
    expect((await db().doc('vexaPages/mypage').get()).exists).toBe(false);
    expect([...files]).toEqual(['workspaces/other/social/video.mp4']);
  });

  it('takes what it left outside the workspace, and nothing of anybody else', async () => {
    const gone = {
      'socialSafetyReports/theirs': { workspace: WID, reportedBy: UID, contentExcerpt: { caption: 'a post' } },
      'socialSafetyReports/by-a-team-mate': { workspace: WID, reportedBy: 'someone-else' },
      'socialSafetyReports/on-another-team': { workspace: 'ws-of-another', reportedBy: UID },
      'storeConnectStates/half-way': { wid: WID, uid: UID, url: 'https://their-shop.example' },
      'agentWaLines/their-number': { wid: WID, verifyToken: 'v' },
      'agentCallKeys/a-call': { wid: WID, key: 'k' },
      'auditLogs/connected': { type: 'social.connected', actor: UID, displayName: 'Their page' },
    };
    const stays = {
      'socialSafetyReports/another': { workspace: 'ws-of-another', reportedBy: 'someone-else' },
      'storeConnectStates/another': { wid: 'ws-of-another', uid: 'someone-else' },
      'agentWaLines/another': { wid: 'ws-of-another', verifyToken: 'v' },
      'auditLogs/connected-by-another': { type: 'social.connected', actor: 'someone-else' },
      'auditLogs/a-ride': { type: 'ride.cancelled', actor: UID },
    };
    for (const [path, row] of Object.entries({ ...gone, ...stays })) await db().doc(path).set(row);
    const logged = { type: 'studio.startAccount', actor: 'admin', wid: WID };
    await db().doc('auditLogs/on-their-workspace').set({ ...logged, detail: { email: 'bye@example.com' }, phoneNumberId: '1', wabaId: '2' });
    await run();
    for (const path of Object.keys(gone)) expect((await db().doc(path).get()).exists, path).toBe(false);
    for (const path of Object.keys(stays)) expect((await db().doc(path).get()).exists, path).toBe(true);
    expect((await db().doc('auditLogs/on-their-workspace').get()).data()).toEqual({ ...logged, detail: null, phoneNumberId: null, wabaId: null });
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

  it('requires recent authentication before touching any data', async () => {
    await expect(run(UID, 1)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect((await db().doc(`workspaces/${WID}`).get()).exists).toBe(true);
  });

  it('keeps a shared ride identity and removes its Vexa access', async () => {
    await getAuth().setCustomUserClaims(UID, { role: 'driver', ws: WID });
    await run();
    expect((await getAuth().getUser(UID)).customClaims).toEqual({ role: 'driver' });
  });

  it('wants somebody signed in', async () => {
    await expect((studioDeleteAccount as unknown as { run: (r: unknown) => Promise<unknown> }).run({ data: {} })).rejects.toMatchObject({
      message: expect.stringMatching(/signed in/i),
    });
    expect((await db().doc(`studioUsers/${UID}`).get()).exists).toBe(true);
  });

  it('is harmless for somebody who never finished signing up', async () => {
    await getAuth().deleteUser('never-got-started').catch(() => undefined);
    await getAuth().createUser({uid:'never-got-started'});
    expect(await run('never-got-started')).toMatchObject({ ok: true, workspaces: 0 });
    await expect(getAuth().getUser('never-got-started')).rejects.toMatchObject({ code: 'auth/user-not-found' });
  });
});
