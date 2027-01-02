/**
 * The content-report queue, against the emulators.
 *
 * `contentReports` is written by the app and, until these two callables, read by
 * nobody: `firestore.rules` does not open the collection, so a report could only
 * be seen by opening the database by hand. The app promises the customer that a
 * person replies within one working day and the App Store reply says the same,
 * so what is tested here is that a person can actually reach the queue — and
 * that nobody else can.
 */
import type admin from 'firebase-admin';
import { beforeEach, describe, expect, it } from 'vitest';

import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { adminListContentReports, adminResolveContentReport } from '../report';

const ADMIN = 'someone-at-berreto';

type Callable = { run: (req: unknown) => Promise<unknown> };

// `null` is how a caller with no role at all is asked for, not `undefined`: a
// default parameter swallows an explicit undefined and would hand back 'admin'.
const as = (uid: string, role: string | null) => ({
  auth: { uid, token: { uid, ...(role ? { role } : {}) } as unknown as admin.auth.DecodedIdToken },
});

const list = (uid = ADMIN, role: string | null = 'admin') =>
  (adminListContentReports as unknown as Callable).run({ data: {}, ...as(uid, role) }) as Promise<{
    reports: { id: string; state?: string; reason?: string }[];
  }>;

const resolve = (data: unknown, uid = ADMIN, role: string | null = 'admin') =>
  (adminResolveContentReport as unknown as Callable).run({ data, ...as(uid, role) });

describe('the content-report queue', () => {
  beforeEach(async () => {
    await clearFirestore();
    await db().doc('contentReports/older').set({ uid: 'a-customer', reason: 'sexual', state: 'open', atMs: 1000 });
    await db().doc('contentReports/newest').set({ uid: 'another', reason: 'hate', state: 'open', atMs: 9000 });
  });

  it('shows an admin every report, the newest first', async () => {
    const { reports } = await list();
    expect(reports.map((r) => r.id)).toEqual(['newest', 'older']);
    expect(reports[0].reason).toBe('hate');
  });

  it('is closed to a customer and to a caller with no role at all', async () => {
    await expect(list('a-customer', 'user')).rejects.toThrow(/role/i);
    await expect(list('a-customer', null)).rejects.toThrow(/role/i);
  });

  it('records who read a report and what they decided', async () => {
    await resolve({ id: 'older', outcome: 'resolved', note: 'Content removed from the account.' });
    const row = (await db().doc('contentReports/older').get()).data()!;
    expect(row.state).toBe('resolved');
    expect(row.reviewedBy).toBe(ADMIN);
    expect(row.resolutionNote).toBe('Content removed from the account.');
    expect(typeof row.reviewedAtMs).toBe('number');
    // The report itself is kept: what was said is the record, the outcome is a field on it.
    expect(row.reason).toBe('sexual');
  });

  it('refuses an outcome it does not know, and a report that is not there', async () => {
    await expect(resolve({ id: 'older', outcome: 'ignored' })).rejects.toThrow(/Choose a report/);
    await expect(resolve({ id: 'never-existed', outcome: 'resolved' })).rejects.toThrow(/no longer there/);
    // Unchanged by either refusal.
    expect((await db().doc('contentReports/older').get()).data()!.state).toBe('open');
  });

  it('will not let a customer close their own report', async () => {
    await expect(resolve({ id: 'older', outcome: 'dismissed' }, 'a-customer', 'user')).rejects.toThrow(/role/i);
    expect((await db().doc('contentReports/older').get()).data()!.state).toBe('open');
  });
});
