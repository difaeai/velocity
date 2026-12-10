/**
 * Handing a browser sign-in to the Vexa app, against the emulator.
 *
 * The whole security argument is that the id travels through the browser and
 * the `vexa://` link, while the claimKey does not — so these tests are about
 * the key: that the id alone buys nothing, that a wrong key buys nothing, and
 * that a right one buys exactly one session.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

import { clearFirestore, db, makeReq } from '../../travelMate/__tests__/helpers';
import { auth } from '../../lib/firebase';
import { vexaAppSigninAttach, vexaAppSigninClaim, vexaAppSigninStart } from '../appSignin';

const OWNER = 'vexa-owner';
const OTHER = 'somebody-else';

/** Signing a custom token wants real credentials, which the emulator has not. */
vi.spyOn(auth, 'createCustomToken').mockImplementation(async (uid: string) => `token-for-${uid}`);

const anon = <T>(data: T) => ({ data, rawRequest: {} } as unknown as CallableRequest<T>);
const start = () => vexaAppSigninStart.run(anon({})) as Promise<{ id: string; claimKey: string }>;
const claim = (id: string, claimKey: string) =>
  vexaAppSigninClaim.run(anon({ id, claimKey })) as Promise<{ token: string }>;
const row = (id: string) => db().doc(`vexaAppSignins/${id}`).get();

describe('handing a web sign-in to the app', () => {
  beforeEach(clearFirestore);

  it('gives the app an id and a key, and nobody is signed in yet', async () => {
    const { id, claimKey } = await start();

    expect(id).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(claimKey).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(id).not.toBe(claimKey);
    expect((await row(id)).get('uid')).toBeNull();
  });

  it('refuses to hand over a session before anyone has signed in', async () => {
    const { id, claimKey } = await start();

    // The browser has not been yet: there is nobody to be signed in as.
    await expect(claim(id, claimKey)).rejects.toMatchObject({ code: 'not-found' });
  });

  it('carries the person who signed in the browser, once', async () => {
    const { id, claimKey } = await start();

    await vexaAppSigninAttach.run(makeReq({ id }, OWNER));
    expect((await row(id)).get('uid')).toBe(OWNER);

    // A second browser cannot overwrite whose sign-in it was.
    await expect(vexaAppSigninAttach.run(makeReq({ id }, OTHER))).rejects.toMatchObject({ code: 'not-found' });

    const { token } = await claim(id, claimKey);
    expect(token).toBe(`token-for-${OWNER}`);
  });

  it('is worth nothing to whoever only saw the link', async () => {
    const { id } = await start();
    await vexaAppSigninAttach.run(makeReq({ id }, OWNER));

    // The id is all that travelled through the browser and the deep link.
    await expect(claim(id, 'A'.repeat(32))).rejects.toMatchObject({ code: 'not-found' });
    // And the real app can still finish afterwards: a wrong guess spends nothing.
    expect((await row(id)).exists).toBe(true);
  });

  it('works once, so a copied link cannot be replayed', async () => {
    const { id, claimKey } = await start();
    await vexaAppSigninAttach.run(makeReq({ id }, OWNER));

    await claim(id, claimKey);
    expect((await row(id)).exists).toBe(false);
    await expect(claim(id, claimKey)).rejects.toMatchObject({ code: 'not-found' });
  });

  it('forgets a sign-in nobody finished', async () => {
    const { id, claimKey } = await start();
    await vexaAppSigninAttach.run(makeReq({ id }, OWNER));
    // Eleven minutes later: past the ten the row is good for.
    await db().doc(`vexaAppSignins/${id}`).set({ createdAtMs: Date.now() - 11 * 60_000 }, { merge: true });

    await expect(claim(id, claimKey)).rejects.toMatchObject({ code: 'not-found' });
  });

  it('refuses an id that was never handed out', async () => {
    await expect(claim('Z'.repeat(32), 'Y'.repeat(32))).rejects.toMatchObject({ code: 'not-found' });
  });
});
