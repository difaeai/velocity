/**
 * Posting to X.
 *
 * Two things here would fail silently. X's user access token lasts two hours,
 * so what is stored is the refresh token and every post has to mint a fresh
 * access token first — and X rotates the refresh token on the way, so the new
 * one has to be kept or the next post is locked out. And a reel only goes up
 * through the chunked endpoints (initialize, append, finalize, then wait for
 * the transcode); the one-shot upload takes stills only, so a video sent that
 * way came out as a bare text post.
 *
 * And the money: X bills per post created, more than ten times as much when
 * the post carries a link, against our own credit. So the link always comes
 * out, and every post that is deliberately paid for goes on the meter at what
 * it cost. Nothing calls this on a schedule — see `postsOnItsOwn`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ADAPTERS, type PublishPayload } from '../platforms';
import type { MediaAsset, PlatformCredentials } from '../types';

/** The meter this path writes to, stubbed so what a post cost can be asserted. */
const metered: { usd: number; what?: string }[] = [];
vi.mock('../../ai/usage', () => ({ recordAi: async (e: { usd: number; what?: string }) => void metered.push(e) }));

const postToX = ADAPTERS.x.publish!;

const asset = (kind: 'video' | 'image'): MediaAsset => ({
  kind,
  provider: 'manual',
  model: null,
  jobId: null,
  storagePath: null,
  url: 'https://files.example/piece.mp4',
  urlExpiresAtMs: null,
  durationSec: kind === 'video' ? 20 : null,
  aspect: '9:16',
  slide: 1,
  alt: 'a Velocity driver at dawn',
});

const payload = (kind: 'video' | 'image'): PublishPayload =>
  ({ format: 'reel', media: [asset(kind)], caption: 'Pehli ride muft.', title: 'Velocity' }) as unknown as PublishPayload;

/** Every call the publish path makes, with what it sent. */
function stubX(options: { states?: string[]; refreshed?: string } = {}) {
  const calls: { url: string; body: unknown }[] = [];
  const queue = [...(options.states ?? [])];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const raw = init?.body;
    const body =
      typeof raw === 'string' ? (raw.startsWith('{') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw))) : raw;
    calls.push({ url, body });
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
    if (url.endsWith('/oauth2/token')) {
      return json({ access_token: 'fresh-access', refresh_token: options.refreshed ?? 'refresh-1' });
    }
    if (url === 'https://files.example/piece.mp4') return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    if (url.endsWith('/media/upload/initialize')) return json({ data: { id: '99' } });
    if (url.endsWith('/media/upload/99/append')) return new Response('', { status: 200 });
    if (url.endsWith('/media/upload/99/finalize')) return json({ data: { id: '99' } });
    if (url.includes('/media/upload?command=STATUS')) {
      return json({ data: { processing_info: { state: queue.shift() ?? 'succeeded' } } });
    }
    if (url.endsWith('/media/upload')) return json({ data: { id: '77' } });
    if (url.endsWith('/2/tweets')) return json({ data: { id: '1234567890' } });
    throw new Error(`unexpected call: ${url}`);
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  metered.length = 0;
});

describe('posting to X', () => {
  it('mints an access token from the refresh token, keeps the replacement, and sends the reel in chunks', async () => {
    const kept: string[] = [];
    const creds: PlatformCredentials = {
      accessToken: 'refresh-0',
      clientId: 'client-1',
      clientSecret: 'secret-1',
      rotate: async (t) => void kept.push(t),
    };
    const calls = stubX({ states: ['in_progress', 'succeeded'], refreshed: 'refresh-1' });

    const res = await postToX(creds, payload('video'));

    const refresh = calls.find((c) => c.url.endsWith('/oauth2/token'))!.body as Record<string, string>;
    expect(refresh.grant_type).toBe('refresh_token');
    expect(refresh.refresh_token).toBe('refresh-0');
    // The new refresh token is stored, or the next post would be locked out.
    expect(kept).toEqual(['refresh-1']);
    expect(creds.accessToken).toBe('refresh-1');

    expect(calls.some((c) => c.url.endsWith('/media/upload/initialize'))).toBe(true);
    expect(calls.some((c) => c.url.endsWith('/media/upload/99/append'))).toBe(true);
    expect(calls.some((c) => c.url.endsWith('/media/upload/99/finalize'))).toBe(true);
    // It waited for the transcode rather than posting the id straight away.
    expect(calls.filter((c) => c.url.includes('command=STATUS')).length).toBe(2);

    const post = calls.find((c) => c.url.endsWith('/2/tweets'))!.body as { text: string; media?: { media_ids: string[] } };
    expect(post.media?.media_ids).toEqual(['99']);
    expect(res).toEqual({ id: '1234567890', url: 'https://x.com/i/web/status/1234567890' });
  });

  it('sends a still through the one-shot upload, with no transcode wait', async () => {
    const calls = stubX();
    await postToX({ accessToken: 'refresh-0', clientId: 'c', clientSecret: 's' }, payload('image'));

    expect(calls.some((c) => c.url.endsWith('/media/upload/initialize'))).toBe(false);
    expect(calls.some((c) => c.url.includes('command=STATUS'))).toBe(false);
    const post = calls.find((c) => c.url.endsWith('/2/tweets'))!.body as { media?: { media_ids: string[] } };
    expect(post.media?.media_ids).toEqual(['77']);
  });

  it('keeps the post inside 280 characters and goes out as text when the upload is refused', async () => {
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/oauth2/token')) return new Response(JSON.stringify({ access_token: 'a' }), { status: 200 });
      if (url === 'https://files.example/piece.mp4') return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
      if (url.endsWith('/media/upload/initialize')) return new Response(JSON.stringify({ detail: 'no credit' }), { status: 403 });
      if (url.endsWith('/2/tweets')) {
        const body = JSON.parse(String(init?.body)) as { text: string; media?: unknown };
        expect(body.text.length).toBe(280);
        expect(body.media).toBeUndefined();
        return new Response(JSON.stringify({ data: { id: '42' } }), { status: 200 });
      }
      throw new Error(`unexpected call: ${url}`);
    });

    const long = { ...payload('video'), caption: 'ب'.repeat(400) } as PublishPayload;
    const res = await postToX({ accessToken: 'r', clientId: 'c', clientSecret: 's' }, long);
    expect(res.id).toBe('42');
  });

  it('uses a pasted token as it is, because there is no app to renew it with', async () => {
    const calls = stubX();
    await postToX({ accessToken: 'pasted-token' }, { ...payload('image'), media: [] } as PublishPayload);

    expect(calls.some((c) => c.url.endsWith('/oauth2/token'))).toBe(false);
    expect(calls.map((c) => c.url)).toEqual(['https://api.x.com/2/tweets']);
  });
});

describe('what a post on X costs', () => {
  const creds: PlatformCredentials = { accessToken: 'r', clientId: 'c', clientSecret: 's' };
  const withCaption = (caption: string) => ({ ...payload('image'), media: [], caption }) as PublishPayload;

  it('always takes the link out, and is charged the cheap rate', async () => {
    const calls = stubX();
    await postToX(creds, withCaption('Pehli ride muft. Book here: https://velocityrides.app/rides now'));

    const post = calls.find((c) => c.url.endsWith('/2/tweets'))!.body as { text: string };
    expect(post.text).not.toContain('https://');
    expect(post.text).toBe('Pehli ride muft. Book here: now');
    expect(metered).toEqual([{ model: 'x-api', usd: 0.015, what: 'A post on X' }]);
  });

  it('takes a bare www link out too', async () => {
    const calls = stubX();
    await postToX(creds, withCaption('Book at www.velocityrides.app today'));

    const post = calls.find((c) => c.url.endsWith('/2/tweets'))!.body as { text: string };
    expect(post.text).toBe('Book at today');
    expect(metered[0]!.usd).toBe(0.015);
  });
});

/**
 * Through Buffer instead: free, automatic, and the only road the console offers.
 *
 * Buffer is an authorised X partner whose free plan publishes to X on its own,
 * so a Buffer-routed account never touches X's paid endpoint — which is what
 * makes a daily post on X cost nothing and need nobody. Two things here would
 * fail silently: Buffer's refresh tokens are single-use, so the replacement has
 * to be kept or the whole grant dies; and a post whose file Buffer refuses must
 * still go out as text rather than vanish.
 */
function stubBuffer(options: { file?: 'ok' | 'refused'; refreshed?: string } = {}) {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const raw = init?.body;
    const body =
      typeof raw === 'string' ? (raw.startsWith('{') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw))) : raw;
    calls.push({ url, body });
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
    if (url === 'https://auth.buffer.com/token') {
      return json({ access_token: 'buffer-access', refresh_token: options.refreshed ?? 'buffer-refresh-1' });
    }
    if (url === 'https://uploads.buffer.com/uploads/url') {
      if (options.file === 'refused') return new Response(JSON.stringify({ message: 'too big' }), { status: 413 });
      return json({ id: 'asset-1', status: 'ready' });
    }
    if (url === 'https://api.buffer.com') {
      const query = String((body as { query?: string }).query ?? '');
      if (query.includes('organizations')) return json({ data: { account: { organizations: [{ id: 'org-1' }] } } });
      if (query.includes('createPost')) return json({ data: { createPost: { post: { id: 'post-9' } } } });
      throw new Error(`unexpected query: ${query}`);
    }
    throw new Error(`unexpected call: ${url}`);
  });
  return calls;
}

describe('posting to X through Buffer', () => {
  it('renews with the stored refresh token, keeps the single-use replacement, attaches the reel, and pays nothing', async () => {
    const kept: string[] = [];
    const creds: PlatformCredentials = {
      accessToken: 'buffer-refresh-0',
      clientId: 'buffer-client',
      clientSecret: 'buffer-secret',
      externalId: 'channel-1',
      viaBuffer: true,
      rotate: async (t) => void kept.push(t),
    };
    const calls = stubBuffer();

    const res = await postToX(creds, payload('video'));

    const token = calls.find((c) => c.url === 'https://auth.buffer.com/token')!.body as Record<string, string>;
    expect(token.grant_type).toBe('refresh_token');
    expect(token.refresh_token).toBe('buffer-refresh-0');
    // Re-sending a dead Buffer refresh token revokes the grant, so the new one is kept.
    expect(kept).toEqual(['buffer-refresh-1']);

    // Buffer fetches the file itself from the signed URL; we never stream bytes.
    const upload = calls.find((c) => c.url === 'https://uploads.buffer.com/uploads/url')!.body as { url: string };
    expect(upload.url).toBe('https://files.example/piece.mp4');

    const mutation = String((calls.find((c) => String((c.body as { query?: string }).query ?? '').includes('createPost'))!.body as { query: string }).query);
    expect(mutation).toContain('channelId: "channel-1"');
    expect(mutation).toContain('video: { id: "asset-1" }');
    expect(res).toEqual({ id: 'post-9', url: 'https://buffer.com/app/post/post-9' });

    // X's own API was never called, so there is nothing to meter.
    expect(calls.some((c) => c.url.includes('api.x.com'))).toBe(false);
    expect(metered).toEqual([]);
  });

  it('still posts the text when Buffer will not take the file, and never carries a link', async () => {
    const calls = stubBuffer({ file: 'refused' });
    await postToX(
      { accessToken: 'r', clientId: 'c', clientSecret: 's', externalId: 'channel-1', viaBuffer: true },
      { ...payload('image'), caption: 'Pehli ride muft. https://velocityrides.app/rides' } as PublishPayload,
    );

    const mutation = String((calls.find((c) => String((c.body as { query?: string }).query ?? '').includes('createPost'))!.body as { query: string }).query);
    expect(mutation).not.toContain('assets:');
    expect(mutation).not.toContain('https://velocityrides.app');
    expect(mutation).toContain('text: "Pehli ride muft."');
  });

  it('refuses a Buffer connection with no X channel rather than posting nowhere', async () => {
    stubBuffer();
    await expect(postToX({ accessToken: 'r', clientId: 'c', viaBuffer: true }, payload('image'))).rejects.toThrow(/channel/i);
  });
});

/**
 * And the desk does post to X by itself now — through Buffer, which is free.
 * `postsOnItsOwn` is what the schedule reads; TikTok is the one network still
 * out, because TikTok asks a person for their yes on every post.
 */
describe('who may post to X', () => {
  it('is the schedule, through Buffer', async () => {
    const { postsOnItsOwn } = await import('../types');
    expect(postsOnItsOwn('x')).toBe(true);
    expect(postsOnItsOwn('tiktok')).toBe(false);
    expect(postsOnItsOwn('instagram')).toBe(true);
    expect(postsOnItsOwn('linkedin')).toBe(true);
  });
});
