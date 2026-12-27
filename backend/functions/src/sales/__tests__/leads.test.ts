/**
 * Finding buyers when a source does not answer, against the emulators. On 27 December 2026 the live desk
 * said it had "found 0" while neither the map nor the web had been searched at all.
 */
import type { CallableRequest } from 'firebase-functions/v2/https';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { clearFirestore, makeReq } from '../../travelMate/__tests__/helpers';
import { findBySearch, findOnMap } from '../find';
import { salesFindLeads } from '../index';

vi.mock('../find', () => ({ findOnMap: vi.fn(), findBySearch: vi.fn() }));

const find = () => {
  const req = makeReq({ kind: 'gyms', city: 'Lahore', write: false }, 'boss') as CallableRequest;
  (req.auth as { token: Record<string, unknown> }).token = { uid: 'boss', role: 'admin' };
  return salesFindLeads.run(req);
};

beforeEach(clearFirestore);

describe('finding buyers', () => {
  it('keeps what one source found and says in words that the other did not answer', async () => {
    vi.mocked(findOnMap).mockRejectedValue(new Error('The map answered 504.'));
    vi.mocked(findBySearch).mockResolvedValue([{ name: 'Iron Den', website: null, email: null, phone: '+92 300', source: 'search' }]);
    expect(await find()).toMatchObject({ ok: true, found: 1, added: 1, note: 'The map was too busy to answer.' });
  });

  it('does not call it "found 0" when nothing was searched', async () => {
    vi.mocked(findOnMap).mockRejectedValue(new Error('fetch failed'));
    vi.mocked(findBySearch).mockRejectedValue(new Error('429: billing'));
    await expect(find()).rejects.toMatchObject({ code: 'unavailable', message: expect.stringMatching(/^Neither the map nor the web/) });
  });
});
