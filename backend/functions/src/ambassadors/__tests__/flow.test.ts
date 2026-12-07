/**
 * Velocity Ambassador Program, end to end, against the emulator.
 *
 * The whole life of an ambassador: apply with one document, get approved, hand
 * out the code, watch the active-user count move, add a bank account, get paid.
 *
 * The things that must never regress, because each of them is somebody's
 * salary:
 *   - one recruit counts once, for ever;
 *   - a recruit counts as ACTIVE only with all three of the owner's conditions
 *     — signed up on the code, a route saved in My Routes, and a ride taken —
 *     and 75 of those is what unlocks PKR 20,000 a month;
 *   - the ambassador's code and a partner's code share one box in the profile
 *     and never collide;
 *   - an ambassador's recruit earns the ambassador NOTHING per ride — they are
 *     paid on targets, not on fares;
 *   - a bank account can only be set by its owner, and only after approval.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { clearFirestore, db, makeReq } from '../../travelMate/__tests__/helpers';
import {
  adminListAmbassadors,
  adminReviewAmbassador,
  applyAmbassador,
  getMyAmbassador,
  getMyAmbassadorFleet,
  notifyMyFleet,
  setAmbassadorPayout,
} from '../index';
import { claimPartnerReferral } from '../referrals';

const AMB = 'amb1';
const ADMIN = 'admin1';
const RECRUIT = 'recruit1';

/** A storage URL that passes the "our own bucket" check. */
const DOC_URL = 'https://firebasestorage.googleapis.com/v0/b/x/o/cv.pdf';

/**
 * Call a callable as `uid`. `admin` puts the admin role on the token, which is
 * where requireAdmin reads it from (lib/guards.ts requireAuth).
 */
function call<T>(fn: unknown, data: unknown, uid: string, admin = false): Promise<T> {
  const req = makeReq(data, uid) as unknown as {
    auth: { uid: string; token: Record<string, unknown> };
  };
  if (admin) req.auth.token.role = 'admin';
  // `.run` is the handler without the HTTP wrapper, which is what the other
  // callable suites use — the wrapper wants a real request to stream from.
  return (fn as { run: (r: unknown) => Promise<T> }).run(req);
}

async function approvedAmbassador(): Promise<string> {
  await call(applyAmbassador, { cvUrl: DOC_URL, acceptedTerms: true }, AMB);
  const res = await call<{ code: string }>(
    adminReviewAmbassador,
    { uid: AMB, decision: 'approve' },
    ADMIN,
    true,
  );
  return res.code;
}

beforeEach(async () => {
  await clearFirestore();
  await db().doc(`users/${AMB}`).set({ name: 'Hassan Raza', phoneNumber: '+923001234567' });
  await db().doc(`users/${RECRUIT}`).set({ name: 'Ayesha Khan', phoneNumber: '+923009999999' });
});

describe('applying', () => {
  it('takes a CV or a CNIC, and the name off the profile', async () => {
    await call(applyAmbassador, { cvUrl: DOC_URL, acceptedTerms: true }, AMB);
    const app = await db().doc(`ambassadorApplications/${AMB}`).get();
    expect(app.get('status')).toBe('pending');
    // Never typed into a form — taken from the account (owner).
    expect(app.get('fullName')).toBe('Hassan Raza');
    expect(app.get('mobile')).toBe('+923001234567');
  });

  it('accepts a CNIC photo instead of a CV', async () => {
    await call(applyAmbassador, { cnicUrl: DOC_URL, acceptedTerms: true }, AMB);
    expect((await db().doc(`ambassadorApplications/${AMB}`).get()).get('cnicUrl')).toBe(DOC_URL);
  });

  it('refuses an application with neither document', async () => {
    await expect(call(applyAmbassador, { acceptedTerms: true }, AMB)).rejects.toThrow(
      /CV or a photo of your CNIC/i,
    );
  });

  it('refuses a document hosted somewhere that is not ours', async () => {
    await expect(
      call(applyAmbassador, { cvUrl: 'https://evil.example.com/cv.pdf', acceptedTerms: true }, AMB),
    ).rejects.toThrow(/upload your document/i);
  });

  it('refuses somebody with no name on their profile, and says what to do', async () => {
    await db().doc(`users/${AMB}`).set({ displayName: 'New User' });
    await expect(
      call(applyAmbassador, { cvUrl: DOC_URL, acceptedTerms: true }, AMB),
    ).rejects.toThrow(/add your name/i);
  });

  it('refuses a second application while one is waiting', async () => {
    await call(applyAmbassador, { cvUrl: DOC_URL, acceptedTerms: true }, AMB);
    await expect(
      call(applyAmbassador, { cvUrl: DOC_URL, acceptedTerms: true }, AMB),
    ).rejects.toThrow(/already waiting/i);
  });
});

describe('approval', () => {
  it('mints a code and opens the board at zero', async () => {
    const code = await approvedAmbassador();
    expect(code).toMatch(/^\d{5}$/);

    const me = await call<{
      stage: string;
      progress: { activeUsers: number; usersRemaining: number; tier: number; salaryPkr: number };
    }>(getMyAmbassador, {}, AMB);
    expect(me.stage).toBe('active');
    expect(me.progress.activeUsers).toBe(0);
    expect(me.progress.usersRemaining).toBe(75);
    expect(me.progress.tier).toBe(0);
    expect(me.progress.salaryPkr).toBe(0);
  });

  it('refuses a rejection with no reason — the applicant must know what to fix', async () => {
    await call(applyAmbassador, { cvUrl: DOC_URL, acceptedTerms: true }, AMB);
    await expect(
      call(adminReviewAmbassador, { uid: AMB, decision: 'reject' }, ADMIN, true),
    ).rejects.toThrow(/reason/i);
  });

  it('keeps the same code if an admin approves twice — posters already carry it', async () => {
    const first = await approvedAmbassador();
    await db().doc(`ambassadorApplications/${AMB}`).set({ status: 'pending' }, { merge: true });
    const again = await call<{ code: string }>(
      adminReviewAmbassador,
      { uid: AMB, decision: 'approve' },
      ADMIN,
      true,
    );
    expect(again.code).toBe(first);
  });

  it('is refused to a non-admin', async () => {
    await call(applyAmbassador, { cvUrl: DOC_URL, acceptedTerms: true }, AMB);
    await expect(
      call(adminReviewAmbassador, { uid: AMB, decision: 'approve' }, RECRUIT),
    ).rejects.toThrow();
  });
});

describe('the 75-active-user target', () => {
  /** Saves a route in My Routes for `uid` — the owner's second condition. */
  async function saveRoute(uid: string): Promise<void> {
    await db()
      .doc(`users/${uid}/dailyRoutes/r1`)
      .set({ pickup: { lat: 31.5, lng: 74.3 }, dropoff: { lat: 31.6, lng: 74.4 }, time: '08:30' });
  }

  it('does NOT count a recruit who only typed the code in', async () => {
    const code = await approvedAmbassador();
    await call(claimPartnerReferral, { code }, RECRUIT);

    const me = await call<{ usersOnboarded: number; progress: { activeUsers: number; usersRemaining: number } }>(
      getMyAmbassador,
      {},
      AMB,
    );
    // Signed up, yes — active, no. Signing up is one of three conditions.
    expect(me.usersOnboarded).toBe(1);
    expect(me.progress.activeUsers).toBe(0);
    expect(me.progress.usersRemaining).toBe(75);
  });

  it('needs the route AND the ride, not either one', async () => {
    const code = await approvedAmbassador();
    await call(claimPartnerReferral, { code }, RECRUIT);

    // A route and no ride.
    await saveRoute(RECRUIT);
    let me = await call<{ progress: { activeUsers: number; usersRemaining: number } }>(
      getMyAmbassador,
      {},
      AMB,
    );
    expect(me.progress.activeUsers).toBe(0);

    // A ride as well — now they count, and the countdown moves to 74.
    await db().doc(`users/${RECRUIT}`).set({ totalTrips: 1 }, { merge: true });
    me = await call<{ progress: { activeUsers: number; usersRemaining: number } }>(
      getMyAmbassador,
      {},
      AMB,
    );
    expect(me.progress.activeUsers).toBe(1);
    expect(me.progress.usersRemaining).toBe(74);
  });

  it('does not count a rider with no route', async () => {
    const code = await approvedAmbassador();
    await call(claimPartnerReferral, { code }, RECRUIT);
    await db().doc(`users/${RECRUIT}`).set({ totalTrips: 9 }, { merge: true });

    const me = await call<{ progress: { activeUsers: number } }>(getMyAmbassador, {}, AMB);
    expect(me.progress.activeUsers).toBe(0);
  });

  it('does not count somebody else’s active rider', async () => {
    // A route and a ride on an account that never typed this code in. The
    // route scan is nationwide, so this is the test that stops it leaking.
    const code = await approvedAmbassador();
    await call(claimPartnerReferral, { code }, RECRUIT);
    await saveRoute(RECRUIT);
    await db().doc(`users/${RECRUIT}`).set({ totalTrips: 1 }, { merge: true });
    await db().doc('users/outsider').set({ name: 'Nobody', totalTrips: 40 });
    await saveRoute('outsider');

    const me = await call<{ progress: { activeUsers: number } }>(getMyAmbassador, {}, AMB);
    expect(me.progress.activeUsers).toBe(1);
  });

  it('counts one recruit once, however many times they try', async () => {
    const code = await approvedAmbassador();
    await call(claimPartnerReferral, { code }, RECRUIT);
    await expect(call(claimPartnerReferral, { code }, RECRUIT)).rejects.toThrow(/already linked/i);

    const me = await call<{ usersOnboarded: number }>(getMyAmbassador, {}, AMB);
    expect(me.usersOnboarded).toBe(1);
  });

  it('refuses an ambassador redeeming their own code', async () => {
    const code = await approvedAmbassador();
    await expect(call(claimPartnerReferral, { code }, AMB)).rejects.toThrow(/your own/i);
  });

  it('refuses a code whose ambassador is not approved', async () => {
    await call(applyAmbassador, { cvUrl: DOC_URL, acceptedTerms: true }, AMB);
    // A code only exists after approval, so nothing resolves yet.
    await expect(call(claimPartnerReferral, { code: '12345' }, RECRUIT)).rejects.toThrow(
      /does not exist/i,
    );
  });

  it('binds no fleet — an ambassador earns nothing per ride', async () => {
    const code = await approvedAmbassador();
    await call(claimPartnerReferral, { code }, RECRUIT);
    const edge = await db().doc(`ambassador_referrals/${RECRUIT}`).get();
    expect(edge.get('ambassadorId')).toBe(AMB);
    // The per-ride commission path reads passenger_referrals; an ambassador's
    // recruit must not appear there, or every ride they take would pay out.
    expect((await db().doc(`passenger_referrals/${RECRUIT}`).get()).exists).toBe(false);
  });
});

describe('the second target the program used to have', () => {
  /**
   * GONE, NOT HIDDEN.
   *
   * The sales leg counted an ambassador's recruits who went on to buy a
   * Starter or Pro plan; Earn with Velocity left the app on 2026-12-03 and the
   * owner replaced the whole program with one ladder on 2026-12-07. Nothing in
   * the response may still quote a sales target or a per-sale commission, or a
   * client will render a target nobody can work.
   */
  it('is not in the response any more', async () => {
    const code = await approvedAmbassador();
    await call(claimPartnerReferral, { code }, RECRUIT);

    const me = await call<{ progress: Record<string, unknown>; settings: Record<string, unknown> }>(
      getMyAmbassador,
      {},
      AMB,
    );
    for (const dead of ['partnersSold', 'partnersRemaining', 'payKind', 'rateUnset', 'salaryUnlocked']) {
      expect(me.progress).not.toHaveProperty(dead);
    }
    for (const dead of ['partnerTarget', 'commissionPerPartnerPkr']) {
      expect(me.settings).not.toHaveProperty(dead);
    }
    expect(me.settings.tier1Users).toBe(75);
    expect(me.settings.tier1SalaryPkr).toBe(20_000);
    expect(me.settings.tier2Users).toBe(150);
    expect(me.settings.tier2SalaryPkr).toBe(50_000);
  });
});

describe('the bank account', () => {
  it('is set by the ambassador after approval', async () => {
    await approvedAmbassador();
    await call(
      setAmbassadorPayout,
      { accountTitle: 'Hassan Raza', accountNumber: 'PK36SCBL0000001123456702', bankName: 'HBL' },
      AMB,
    );
    const me = await call<{ payoutAccount: { bankName: string } }>(getMyAmbassador, {}, AMB);
    expect(me.payoutAccount.bankName).toBe('HBL');
  });

  it('cannot be set before approval — we hold no bank details for a stranger', async () => {
    await call(applyAmbassador, { cvUrl: DOC_URL, acceptedTerms: true }, AMB);
    await expect(
      call(
        setAmbassadorPayout,
        { accountTitle: 'Hassan Raza', accountNumber: '123456', bankName: 'HBL' },
        AMB,
      ),
    ).rejects.toThrow(/not been approved/i);
  });

  it('cannot be set on somebody else’s behalf', async () => {
    await approvedAmbassador();
    await expect(
      call(
        setAmbassadorPayout,
        { accountTitle: 'Hassan Raza', accountNumber: '123456', bankName: 'HBL' },
        RECRUIT,
      ),
    ).rejects.toThrow(/not been approved/i);
  });
});

describe('the admin desk', () => {
  it('lists every ambassador with their code, number and what is left', async () => {
    const code = await approvedAmbassador();
    await call(claimPartnerReferral, { code }, RECRUIT);

    const list = await call<{
      ambassadors: {
        fullName: string;
        mobile: string;
        referralCode: string;
        usersOnboarded: number;
        progress: { activeUsers: number; usersRemaining: number };
      }[];
    }>(adminListAmbassadors, {}, ADMIN, true);

    expect(list.ambassadors).toHaveLength(1);
    expect(list.ambassadors[0].fullName).toBe('Hassan Raza');
    expect(list.ambassadors[0].mobile).toBe('+923001234567');
    expect(list.ambassadors[0].referralCode).toBe(code);
    // Signed up but not active: no route, no ride.
    expect(list.ambassadors[0].usersOnboarded).toBe(1);
    expect(list.ambassadors[0].progress.activeUsers).toBe(0);
    expect(list.ambassadors[0].progress.usersRemaining).toBe(75);
  });

  it('is refused to a non-admin', async () => {
    await expect(call(adminListAmbassadors, {}, RECRUIT)).rejects.toThrow();
  });
});

describe('somebody who is not an ambassador', () => {
  it('is told so plainly rather than refused', async () => {
    const me = await call<{ stage: string }>(getMyAmbassador, {}, RECRUIT);
    expect(me.stage).toBe('none');
  });
});

/**
 * The fleet board and the nudge.
 *
 * Two of an ambassador's three numbers are counters that decide a salary, and
 * they are tested above. This is the third — of the people who installed on
 * this code, how many actually ride — and the button that chases the ones who
 * do not.
 *
 * The test that matters most here is the one that refuses a uid which is not
 * on this ambassador's edge. Without it the callable is a way to push a
 * notification to any account whose id somebody can guess.
 */
describe('the fleet, and asking them to ride', () => {
  const OTHER = 'recruit2';
  const STRANGER = 'stranger1';

  async function fleetOf(code: string) {
    await db().doc(`users/${OTHER}`).set({ name: 'Bilal Ahmed' });
    await db().doc(`users/${STRANGER}`).set({ name: 'Not Theirs' });
    await call(claimPartnerReferral, { code }, RECRUIT);
    await call(claimPartnerReferral, { code }, OTHER);
  }

  it('counts the same three conditions the salary does', async () => {
    const code = await approvedAmbassador();
    await fleetOf(code);
    // One of the two has a route and rides; the other installed and stopped.
    await db().doc(`users/${RECRUIT}`).set({ totalTrips: 3 }, { merge: true });
    await db()
      .doc(`users/${RECRUIT}/dailyRoutes/r1`)
      .set({ pickup: { lat: 31.5, lng: 74.3 }, dropoff: { lat: 31.6, lng: 74.4 }, time: '08:30' });

    const out = await call<{
      activeRiders: number;
      fleet: { uid: string; active: boolean; trips: number; hasSavedRoute: boolean }[];
    }>(getMyAmbassadorFleet, {}, AMB);

    expect(out.fleet).toHaveLength(2);
    expect(out.activeRiders).toBe(1);
    expect(out.fleet.find((f) => f.uid === RECRUIT)).toMatchObject({
      active: true,
      trips: 3,
      hasSavedRoute: true,
    });
    expect(out.fleet.find((f) => f.uid === OTHER)).toMatchObject({
      active: false,
      trips: 0,
      hasSavedRoute: false,
    });
  });

  it('never hands out a recruit’s phone number', async () => {
    const code = await approvedAmbassador();
    await fleetOf(code);
    const out = await call<{ fleet: Record<string, unknown>[] }>(getMyAmbassadorFleet, {}, AMB);
    for (const member of out.fleet) {
      expect(member).not.toHaveProperty('mobile');
      expect(member).not.toHaveProperty('phoneNumber');
    }
  });

  it('asks everybody on the code, and says how many it reached', async () => {
    const code = await approvedAmbassador();
    await fleetOf(code);
    const out = await call<{ sent: number; asked: number }>(notifyMyFleet, {}, AMB);
    expect(out.asked).toBe(2);
    expect(out.sent).toBe(2);
    // The nudge is a real notification on each recruit's own list.
    const inbox = await db().collection(`notifications/${RECRUIT}/items`).get();
    expect(inbox.docs.some((d) => String(d.get('title')).includes('Book your ride'))).toBe(true);
  });

  it('asks one person when told to', async () => {
    const code = await approvedAmbassador();
    await fleetOf(code);
    const out = await call<{ sent: number; asked: number }>(notifyMyFleet, { to: RECRUIT }, AMB);
    expect(out).toMatchObject({ asked: 1, sent: 1 });
    expect((await db().collection(`notifications/${OTHER}/items`).get()).empty).toBe(true);
  });

  it('refuses to push to somebody who is not on this ambassador’s code', async () => {
    const code = await approvedAmbassador();
    await fleetOf(code);
    await expect(call(notifyMyFleet, { to: STRANGER }, AMB)).rejects.toThrow();
    expect((await db().collection(`notifications/${STRANGER}/items`).get()).empty).toBe(true);
  });

  it('refuses the whole board to somebody who is not an approved ambassador', async () => {
    await expect(call(getMyAmbassadorFleet, {}, RECRUIT)).rejects.toThrow();
    await expect(call(notifyMyFleet, {}, RECRUIT)).rejects.toThrow();
  });

  it('says plainly when nobody has used the code yet', async () => {
    await approvedAmbassador();
    const out = await call<{ activeRiders: number; fleet: unknown[] }>(getMyAmbassadorFleet, {}, AMB);
    expect(out).toMatchObject({ activeRiders: 0, fleet: [] });
    await expect(call(notifyMyFleet, {}, AMB)).rejects.toThrow();
  });
});
