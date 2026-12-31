/**
 * The two rules the passenger CNIC submit applies (domain/cnicVerification.ts).
 *
 * The expiry rule's whole point is that it refuses ONLY a date it actually read
 * and that has actually passed. A lifetime card, an unreadable photograph and a
 * dead engine all have to go through to the admin — refusing them would refuse
 * most of the country, and a rider whose card is fine would be left stuck behind
 * a red warning with nothing they could do about it. Each of those is a case
 * below, because each of them is a way to lock honest riders out.
 */
import { describe, it, expect } from 'vitest';

import { cnicObjectName, cnicOnFile, expiredCnicReason } from '../../domain/cnicVerification';

const UID = 'cnic-rider';
// Fixed so the cases do not change meaning with the calendar.
const NOW = Date.UTC(2026, 11, 31);

describe('expiredCnicReason', () => {
  it('refuses a card whose printed expiry has passed, and names the date', () => {
    expect(expiredCnicReason('2020-01-31', NOW)).toMatch(/expired on 2020-01-31/);
  });

  it('refuses a card printed the way cards are printed here (day first)', () => {
    expect(expiredCnicReason('31-01-2020', NOW)).toMatch(/expired on 2020-01-31/);
  });

  it('lets a card that is still in date through', () => {
    expect(expiredCnicReason('2099-12-31', NOW)).toBeNull();
  });

  it('lets a card expiring tomorrow through — close is not expired', () => {
    expect(expiredCnicReason('2027-01-01', NOW)).toBeNull();
  });

  it('lets a lifetime card through, having no expiry to read', () => {
    expect(expiredCnicReason('Lifetime', NOW)).toBeNull();
  });

  it('lets a card through when no date came off the photograph', () => {
    expect(expiredCnicReason(null, NOW)).toBeNull();
    expect(expiredCnicReason('', NOW)).toBeNull();
    expect(expiredCnicReason('garbled', NOW)).toBeNull();
  });
});

describe('cnicOnFile — the gate on booking a ride', () => {
  it('lets a submitted card book, without waiting for an admin', () => {
    // The whole point: requiring `verified` would park every rider in the
    // country behind the review queue.
    expect(cnicOnFile({ status: 'pending' })).toBe(true);
    expect(cnicOnFile({ status: 'verified' })).toBe(true);
  });

  it('refuses a rider who has never submitted one', () => {
    expect(cnicOnFile(null)).toBe(false);
    expect(cnicOnFile(undefined)).toBe(false);
    expect(cnicOnFile({})).toBe(false);
  });

  it('refuses the expired card the submit sent back', () => {
    expect(cnicOnFile({ status: 'rejected' })).toBe(false);
  });

  it('refuses a status it does not recognise rather than waving it through', () => {
    expect(cnicOnFile({ status: 'approved' })).toBe(false);
    expect(cnicOnFile({ status: '' })).toBe(false);
  });
});

describe('cnicObjectName', () => {
  it('accepts a file sitting directly in the rider\u2019s own folder', () => {
    expect(cnicObjectName(UID, `cnic/${UID}/front-1700000000000`)).toBe('front-1700000000000');
  });

  it('refuses another rider\u2019s folder', () => {
    expect(cnicObjectName(UID, 'cnic/someone-else/front-1')).toBeNull();
  });

  it('refuses a path that nests or climbs out of the folder', () => {
    expect(cnicObjectName(UID, `cnic/${UID}/nested/front-1`)).toBeNull();
    expect(cnicObjectName(UID, `cnic/${UID}/../someone-else/front-1`)).toBeNull();
  });

  it('refuses an empty object name and a different prefix', () => {
    expect(cnicObjectName(UID, `cnic/${UID}/`)).toBeNull();
    expect(cnicObjectName(UID, `drivers/${UID}/documents/front-1`)).toBeNull();
  });
});
