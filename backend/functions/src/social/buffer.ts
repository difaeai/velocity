/**
 * Buffer, as the free way onto X.
 * ----------------------------------------------------------------------------
 * The owner's rule (2026-12-13): a post on X must never carry a link, Vexa must
 * post it without anybody tapping anything, and we are not paying X per post.
 * X's own API charges $0.015 a post ($0.200 with a link), so all three cannot
 * be true through X's API.
 *
 * Buffer can be all three. Buffer is an authorised X partner: its free plan
 * includes X with automatic publishing, and its API is on the free plan too (5
 * keys, 1,000 requests a channel a month). The customer connects their X
 * account inside Buffer once and authorises Vexa once; after that the desk
 * posts every day through Buffer, free, and nobody touches a phone.
 *
 * What we deliberately do NOT do is drive x.com in a browser with somebody's
 * session. X's terms forbid it, a suspended account costs the customer their
 * audience, and it would mean holding their X password. A partner that already
 * pays X is the same outcome without any of that.
 *
 * The shapes here are Buffer's GraphQL API (api.buffer.com) and its tus upload
 * host (uploads.buffer.com), as documented at developers.buffer.com in
 * December 2026.
 */
import { logger } from 'firebase-functions';

import { PlatformError } from './types';
import type { MediaAsset, PlatformCredentials } from './types';

const GRAPHQL = 'https://api.buffer.com';
const UPLOADS = 'https://uploads.buffer.com';
export const BUFFER_AUTHORIZE = 'https://auth.buffer.com/auth';
export const BUFFER_TOKEN = 'https://auth.buffer.com/token';

/**
 * What Vexa asks Buffer for: write posts, upload the reel, read the account's
 * organisations and channels, and a refresh token so none of it needs the
 * customer again. `assets:read` is for polling an upload that is still being
 * processed.
 */
export const BUFFER_SCOPES = 'posts:write assets:write assets:read account:read offline_access';

/** How long to wait for Buffer to fetch a file from our bucket before polling instead. */
const FETCH_WAIT_S = 55;
const POLL_MS = 5000;
const POLL_DEADLINE_MS = 3 * 60 * 1000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Buffer's access token lasts about an hour, so what is stored is the refresh
 * token and the app that issued it.
 *
 * Buffer's refresh tokens are single-use: every refresh returns a new one and
 * kills the one just sent, and re-sending a dead one revokes the whole grant —
 * the customer would have to authorise again. So the replacement is written
 * before the call that needed it goes out, exactly as TikTok's is.
 */
export async function bufferAccessToken(c: PlatformCredentials): Promise<string> {
  if (!c.clientId) throw new PlatformError('x', 'This Buffer connection cannot be renewed. Connect Buffer again.');
  let res: Response;
  try {
    res = await fetch(BUFFER_TOKEN, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: c.accessToken,
        client_id: c.clientId,
        ...(c.clientSecret ? { client_secret: c.clientSecret } : {}),
      }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    throw new PlatformError('x', `Buffer could not be reached: ${(e as Error).message}`);
  }
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!body.access_token) {
    throw new PlatformError('x', `Buffer refused the stored token: ${body.error_description ?? body.error ?? `HTTP ${res.status}`}`);
  }
  if (body.refresh_token && body.refresh_token !== c.accessToken) {
    c.accessToken = body.refresh_token;
    await c.rotate?.(body.refresh_token);
  }
  return body.access_token;
}

/** One GraphQL call. Buffer answers a failed mutation with HTTP 200 and an error in the body, so both are read. */
async function gql<T>(token: string, query: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(GRAPHQL, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (e) {
    throw new PlatformError('x', `Buffer could not be reached: ${(e as Error).message}`);
  }
  const body = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message?: string }[] };
  if (!res.ok || body.errors?.length) {
    throw new PlatformError('x', body.errors?.[0]?.message ?? `Buffer answered HTTP ${res.status}`);
  }
  if (!body.data) throw new PlatformError('x', 'Buffer answered with no data.');
  return body.data;
}

/** The organisation every other call needs. A Buffer account normally has exactly one. */
export async function bufferOrganisation(token: string): Promise<string> {
  const data = await gql<{ account?: { organizations?: { id: string }[] } }>(
    token,
    '{ account { organizations { id } } }',
  );
  const id = data.account?.organizations?.[0]?.id;
  if (!id) throw new PlatformError('x', 'That Buffer account has no organisation.');
  return id;
}

export interface BufferChannel {
  id: string;
  name: string;
  avatarUrl: string | null;
}

/**
 * The X channels this Buffer account can post to.
 *
 * Buffer's own docs call the platform `twitter` in their examples but do not
 * publish the enum, so `x` is accepted as well rather than betting on one
 * spelling and showing the customer an empty list.
 */
export async function bufferXChannels(token: string, organisationId: string): Promise<BufferChannel[]> {
  const data = await gql<{ channels?: { id: string; name?: string; displayName?: string; service?: string; avatar?: string }[] }>(
    token,
    `{ channels(input: { organizationId: "${organisationId}" }) { id name displayName service avatar } }`,
  );
  return (data.channels ?? [])
    .filter((ch) => ch.service === 'twitter' || ch.service === 'x')
    .map((ch) => ({ id: ch.id, name: ch.displayName || ch.name || 'X', avatarUrl: ch.avatar ?? null }));
}

/** One channel by id, for naming the account on the card. */
export async function bufferChannel(token: string, organisationId: string, channelId: string): Promise<BufferChannel | null> {
  const all = await bufferXChannels(token, organisationId);
  return all.find((ch) => ch.id === channelId) ?? null;
}

/**
 * Hand Buffer the file by URL rather than streaming the bytes: our assets
 * already live behind a signed URL, and Buffer will fetch it itself. `Prefer:
 * wait` holds the request open while it does, so most uploads need no polling
 * at all.
 */
export async function bufferUpload(token: string, organisationId: string, asset: MediaAsset): Promise<string> {
  if (!asset.url) throw new PlatformError('x', 'That file has no URL for Buffer to fetch.');
  let res: Response;
  try {
    res = await fetch(`${UPLOADS}/uploads/url`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', prefer: `wait=${FETCH_WAIT_S}` },
      body: JSON.stringify({
        url: asset.url,
        metadata: { name: asset.kind === 'video' ? 'piece.mp4' : 'piece.png', organizationId: organisationId },
      }),
      signal: AbortSignal.timeout((FETCH_WAIT_S + 10) * 1000),
    });
  } catch (e) {
    throw new PlatformError('x', `Buffer could not take the file: ${(e as Error).message}`);
  }
  const body = (await res.json().catch(() => ({}))) as { id?: string; status?: string; message?: string };
  if (!res.ok || !body.id) {
    throw new PlatformError('x', `Buffer would not take the file: ${body.message ?? `HTTP ${res.status}`}`);
  }
  if (body.status !== 'ready') await bufferAwaitAsset(token, organisationId, body.id);
  return body.id;
}

/** A video Buffer is still processing cannot be attached; this waits it out. */
async function bufferAwaitAsset(token: string, organisationId: string, assetId: string): Promise<void> {
  const deadline = Date.now() + POLL_DEADLINE_MS;
  for (;;) {
    const data = await gql<{ assets?: { edges?: { node?: { status?: string } }[] } }>(
      token,
      `{ assets(input: { organizationId: "${organisationId}", ids: ["${assetId}"] }) { edges { node { id status } } } }`,
    );
    const status = data.assets?.edges?.[0]?.node?.status;
    if (status === 'ready') return;
    if (status === 'failed') throw new PlatformError('x', 'Buffer could not process that file.');
    if (Date.now() > deadline) throw new PlatformError('x', 'Buffer is still processing that file after three minutes.');
    await sleep(POLL_MS);
  }
}

/**
 * Put the post in Buffer's queue, timed for a minute from now.
 *
 * `customScheduled` rather than `addToQueue`: the queue goes out at whatever
 * posting times that Buffer account happens to have set, which is not a thing
 * Vexa should be guessing at. A minute is enough for Buffer to accept the time
 * as future and little enough that "post now" means now.
 */
export async function bufferCreatePost(
  token: string,
  args: { channelId: string; text: string; assetId?: string; kind?: 'video' | 'image' },
): Promise<string> {
  const assets =
    args.assetId && args.kind
      ? `, assets: [{ ${args.kind === 'video' ? 'video' : 'image'}: { id: ${JSON.stringify(args.assetId)} } }]`
      : '';
  const dueAt = new Date(Date.now() + 60_000).toISOString();
  const data = await gql<{ createPost?: { post?: { id?: string }; message?: string } }>(
    token,
    `mutation { createPost(input: {
      text: ${JSON.stringify(args.text)}
      channelId: ${JSON.stringify(args.channelId)}
      schedulingType: automatic
      mode: customScheduled
      dueAt: ${JSON.stringify(dueAt)}${assets}
    }) { ... on PostActionSuccess { post { id } } ... on MutationError { message } } }`,
  );
  const id = data.createPost?.post?.id;
  if (!id) throw new PlatformError('x', `Buffer would not take the post: ${data.createPost?.message ?? 'no reason given'}`);
  logger.info('social: posted to X through Buffer', { channelId: args.channelId, dueAt });
  return id;
}
