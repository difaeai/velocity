/**
 * Connecting Instagram with no Facebook Page: the parts that fail silently.
 *
 * A wrong dialog URL does not error. Meta shows a sign-in, the customer allows
 * it, a code comes back and is exchanged — and the token reaches nothing,
 * because `scope` without `config_id` asks for permissions this configuration
 * does not carry and no Instagram asset at all. So the URL is pinned to the one
 * the app dashboard generates, parameter for parameter.
 *
 * The host is the other one. "Instagram API with Instagram Login" lives on
 * graph.instagram.com and this app cannot use it — the dashboard says "not
 * available for newer apps" — so every Instagram call has to stay on
 * graph.facebook.com. That was briefly not true, hence the assertion.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { instagramRedirectUri, loginDialogUrl } from '../instagramLogin';
import { listThreads, sendDm } from '../platforms';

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

describe('the login dialog', () => {
  const url = loginDialogUrl('4719371214988288', 'st4te', '1194929573059392');

  it('is the URL the app dashboard generates for this configuration', () => {
    // Copied from the dashboard's own "Login URL" field, with <STATE> filled in.
    expect(url).toBe(
      'https://www.facebook.com/v21.0/dialog/oauth?client_id=4719371214988288' +
        '&config_id=1194929573059392' +
        '&redirect_uri=https%3A%2F%2Fvelocityrides.app%2Fconnect%2Finstagram-login' +
        '&state=st4te' +
        '&response_type=code' +
        '&override_default_response_type=true' +
        '&display=popup' +
        '&prompt=login',
    );
  });

  it('carries a configuration and never a scope list', () => {
    // The two are alternatives. Scopes here would ask for permissions the
    // configuration does not hold and reach no Instagram account, while still
    // showing the customer a sign-in that looks like it worked.
    expect(url).toContain('config_id=1194929573059392');
    expect(url).not.toContain('scope=');
  });

  it('asks a system-user configuration for a code', () => {
    // Without this a system-user configuration hands back a user token and the
    // exchange below has nothing to spend.
    expect(url).toContain('override_default_response_type=true');
  });

  it('lands on its own callback path, not the Facebook flow’s', () => {
    // They spend their codes at different callables, and a blocked popup leaves
    // the landing path as the only thing that says which flow it was.
    expect(instagramRedirectUri()).toBe('https://velocityrides.app/connect/instagram-login');
    expect(url).toContain(encodeURIComponent('/connect/instagram-login'));
  });
});

describe('where Instagram calls go', () => {
  it('sends a DM on graph.facebook.com, the only host this app can use', async () => {
    stubFetch({ message_id: 'mid.1' });
    await sendDm('instagram', { accessToken: 'EAAtoken', externalId: '17841400000000111', noPage: true }, 'them', 'hi');
    expect(asked[0]).toContain('https://graph.facebook.com/');
    expect(asked[0]).toContain('/17841400000000111/messages');
    // graph.instagram.com belongs to Instagram Login, which this app is refused.
    expect(asked[0]).not.toContain('graph.instagram.com');
  });

  it('still tells the two inboxes apart, however the account was connected', async () => {
    // `platform=instagram` is not decoration: without it the edge answers with
    // Messenger threads, whose ids reach nobody on Instagram.
    stubFetch({ data: [] });
    await listThreads('instagram', { accessToken: 'EAA', externalId: '178414', noPage: true }, 5);
    expect(asked[0]).toContain('conversations?platform=instagram');
  });
});
