/**
 * LinkedIn takes a reel, not just a still.
 *
 * The upload is the same two-step dance as an image — registerUpload, then PUT
 * the bytes — but with the video recipe, and a video is not postable until
 * LinkedIn has finished transcoding it: post the URN too early and the share
 * goes up empty. So the asset is polled, and the share declares VIDEO.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ADAPTERS, type PublishPayload } from '../platforms';
import type { MediaAsset, PlatformCredentials } from '../types';

/** The adapter under test; `publish` is optional on the type, not on LinkedIn. */
const postToLinkedIn = ADAPTERS.linkedin.publish!;

const CREDS: PlatformCredentials = { accessToken: 'li-token-123456', externalId: 'abc123' };
const URN = 'urn:li:digitalmediaAsset:C5522AQ';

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

/** Every LinkedIn call the publish path makes, in order, with the bodies it sent. */
function stubLinkedIn(statuses: string[]) {
  const calls: { url: string; body: unknown }[] = [];
  const queue = [...statuses];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ url, body });
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
    if (url.includes('action=registerUpload')) {
      return json({ value: { asset: URN, uploadMechanism: { 'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest': { uploadUrl: 'https://upload.example/put' } } } });
    }
    if (url === 'https://files.example/piece.mp4') return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    if (url === 'https://upload.example/put') return new Response('', { status: 201 });
    if (url.includes('/v2/assets/')) return json({ recipes: [{ status: queue.shift() ?? 'AVAILABLE' }] });
    if (url.includes('/ugcPosts')) return json({ id: 'urn:li:share:7000' });
    throw new Error(`unexpected call: ${url}`);
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('posting to LinkedIn', () => {
  it('uploads a video with the video recipe, waits for it, and shares it as VIDEO', async () => {
    const calls = stubLinkedIn(['AVAILABLE']);
    const res = await postToLinkedIn(CREDS, payload('video'));

    const register = calls.find((c) => c.url.includes('registerUpload'))!.body as { registerUploadRequest: { recipes: string[] } };
    expect(register.registerUploadRequest.recipes).toEqual(['urn:li:digitalmediaRecipe:feedshare-video']);
    expect(calls.some((c) => c.url === `https://api.linkedin.com/v2/assets/C5522AQ`)).toBe(true);

    const share = calls.find((c) => c.url.includes('ugcPosts'))!.body as Record<string, any>;
    const content = share.specificContent['com.linkedin.ugc.ShareContent'];
    expect(content.shareMediaCategory).toBe('VIDEO');
    expect(content.media[0].media).toBe(URN);
    expect(res).toEqual({ id: 'urn:li:share:7000', url: 'https://www.linkedin.com/feed/update/urn:li:share:7000' });
  });

  it('still posts a still as IMAGE, and does not poll for it', async () => {
    const calls = stubLinkedIn([]);
    await postToLinkedIn(CREDS, payload('image'));

    const register = calls.find((c) => c.url.includes('registerUpload'))!.body as { registerUploadRequest: { recipes: string[] } };
    expect(register.registerUploadRequest.recipes).toEqual(['urn:li:digitalmediaRecipe:feedshare-image']);
    expect(calls.some((c) => c.url.includes('/v2/assets/C5522AQ'))).toBe(false);
    const share = calls.find((c) => c.url.includes('ugcPosts'))!.body as Record<string, any>;
    expect(share.specificContent['com.linkedin.ugc.ShareContent'].shareMediaCategory).toBe('IMAGE');
  });

  it('falls back to text when LinkedIn refuses a picture, and fails when it refuses a reel', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push(url);
      if (url.includes('action=registerUpload')) return new Response(JSON.stringify({ message: 'no' }), { status: 403 });
      if (url.includes('/ugcPosts')) {
        const body = JSON.parse(String(init?.body));
        expect(body.specificContent['com.linkedin.ugc.ShareContent'].shareMediaCategory).toBe('NONE');
        return new Response(JSON.stringify({ id: 'urn:li:share:7001' }), { status: 200 });
      }
      throw new Error(`unexpected call: ${url}`);
    });
    const res = await postToLinkedIn(CREDS, payload('image'));
    expect(res.id).toBe('urn:li:share:7001');

    // A reel is its video: the words alone must not go out marked as posted.
    calls.length = 0;
    await expect(postToLinkedIn(CREDS, payload('video'))).rejects.toThrow();
    expect(calls.some((url) => url.includes('/ugcPosts'))).toBe(false);
  });
});
