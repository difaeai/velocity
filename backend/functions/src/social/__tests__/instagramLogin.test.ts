/**
 * Connecting Instagram with no Facebook account: the three things that are not
 * obvious and would each fail silently.
 *
 * The host is the big one. Instagram has two APIs with two edges, and a token
 * from the Instagram-Login one is refused by graph.facebook.com with "Invalid
 * OAuth access token" — an error about the token, which is the one thing that
 * is not wrong. Nothing in a type or a test name would have caught it; what
 * catches it is reading the URL that went on the wire.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readTokenGrant, refreshDue } from '../instagramLogin';
import { sendDm } from '../platforms';

/** Every URL the code under test asked for, in order. */
let asked: string[] = [];

function stubFetch(answer: unknown = { message_id: 'mid.1' }) {
  asked = [];
  vi.stubGlobal('fetch', async (input: unknown) => {
    asked.push(String(input));
    const text = JSON.stringify(answer);
    return { ok: true, status: 200, statusText: 'OK', text: async () => text, json: async () => answer } as unknown as Response;
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('which edge an Instagram token is spent on', () => {
  it('sends a token from Instagram Login to graph.instagram.com', async () => {
    stubFetch();
    await sendDm('instagram', { accessToken: 'IGAAtoken', externalId: '17841400000000111', igLogin: true }, 'them', 'hi');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('https://graph.instagram.com/');
    expect(asked[0]).toContain('/17841400000000111/messages');
    // The other host would answer, which is why this is asserted and not implied.
    expect(asked[0]).not.toContain('graph.facebook.com');
  });

  it('leaves a Page token from Facebook Login on graph.facebook.com', async () => {
    stubFetch();
    await sendDm('instagram', { accessToken: 'EAAtoken', externalId: '17841400000000111' }, 'them', 'hi');
    expect(asked[0]).toContain('https://graph.facebook.com/');
    expect(asked[0]).not.toContain('graph.instagram.com');
  });

  it('asks the Facebook edge which inbox it means, and the Instagram edge nothing', async () => {
    // `platform=instagram` separates a Page's two inboxes. The Instagram edge
    // has one inbox and rejects parameters it does not know, so sending it
    // there would lose the whole conversation list rather than one field.
    stubFetch({ data: [] });
    const { listThreads } = await import('../platforms');
    await listThreads('instagram', { accessToken: 'EAA', externalId: '178414' }, 5);
    expect(asked[0]).toContain('conversations?platform=instagram&fields=');

    stubFetch({ data: [] });
    await listThreads('instagram', { accessToken: 'IGAA', externalId: '178414', igLogin: true }, 5);
    expect(asked[0]).toContain('conversations?fields=');
    expect(asked[0]).not.toContain('platform=instagram');
  });
});

describe('reading the sign-in Instagram hands back', () => {
  it('takes the token out of the one-item data array the docs show', () => {
    expect(
      readTokenGrant({ data: [{ access_token: 'IGAAshort', user_id: '17841400000000111', permissions: 'a,b' }] }),
    ).toEqual({ token: 'IGAAshort', igId: '17841400000000111' });
  });

  it('also reads the flat shape every neighbouring Meta endpoint uses', () => {
    expect(readTokenGrant({ access_token: 'IGAAshort', user_id: '17841400000000111' })).toEqual({
      token: 'IGAAshort',
      igId: '17841400000000111',
    });
  });

  it('stringifies a numeric id, which is what the webhook will be compared against', () => {
    // A number here and a string on the event means `vexaPages/<id>` misses and
    // the DM reaches no workspace — connected, and silent.
    expect(readTokenGrant({ data: [{ access_token: 't', user_id: 178414 }] })?.igId).toBe('178414');
  });

  it('cannot save an id Instagram sent as a 17-digit number, and does not pretend to', () => {
    // Writing this test is how the ceiling was found. A real Instagram id is
    // about 1.8e16 and JavaScript's integers stop being exact at 9.0e15, so by
    // the time JSON.parse has run, a numeric id is already a different number —
    // no conversion here can undo that. Meta's docs send it as a string, which
    // is the only reason this path is safe; the assertion is here so that
    // somebody who sees a wrong id in the logs finds the reason in one search
    // rather than disbelieving their own eyes.
    // Built from the string rather than written as a literal: a literal that
    // loses precision is the very thing lint stops you writing by hand, and
    // this is how one would actually arrive — out of a JSON number.
    const asNumber = Number('17841400000000111');
    expect(Number.isSafeInteger(asNumber)).toBe(false);
    expect(readTokenGrant({ data: [{ access_token: 't', user_id: asNumber }] })?.igId).not.toBe(
      '17841400000000111',
    );
  });

  it('refuses a sign-in with no account on it rather than connecting nothing', () => {
    expect(readTokenGrant({ data: [{ access_token: 'IGAAshort' }] })).toBeNull();
    expect(readTokenGrant({ data: [{ user_id: '178414' }] })).toBeNull();
    expect(readTokenGrant({ data: [] })).toBeNull();
    expect(readTokenGrant({})).toBeNull();
    expect(readTokenGrant(null)).toBeNull();
  });
});

describe('when a sixty-day sign-in is replaced', () => {
  const now = Date.parse('2026-12-12T00:00:00Z');
  const inDays = (n: number) => now + n * 86_400_000;

  it('leaves a fresh one alone', () => {
    expect(refreshDue(inDays(60), now)).toBe(false);
    expect(refreshDue(inDays(11), now)).toBe(false);
  });

  it('replaces one with ten days left, so a few failed nights still beat the deadline', () => {
    expect(refreshDue(inDays(9), now)).toBe(true);
    expect(refreshDue(inDays(1), now)).toBe(true);
  });

  it('treats an unknown expiry as due, because this token is never permanent', () => {
    expect(refreshDue(null, now)).toBe(true);
  });

  it('still tries one that has already lapsed', () => {
    // Meta refuses to refresh a token more than 60 days stale and there is no
    // way back but reconnecting. Trying costs one call and logs the real
    // reason; not trying logs nothing at all.
    expect(refreshDue(inDays(-1), now)).toBe(true);
  });
});
