/**
 * The header on the token exchange.
 *
 * Node's fetch labels a URLSearchParams body
 * "application/x-www-form-urlencoded;charset=UTF-8", and TikTok answers that
 * with "The request parameters are malformed" — the identical body with the
 * plain type is read fine. Proved against TikTok on 21 Nov 2026 with a real
 * authorization code: plain type returned a token, the charset one did not.
 * No TikTok account could ever be connected until this was fixed, so the
 * header is worth a test of its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pinterestBoards } from '../platforms';
import { consentUrl, exchange, linkedinPages, pkce, providerOf } from '../videoConnect';
import { createHash } from 'node:crypto';

const saved = process.env.SOCIAL_TOKEN_KEY;

/** Every request the code under test made. */
let sent: { url: string; headers: Record<string, string>; body: string }[] = [];

beforeEach(() => {
  sent = [];
  process.env.SOCIAL_TOKEN_KEY = Buffer.alloc(32, 9).toString('base64');
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init?.headers ?? {}).entries());
    sent.push({ url: String(input), headers, body: String(init?.body ?? '') });
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => '{}',
      json: async () => ({}),
    } as unknown as Response;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  process.env.SOCIAL_TOKEN_KEY = saved;
});

describe('the token exchange', () => {
  it('names the form type without a charset, which is the only way TikTok reads it', async () => {
    // Whatever the connect then makes of the answer, the request is what matters.
    await exchange('https://open.tiktokapis.com/v2/oauth/token/', {
      grant_type: 'authorization_code',
      code: 'a-code*with!the-characters-TikTok-sends',
      client_key: 'k',
      client_secret: 's',
      redirect_uri: 'https://velocityrides.app/connect/video',
    }).catch(() => undefined);

    expect(sent).toHaveLength(1);
    expect(sent[0].headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(sent[0].headers['content-type']).not.toMatch(/charset/i);
    // And the code goes out intact, * and ! included.
    expect(decodeURIComponent(sent[0].body)).toContain('a-code*with!the-characters-TikTok-sends');
  });
});

/**
 * LinkedIn joined this machine rather than getting one of its own, so the two
 * things that would break silently are the scope string and the state's mark:
 * a missing `w_member_social` connects an account that cannot post, and a mark
 * that collides routes somebody else's sign-in into the LinkedIn card.
 */
describe('the LinkedIn sign-in', () => {
  const url = consentUrl('linkedin', 'client-123', 'li.abc', 'https://velocityrides.app/connect/video');

  it('asks one app for the person and the company Page together', () => {
    const q = new URL(url).searchParams;
    expect(new URL(url).origin + new URL(url).pathname).toBe('https://www.linkedin.com/oauth/v2/authorization');
    // Read-write admin, never the read-only r_organization_admin: LinkedIn
    // issues only the former and refuses the whole sign-in for a scope name it
    // never granted. No ads scopes until an admin says the app holds them.
    expect(q.get('scope')).toBe('openid profile w_member_social rw_organization_admin w_organization_social');
    expect(q.get('response_type')).toBe('code');
    expect(q.get('client_id')).toBe('client-123');
    expect(q.get('redirect_uri')).toBe('https://velocityrides.app/connect/video');
    expect(q.get('state')).toBe('li.abc');
  });

  it('adds the ads scopes once the app is marked as approved for them', () => {
    const q = new URL(
      consentUrl('linkedin', 'client-123', 'li.abc', 'https://velocityrides.app/connect/video', undefined, true),
    ).searchParams;
    expect(q.get('scope')).toBe(
      'openid profile w_member_social rw_organization_admin w_organization_social r_ads rw_ads r_ads_reporting',
    );
  });

  it('owns its own mark on the shared return page', () => {
    expect(providerOf('li.abc')).toBe('linkedin');
    expect(providerOf('yt.abc')).toBe('youtube');
    expect(providerOf('tt.abc')).toBe('tiktok');
    expect(providerOf('ta.abc')).toBe('tiktok-ads');
  });
});

/**
 * Whose name the work goes out under. The owner's rule (2026-12-13): the
 * company Page, never somebody's personal profile by accident — so an empty
 * list has to come back as an empty list, because that is what makes the card
 * ask the question instead of connecting the person.
 */
describe('the LinkedIn Pages a member administers', () => {
  const answer = (body: unknown, ok = true, status = 200) =>
    vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
      sent.push({ url: String(input), headers: Object.fromEntries(new Headers(init?.headers ?? {}).entries()), body: '' });
      return { ok, status, json: async () => body } as unknown as Response;
    });

  it('reads the Pages out of the projection, as organization URNs', async () => {
    answer({
      elements: [
        { organization: 'urn:li:organization:100766654', 'organization~': { id: 100766654, localizedName: 'Velocity Rides' } },
        { 'organization~': { id: 50680787, localizedName: 'Velocity Rides PK' } },
        { 'organization~': {} },
      ],
    });

    const pages = await linkedinPages('token');

    expect(pages).toEqual([
      { id: 'urn:li:organization:100766654', name: 'Velocity Rides' },
      { id: 'urn:li:organization:50680787', name: 'Velocity Rides PK' },
    ]);
    expect(sent[0].url).toContain('q=roleAssignee');
    expect(sent[0].url).toContain('role=ADMINISTRATOR');
    expect(sent[0].headers['x-restli-protocol-version']).toBe('2.0.0');
  });

  it('returns nothing, rather than failing the connect, when LinkedIn refuses', async () => {
    answer({ message: 'Not enough permissions' }, false, 403);
    await expect(linkedinPages('token')).resolves.toEqual([]);
  });
});

/**
 * X's sign-in. Two things here are not optional: `offline.access`, without
 * which X issues no refresh token and the connection is dead two hours later,
 * and the PKCE challenge, without which the authorize call is refused.
 */
describe('the X sign-in', () => {
  const proof = pkce();
  const url = consentUrl('x', 'client-x', 'xx.abc', 'https://velocityrides.app/connect/video', proof.challenge);

  it('asks for posting, media and a refresh token, and carries the PKCE challenge', () => {
    const q = new URL(url).searchParams;
    expect(new URL(url).origin + new URL(url).pathname).toBe('https://x.com/i/oauth2/authorize');
    expect(q.get('scope')).toBe('tweet.read tweet.write users.read media offline.access');
    expect(q.get('scope')).toContain('offline.access');
    expect(q.get('code_challenge')).toBe(proof.challenge);
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('redirect_uri')).toBe('https://velocityrides.app/connect/video');
    expect(q.get('state')).toBe('xx.abc');
  });

  it('connects an ads-only customer without requesting paid social profile access', () => {
    const ads = new URL(consentUrl('x', 'app', 'xa.state', 'https://example.com/connect/video', 'challenge', true, true));
    expect(ads.searchParams.get('scope')).toBe('ads.read ads.write offline.access');
    expect(providerOf('xa.state')).toBe('x');
  });

  it('asks for the ads scopes only once X has approved the app for them', () => {
    // X refuses a sign-in that asks for a scope the app does not hold, so an
    // unapproved app must not ask — it would take the working connect down.
    expect(new URL(url).searchParams.get('scope')).not.toContain('ads.read');
    const approved = consentUrl('x', 'client-x', 'xx.abc', 'https://velocityrides.app/connect/video', proof.challenge, true);
    expect(new URL(approved).searchParams.get('scope')).toBe(
      'tweet.read tweet.write users.read media offline.access ads.read ads.write',
    );
  });

  it('hashes the verifier it keeps, and owns its own mark', () => {
    expect(proof.challenge).toBe(createHash('sha256').update(proof.verifier).digest('base64url'));
    expect(proof.verifier.length).toBeGreaterThanOrEqual(43);
    expect(proof.verifier).not.toBe(proof.challenge);
    expect(providerOf('xx.abc')).toBe('x');
    expect(providerOf('li.abc')).toBe('linkedin');
  });
});

/**
 * Pinterest's sign-in. The scope list is the thing Pinterest reviews for
 * Standard access, so it is pinned here: a scope asked for but never used
 * holds the review up, and a missing one makes the connect fail at a
 * different step each time.
 */
describe('the Pinterest sign-in', () => {
  it('asks for the boards and the right to pin, and nothing else', () => {
    const url = new URL(consentUrl('pinterest', 'app-1661317', 'pn.abc', 'https://velocityrides.app/connect/video'));

    expect(url.origin + url.pathname).toBe('https://www.pinterest.com/oauth/');
    expect(url.searchParams.get('client_id')).toBe('app-1661317');
    expect(url.searchParams.get('redirect_uri')).toBe('https://velocityrides.app/connect/video');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe('boards:read,boards:write,pins:read,pins:write,user_accounts:read');
    expect(providerOf('pn.abc')).toBe('pinterest');
  });

  it('lists the boards a token reaches, and skips anything with no id', async () => {
    vi.stubGlobal('fetch', async (input: unknown) => {
      sent.push({ url: String(input), headers: {}, body: '' });
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({ items: [{ id: '8825', name: 'Velocity Rides' }, { id: '8826' }, { name: 'no id' }] }),
      } as unknown as Response;
    });

    await expect(pinterestBoards('token')).resolves.toEqual([
      { id: '8825', name: 'Velocity Rides' },
      { id: '8826', name: '8826' },
    ]);
    expect(sent[0].url).toContain('/v5/boards');
  });
});
