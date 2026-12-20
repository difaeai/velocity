/**
 * Connecting Threads: the parts that fail silently or cost a connection.
 *
 * Three things here have no loud failure mode:
 *
 * - **The sign-in URL.** A wrong one still shows a Threads sign-in and still
 *   comes back with a code; the token it buys simply reaches nothing. So it is
 *   pinned parameter for parameter against Meta's documented example.
 * - **The hosts.** Threads is its own API: `threads.com` for the dialog and
 *   `graph.threads.com` for the exchange. Sending any of it to Facebook's
 *   Graph answers with a perfectly ordinary error about an invalid app id, and
 *   the Threads app id *is* valid — just not there.
 * - **Which platforms survive a placement cut.** `withoutPlatform` falls back
 *   to a hard-coded list for an ad set that never named its platforms, which is
 *   every ad set this desk makes. Threads missing from that list meant the
 *   first cut deleted Threads for good, with a green deploy and no error.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { authorizeUrl, threadsRedirectUri } from '../threadsLogin';
import { withoutPlatform } from '../adsCost';

/** Every URL the code under test asked for, in order. */
let asked: string[] = [];

function stubFetch(answer: unknown) {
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

describe('the Threads sign-in URL', () => {
  const url = authorizeUrl('9876543210', 'st4te');

  it('is the URL Meta documents, parameter for parameter', () => {
    expect(url).toBe(
      'https://threads.com/oauth/authorize?client_id=9876543210' +
        '&redirect_uri=https%3A%2F%2Fvelocityrides.app%2Fconnect%2Fthreads' +
        '&scope=threads_basic%2Cthreads_content_publish%2Cthreads_read_replies%2Cthreads_manage_replies' +
        '&response_type=code' +
        '&state=st4te',
    );
  });

  it('signs in on threads.com, never on facebook.com', () => {
    // The Instagram-only flow next door uses facebook.com, and the Threads app
    // id is not an app id there.
    expect(url.startsWith('https://threads.com/oauth/authorize?')).toBe(true);
    expect(url).not.toContain('facebook.com');
  });

  it('asks for threads_basic, which Meta requires and will not let us drop', () => {
    expect(url).toContain('threads_basic');
  });

  it('asks for nothing the adapter cannot use', () => {
    // Every extra permission is another thing app review can reject, and the
    // adapter has no insights call.
    expect(url).not.toContain('threads_manage_insights');
    expect(url).not.toContain('threads_delete');
    expect(url).not.toContain('threads_keyword_search');
  });

  it('comes back to its own callback path, not Instagram’s', () => {
    expect(threadsRedirectUri()).toMatch(/\/connect\/threads$/);
  });

  it('carries a state, because the backend matches it on the way back', () => {
    expect(authorizeUrl('1', 'abc')).toContain('&state=abc');
  });
});

describe('where Threads calls go', () => {
  it('reads the profile on graph.threads.com', async () => {
    stubFetch({ id: '17841400000000111', username: 'velocity' });
    const { ADAPTERS } = await import('../platforms');
    await ADAPTERS.threads.verify({ accessToken: 'tok', externalId: '' });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('/me?fields=id,username');
    expect(asked[0]).not.toContain('graph.facebook.com');
  });
});

describe('a placement cut never silently loses Threads', () => {
  // An ad set this desk created: automatic placements, so no publisher_platforms
  // at all. The cut has to write the full list back, Threads included.
  const automatic = { age_min: 18 };

  it('keeps Threads when another platform is stopped', () => {
    const next = withoutPlatform(automatic, 'audience_network');
    expect(next?.publisher_platforms).toContain('threads');
  });

  it('drops Threads with Instagram, because Meta rejects a Threads-only ad set', () => {
    // "To deliver ads to Threads, include both `instagram` and `threads` under
    // `publisher_platforms`" — so Threads cannot outlive Instagram.
    const next = withoutPlatform(automatic, 'instagram');
    expect(next?.publisher_platforms).not.toContain('threads');
    expect(next?.publisher_platforms).not.toContain('instagram');
    expect(next?.publisher_platforms).toContain('facebook');
  });

  it('still drops Messenger with Facebook, the rule this one was modelled on', () => {
    const next = withoutPlatform(automatic, 'facebook');
    expect(next?.publisher_platforms).not.toContain('messenger');
    expect(next?.publisher_platforms).toContain('instagram');
    expect(next?.publisher_platforms).toContain('threads');
  });

  it('refuses a cut that would leave neither Facebook nor Instagram', () => {
    expect(withoutPlatform({ publisher_platforms: ['instagram', 'threads'] }, 'instagram')).toBeNull();
  });

  it('changes nothing when the platform was not there to begin with', () => {
    expect(withoutPlatform({ publisher_platforms: ['facebook'] }, 'threads')).toBeNull();
  });
});
