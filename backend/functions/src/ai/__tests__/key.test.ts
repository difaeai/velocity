/**
 * Putting a Gemini key in on the console, against the emulator.
 *
 * Google has handed out keys of a new shape (`AQ.…`, with a dot) since 28 May
 * 2026, and new projects have no 2.5 model. The console took neither: a paid
 * key for the customers could not be saved at all.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { clearFirestore, makeAdminReq } from '../../travelMate/__tests__/helpers';
import { adminAiSetKey } from '../admin';
import { geminiKey, resetAiCache } from '../config';

const saved = process.env.SOCIAL_TOKEN_KEY;
const KEY = `AQ.Ab8RN6${'x_-Y'.repeat(11)}`;
/** Only Google is played; the emulator is asked for real. */
const google = (status: number, message = '') => {
  const real = globalThis.fetch;
  const asked = vi.fn(async (url: string | URL | Request, init?: RequestInit) =>
    String(url).includes('generativelanguage') ? new Response(JSON.stringify(status === 200 ? { status: 'completed', steps: [] } : { error: { message } }), { status }) : real(url, init));
  vi.stubGlobal('fetch', asked);
  return asked;
};
const save = (key: string) => adminAiSetKey.run(makeAdminReq({ slot: 'customers', key }));

beforeEach(async () => {
  await clearFirestore();
  resetAiCache();
  process.env.SOCIAL_TOKEN_KEY = Buffer.alloc(32, 7).toString('base64');
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetAiCache();
  if (saved === undefined) delete process.env.SOCIAL_TOKEN_KEY;
  else process.env.SOCIAL_TOKEN_KEY = saved;
});

it('takes the new kind of key, proved on a model that new projects have', async () => {
  const asked = google(200);
  await expect(save(KEY)).resolves.toEqual({ ok: true, last4: KEY.slice(-4) });
  expect(geminiKey('customers')).toBe(KEY);
  expect(JSON.parse(String(asked.mock.calls[0][1]?.body)).model).not.toMatch(/2\.5/);
});

it('keeps no key that Google refuses, and says that a fresh one needs a minute', async () => {
  google(401, 'API key not valid.');
  await expect(save(KEY)).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/API key not valid.*after about a minute/) });
  expect(geminiKey('customers')).not.toBe(KEY);
  await expect(save('not a key at all, but words')).rejects.toMatchObject({ code: 'invalid-argument' });
});
