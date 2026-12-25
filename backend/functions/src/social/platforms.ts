/**
 * The network adapters: prove a credential, post in whatever format the crew
 * made, and read the comments that come back.
 *
 * Each adapter does up to four things — `verify` turns a pasted token into a
 * profile (which is how the console can say "connected as @velocity.rides_,
 * 158k followers" rather than "saved"), `publish` puts one finished piece up,
 * `listComments` reads what people said under it, and `reply` answers them.
 * Anything a network cannot do is absent rather than faked; `PLATFORM_FORMATS`
 * in types.ts is the matrix the pipeline trusts, and the console greys out the
 * rest.
 *
 * ⚠️ These were written from each platform's public API documentation. Meta,
 * TikTok, X, LinkedIn and YouTube all gate publishing behind app review and
 * scopes that only exist on an approved app, so the first successful post from
 * a *new* app is the real test — verify each adapter against your app's own
 * docs before turning the crew loose. Every call fails loudly with the
 * network's own error text, which is what you will need when one of them does
 * not match.
 *
 * Most networks pull media from a URL rather than accepting an upload from us,
 * which is why everything the crew makes lands in Cloud Storage behind a signed
 * URL first (see assets.ts). YouTube, X and LinkedIn are the exceptions: they
 * want the bytes, so the file is streamed back through the backend.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { logger } from 'firebase-functions';

import { recordAi } from '../ai/usage';
import { downloadAsset, postFolder, storeFile } from './assets';
import type {
  ContentFormat,
  MediaAsset,
  Platform,
  PlatformCredentials,
  PlatformProfile,
} from './types';

const GRAPH = 'https://graph.facebook.com/v21.0';
// Both hosts are live: Meta's overview says "The Threads API can be accessed
// by either graph.threads.com or graph.threads.net". Its examples all use
// .com now, so this looks stale and is not — leave it.
const THREADS = 'https://graph.threads.net/v1.0';

/** How long to wait for a network to finish ingesting media before giving up. */
const INGEST_TIMEOUT_MS = 5 * 60 * 1000;
const POLL_INTERVAL_MS = 5000;

export class PlatformError extends Error {
  constructor(
    readonly platform: Platform,
    message: string,
  ) {
    super(message);
    this.name = 'PlatformError';
  }
}

async function call<T>(
  platform: Platform,
  url: string,
  init?: RequestInit & { form?: Record<string, string>; json?: unknown },
): Promise<T> {
  const options: RequestInit = { method: init?.method ?? 'GET', headers: { ...(init?.headers ?? {}) } };
  if (init?.form) {
    options.method = init.method ?? 'POST';
    options.body = new URLSearchParams(init.form).toString();
    options.headers = {
      ...(options.headers as Record<string, string>),
      'content-type': 'application/x-www-form-urlencoded',
    };
  } else if (init?.json !== undefined) {
    options.method = init.method ?? 'POST';
    options.body = JSON.stringify(init.json);
    options.headers = { ...(options.headers as Record<string, string>), 'content-type': 'application/json' };
  }

  let res: Response;
  try {
    res = await fetch(url, options);
  } catch (e) {
    throw new PlatformError(platform, `Network error talking to ${platform}: ${(e as Error).message}`);
  }

  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }

  if (!res.ok) {
    // Surface the network's own message — "(#200) requires pages_manage_posts"
    // tells you exactly what to fix; "request failed" does not.
    const b = body as
      | { error?: { message?: string }; error_description?: string; message?: string; detail?: string }
      | string
      | null;
    const detail =
      typeof b === 'string'
        ? b.slice(0, 300)
        : (b?.error?.message ?? b?.error_description ?? b?.message ?? b?.detail ?? `HTTP ${res.status}`);
    throw new PlatformError(platform, detail);
  }
  return body as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What a finished piece looks like to an adapter. */
export interface PublishPayload {
  format: ContentFormat;
  /** One video, or one to ten images in slide order. */
  media: MediaAsset[];
  caption: string;
  title: string;
  tags: string[];
  /**
   * What the search desk wrote for YouTube. Used verbatim when present —
   * a title written for search is the entire reason that job exists, and
   * re-deriving one from the hook here would quietly throw that work away.
   */
  youtube?: { title: string; description: string; tags: string[] } | null;
  /** A reel's cover image URL — what Instagram's grid and Reels tab show instead of frame one. */
  cover?: string | null;
  /** Said to be made with AI. Instagram and YouTube take the label; a Page video has no field for it. */
  aiMade?: boolean;
  /** YouTube: `unlisted` for a video that exists only to run as an ad. Public otherwise. */
  privacy?: 'unlisted';
  /** TikTok: what the person chose on the Post to TikTok screen. It will not post without it. */
  tiktok?: TikTokChoices;
}

export interface RawComment {
  commentId: string;
  mediaId: string;
  authorName: string;
  text: string;
  permalink: string | null;
  createdAtMs: number;
}

/** One direct-message thread, as the sales desk reads it. */
export interface RawThread {
  /**
   * Their Instagram-scoped id. It is the only handle a reply can be addressed
   * to, it is scoped to this app, and it is not their Instagram user id.
   */
  participantId: string;
  participantName: string | null;
  /** Oldest first, our own messages included, so the desk reads a conversation. */
  messages: { id: string; fromUs: boolean; text: string; atMs: number }[];
}

const firstVideo = (p: PublishPayload, platform: Platform): MediaAsset => {
  const video = p.media.find((m) => m.kind === 'video' && m.url);
  if (!video?.url) throw new PlatformError(platform, 'That post has no rendered video to publish.');
  return video;
};

const images = (p: PublishPayload, platform: Platform): MediaAsset[] => {
  const list = p.media.filter((m) => m.kind === 'image' && m.url).sort((a, b) => a.slide - b.slide);
  if (!list.length) throw new PlatformError(platform, 'That post has no images to publish.');
  return list;
};

// ── Facebook Page ───────────────────────────────────────────────────────────

async function verifyFacebook(c: PlatformCredentials): Promise<PlatformProfile> {
  // A page access token answers /me as the page itself.
  const me = await call<{ id: string; name: string; username?: string; followers_count?: number }>(
    'facebook',
    `${GRAPH}/${c.externalId ?? 'me'}?fields=id,name,username,followers_count,fan_count&access_token=${encodeURIComponent(c.accessToken)}`,
  );
  return {
    displayName: me.name,
    handle: me.username ? `@${me.username}` : null,
    externalId: me.id,
    followers: me.followers_count ?? null,
    avatarUrl: `${GRAPH}/${me.id}/picture?type=large`,
  };
}

/** Upload one photo without publishing it, so it can be attached to something. */
async function facebookStagePhoto(c: PlatformCredentials, url: string): Promise<string> {
  const res = await call<{ id: string }>('facebook', `${GRAPH}/${c.externalId}/photos`, {
    form: { url, published: 'false', access_token: c.accessToken },
  });
  return res.id;
}

async function publishFacebook(
  c: PlatformCredentials,
  p: PublishPayload,
): Promise<{ id: string; url: string }> {
  if (p.format === 'reel' || p.format === 'video') {
    const video = firstVideo(p, 'facebook');
    const res = await call<{ id: string }>('facebook', `${GRAPH}/${c.externalId}/videos`, {
      form: { file_url: video.url!, description: p.caption, access_token: c.accessToken },
    });
    return { id: res.id, url: `https://www.facebook.com/${res.id}` };
  }

  if (p.format === 'story') {
    // Stories attach an already-uploaded photo rather than taking a URL.
    const photoId = await facebookStagePhoto(c, images(p, 'facebook')[0].url!);
    const res = await call<{ post_id?: string; id?: string; success?: boolean }>(
      'facebook',
      `${GRAPH}/${c.externalId}/photo_stories`,
      { form: { photo_id: photoId, access_token: c.accessToken } },
    );
    const id = res.post_id ?? res.id ?? photoId;
    return { id, url: `https://www.facebook.com/${c.externalId}` };
  }

  const photos = images(p, 'facebook');
  if (p.format === 'post' && photos.length === 1) {
    const res = await call<{ post_id?: string; id: string }>('facebook', `${GRAPH}/${c.externalId}/photos`, {
      form: { url: photos[0].url!, caption: p.caption, access_token: c.accessToken },
    });
    return { id: res.post_id ?? res.id, url: `https://www.facebook.com/${res.post_id ?? res.id}` };
  }

  // A carousel on a Page is one feed post with several attached photos.
  const staged: string[] = [];
  for (const image of photos.slice(0, 10)) staged.push(await facebookStagePhoto(c, image.url!));
  const res = await call<{ id: string }>('facebook', `${GRAPH}/${c.externalId}/feed`, {
    form: {
      message: p.caption,
      attached_media: JSON.stringify(staged.map((id) => ({ media_fbid: id }))),
      access_token: c.accessToken,
    },
  });
  return { id: res.id, url: `https://www.facebook.com/${res.id}` };
}

async function facebookComments(c: PlatformCredentials, mediaId: string): Promise<RawComment[]> {
  const res = await call<{
    data?: { id: string; message?: string; created_time?: string; permalink_url?: string; from?: { name?: string } }[];
  }>(
    'facebook',
    `${GRAPH}/${mediaId}/comments?fields=id,message,created_time,permalink_url,from&limit=50&access_token=${encodeURIComponent(c.accessToken)}`,
  );
  return (res.data ?? []).map((comment) => ({
    commentId: comment.id,
    mediaId,
    authorName: comment.from?.name ?? 'Someone',
    text: comment.message ?? '',
    permalink: comment.permalink_url ?? null,
    createdAtMs: comment.created_time ? Date.parse(comment.created_time) : Date.now(),
  }));
}

async function facebookReply(c: PlatformCredentials, commentId: string, text: string): Promise<string> {
  const res = await call<{ id: string }>('facebook', `${GRAPH}/${commentId}/comments`, {
    form: { message: text, access_token: c.accessToken },
  });
  return res.id;
}

// ── Instagram (Business/Creator) ────────────────────────────────────────────

async function verifyInstagram(c: PlatformCredentials): Promise<PlatformProfile> {
  if (!c.externalId) {
    throw new PlatformError('instagram', 'Instagram needs the Business account ID as well as a token.');
  }
  const me = await call<{
    id: string;
    username: string;
    name?: string;
    followers_count?: number;
    profile_picture_url?: string;
  }>(
    'instagram',
    `${GRAPH}/${c.externalId}?fields=id,username,name,followers_count,profile_picture_url&access_token=${encodeURIComponent(c.accessToken)}`,
  );
  return {
    displayName: me.name ?? me.username,
    handle: `@${me.username}`,
    externalId: me.id,
    followers: me.followers_count ?? null,
    avatarUrl: me.profile_picture_url ?? null,
  };
}

/**
 * Instagram containers are asynchronous: it downloads and transcodes the file
 * on its own time, and publishing a container that is still `IN_PROGRESS` is
 * the single most common way this call fails. Hence the poll.
 */
async function instagramAwait(c: PlatformCredentials, containerId: string): Promise<void> {
  const deadline = Date.now() + INGEST_TIMEOUT_MS;
  for (;;) {
    const status = await call<{ status_code: string; status?: string }>(
      'instagram',
      `${GRAPH}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(c.accessToken)}`,
    );
    if (status.status_code === 'FINISHED') return;
    if (status.status_code === 'ERROR' || status.status_code === 'EXPIRED') {
      throw new PlatformError('instagram', `Instagram rejected the media: ${status.status ?? status.status_code}`);
    }
    if (Date.now() > deadline) {
      throw new PlatformError('instagram', 'Instagram is still processing the media after 5 minutes.');
    }
    await sleep(POLL_INTERVAL_MS);
  }
}

async function instagramContainer(c: PlatformCredentials, form: Record<string, string>): Promise<string> {
  const res = await call<{ id: string }>('instagram', `${GRAPH}/${c.externalId}/media`, {
    form: { ...form, access_token: c.accessToken },
  });
  return res.id;
}

async function publishInstagram(
  c: PlatformCredentials,
  p: PublishPayload,
): Promise<{ id: string; url: string }> {
  let containerId: string;

  if (p.format === 'reel') {
    containerId = await instagramContainer(c, {
      media_type: 'REELS',
      video_url: firstVideo(p, 'instagram').url!,
      caption: p.caption,
      share_to_feed: 'true',
      ...(p.aiMade ? { is_ai_generated: 'true' } : {}),
      // Without one, Instagram takes frame one — which is what put a row of dark squares on the grid.
      ...(p.cover ? { cover_url: p.cover } : { thumb_offset: '1500' }),
    });
  } else if (p.format === 'story') {
    containerId = await instagramContainer(c, {
      media_type: 'STORIES',
      image_url: images(p, 'instagram')[0].url!,
    });
  } else if (p.format === 'carousel') {
    const slides = images(p, 'instagram').slice(0, 10);
    if (slides.length < 2) throw new PlatformError('instagram', 'A carousel needs at least two images.');
    const children: string[] = [];
    for (const slide of slides) {
      const child = await instagramContainer(c, { image_url: slide.url!, is_carousel_item: 'true' });
      await instagramAwait(c, child);
      children.push(child);
    }
    containerId = await instagramContainer(c, {
      media_type: 'CAROUSEL',
      children: children.join(','),
      caption: p.caption,
    });
  } else {
    containerId = await instagramContainer(c, {
      image_url: images(p, 'instagram')[0].url!,
      caption: p.caption,
    });
  }

  await instagramAwait(c, containerId);

  const published = await call<{ id: string }>('instagram', `${GRAPH}/${c.externalId}/media_publish`, {
    form: { creation_id: containerId, access_token: c.accessToken },
  });
  // A media id is not the code in a post's URL, so the link has to be asked for.
  // The piece is already live: a failed lookup must not fail, and so re-post, it.
  const media = await call<{ permalink?: string }>(
    'instagram',
    `${GRAPH}/${published.id}?fields=permalink&access_token=${encodeURIComponent(c.accessToken)}`,
  ).catch(() => null);
  return { id: published.id, url: media?.permalink ?? 'https://www.instagram.com/' };
}

async function instagramComments(c: PlatformCredentials, mediaId: string): Promise<RawComment[]> {
  const res = await call<{
    data?: { id: string; text?: string; timestamp?: string; username?: string }[];
  }>(
    'instagram',
    `${GRAPH}/${mediaId}/comments?fields=id,text,timestamp,username&limit=50&access_token=${encodeURIComponent(c.accessToken)}`,
  );
  return (res.data ?? []).map((comment) => ({
    commentId: comment.id,
    mediaId,
    authorName: comment.username ? `@${comment.username}` : 'Someone',
    text: comment.text ?? '',
    permalink: null,
    createdAtMs: comment.timestamp ? Date.parse(comment.timestamp) : Date.now(),
  }));
}

/**
 * One of our own posts, and what the audience did with it.
 *
 * `reach` rather than impressions, and `sends`/`saves` before likes, because
 * that is the order the ranker itself weights them in — a post with 400 likes
 * and no sends travelled nowhere.
 */
export interface PostPerformance {
  platform: Platform;
  mediaId: string;
  permalink: string | null;
  /** IMAGE, VIDEO, CAROUSEL_ALBUM, REELS — as the network names it. */
  mediaType: string;
  caption: string;
  postedAtMs: number;
  reach: number;
  saves: number;
  sends: number;
  comments: number;
  likes: number;
  /** Reels only. */
  plays: number;
}

/** The profile fields a twelve-point audit is scored against. */
export interface ProfileDetail {
  platform: Platform;
  username: string | null;
  displayName: string | null;
  biography: string | null;
  website: string | null;
  followers: number | null;
  posts: number | null;
  avatarUrl: string | null;
  /** The first nine covers, which is what a stranger actually processes. */
  recentThumbnails: string[];
}

/**
 * Our own numbers, post by post.
 *
 * Insights are fetched per media rather than in one call because Instagram
 * only serves them that way, and a metric a given media type does not have
 * comes back as an error for that one field rather than a zero — so each is
 * read defensively and a missing one is nought rather than a dead pass.
 */
async function instagramRecentPosts(
  c: PlatformCredentials,
  limit: number,
): Promise<PostPerformance[]> {
  const list = await call<{
    data?: {
      id: string;
      caption?: string;
      media_type?: string;
      permalink?: string;
      timestamp?: string;
      like_count?: number;
      comments_count?: number;
    }[];
  }>(
    'instagram',
    `${GRAPH}/${c.externalId}/media?fields=id,caption,media_type,permalink,timestamp,like_count,comments_count` +
      `&limit=${Math.min(limit, 50)}&access_token=${encodeURIComponent(c.accessToken)}`,
  );

  /**
   * One insights request, returning nought rather than throwing.
   *
   * Graph rejects the *whole* request if any single metric name is wrong for
   * that media type, and Instagram renames these regularly — `plays` became
   * `views` for reels after v21. Asking for the core three separately from the
   * video-only one means a renamed metric costs us that one number instead of
   * silently zeroing reach for every post and producing an empty analysis that
   * looks like a quiet week.
   */
  const metrics = async (mediaId: string, names: string): Promise<Record<string, number>> => {
    try {
      const res = await call<{ data?: { name: string; values?: { value?: number }[] }[] }>(
        'instagram',
        `${GRAPH}/${mediaId}/insights?metric=${names}&access_token=${encodeURIComponent(c.accessToken)}`,
      );
      return Object.fromEntries((res.data ?? []).map((m) => [m.name, m.values?.[0]?.value ?? 0]));
    } catch (e) {
      // A post older than the insights window, or a metric this media type
      // does not carry, is not a reason to lose the other forty posts.
      logger.warn('social: no insights for one media', { id: mediaId, names, error: (e as Error).message });
      return {};
    }
  };

  const posts: PostPerformance[] = [];
  for (const media of list.data ?? []) {
    const values = await metrics(media.id, 'reach,saved,shares');
    const video =
      media.media_type === 'VIDEO' ? await metrics(media.id, 'views') : ({} as Record<string, number>);

    posts.push({
      platform: 'instagram',
      mediaId: media.id,
      permalink: media.permalink ?? null,
      mediaType: media.media_type ?? 'UNKNOWN',
      caption: media.caption ?? '',
      postedAtMs: media.timestamp ? Date.parse(media.timestamp) : 0,
      reach: values.reach ?? 0,
      saves: values.saved ?? 0,
      sends: values.shares ?? 0,
      comments: media.comments_count ?? 0,
      likes: media.like_count ?? 0,
      plays: video.views ?? 0,
    });
  }
  return posts;
}

async function instagramProfileDetail(c: PlatformCredentials): Promise<ProfileDetail> {
  const me = await call<{
    id: string;
    username?: string;
    name?: string;
    biography?: string;
    website?: string;
    followers_count?: number;
    media_count?: number;
    profile_picture_url?: string;
  }>(
    'instagram',
    `${GRAPH}/${c.externalId}?fields=id,username,name,biography,website,followers_count,media_count,profile_picture_url` +
      `&access_token=${encodeURIComponent(c.accessToken)}`,
  );

  // The first nine, because that grid is what somebody arriving from one reel
  // decides on before they read a word of the bio.
  let thumbs: string[] = [];
  try {
    const grid = await call<{ data?: { thumbnail_url?: string; media_url?: string }[] }>(
      'instagram',
      `${GRAPH}/${c.externalId}/media?fields=thumbnail_url,media_url&limit=9&access_token=${encodeURIComponent(c.accessToken)}`,
    );
    thumbs = (grid.data ?? [])
      .map((m) => m.thumbnail_url ?? m.media_url)
      .filter((u): u is string => Boolean(u));
  } catch {
    /* an empty grid is a finding in itself, not a failure */
  }

  return {
    platform: 'instagram',
    username: me.username ? `@${me.username}` : null,
    displayName: me.name ?? null,
    biography: me.biography ?? null,
    website: me.website ?? null,
    followers: me.followers_count ?? null,
    posts: me.media_count ?? null,
    avatarUrl: me.profile_picture_url ?? null,
    recentThumbnails: thumbs,
  };
}

async function instagramReply(c: PlatformCredentials, commentId: string, text: string): Promise<string> {
  const res = await call<{ id: string }>('instagram', `${GRAPH}/${commentId}/replies`, {
    form: { message: text, access_token: c.accessToken },
  });
  return res.id;
}

/**
 * The Instagram inbox.
 *
 * `platform=instagram` is not decoration: without it the edge answers with the
 * Page's Messenger threads, which are a different inbox with different ids, and
 * a reply addressed to a Messenger id reaches nobody on Instagram.
 */
async function instagramThreads(c: PlatformCredentials, limit: number): Promise<RawThread[]> {
  const res = await call<{
    data?: {
      participants?: { data?: { id: string; username?: string; name?: string }[] };
      messages?: { data?: { id: string; from?: { id: string }; message?: string; created_time?: string }[] };
    }[];
  }>(
    'instagram',
    `${GRAPH}/${c.externalId}/conversations?platform=instagram` +
      `&fields=participants,messages.limit(20){id,from,message,created_time}` +
      `&limit=${limit}&access_token=${encodeURIComponent(c.accessToken)}`,
  );

  return (res.data ?? [])
    .map((thread) => {
      const them = (thread.participants?.data ?? []).find((p) => p.id !== c.externalId);
      return {
        participantId: them?.id ?? '',
        participantName: them?.username ? `@${them.username}` : (them?.name ?? null),
        messages: (thread.messages?.data ?? [])
          .filter((m) => (m.message ?? '').trim())
          .map((m) => ({
            id: m.id,
            fromUs: m.from?.id === c.externalId,
            text: m.message as string,
            atMs: m.created_time ? Date.parse(m.created_time) : Date.now(),
          }))
          // The edge hands them back newest first; a conversation reads the other way.
          .sort((a, b) => a.atMs - b.atMs),
      };
    })
    .filter((t) => t.participantId && t.messages.length);
}

/**
 * Send one Instagram DM.
 *
 * Meta allows a free-form message only within 24 hours of their last one;
 * outside that this call fails and says so, which is why the caller never
 * decides the window for itself.
 */
async function instagramSendDm(c: PlatformCredentials, recipientId: string, text: string): Promise<string> {
  const res = await call<{ message_id?: string }>('instagram', `${GRAPH}/${c.externalId}/messages`, {
    form: {
      recipient: JSON.stringify({ id: recipientId }),
      message: JSON.stringify({ text }),
      access_token: c.accessToken,
    },
  });
  return res.message_id ?? '';
}

// ── Threads ─────────────────────────────────────────────────────────────────

async function verifyThreads(c: PlatformCredentials): Promise<PlatformProfile> {
  const me = await call<{ id: string; username: string; threads_profile_picture_url?: string }>(
    'threads',
    `${THREADS}/me?fields=id,username,threads_profile_picture_url&access_token=${encodeURIComponent(c.accessToken)}`,
  );
  return {
    displayName: me.username,
    handle: `@${me.username}`,
    externalId: me.id,
    followers: null,
    avatarUrl: me.threads_profile_picture_url ?? null,
  };
}

async function threadsContainer(c: PlatformCredentials, form: Record<string, string>): Promise<string> {
  const res = await call<{ id: string }>('threads', `${THREADS}/${c.externalId}/threads`, {
    form: { ...form, access_token: c.accessToken },
  });
  return res.id;
}

async function threadsAwait(c: PlatformCredentials, containerId: string): Promise<void> {
  const deadline = Date.now() + INGEST_TIMEOUT_MS;
  for (;;) {
    const status = await call<{ status: string; error_message?: string }>(
      'threads',
      `${THREADS}/${containerId}?fields=status,error_message&access_token=${encodeURIComponent(c.accessToken)}`,
    );
    if (status.status === 'FINISHED') return;
    if (status.status === 'ERROR' || status.status === 'EXPIRED') {
      throw new PlatformError('threads', status.error_message ?? `Threads returned ${status.status}`);
    }
    if (Date.now() > deadline) throw new PlatformError('threads', 'Threads is still processing after 5 minutes.');
    await sleep(POLL_INTERVAL_MS);
  }
}

async function threadsPublish(c: PlatformCredentials, containerId: string): Promise<{ id: string; url: string }> {
  const published = await call<{ id: string }>('threads', `${THREADS}/${c.externalId}/threads_publish`, {
    form: { creation_id: containerId, access_token: c.accessToken },
  });
  return { id: published.id, url: `https://www.threads.net/@${c.externalId}/post/${published.id}` };
}

async function publishThreads(c: PlatformCredentials, p: PublishPayload): Promise<{ id: string; url: string }> {
  let containerId: string;

  if (p.format === 'reel') {
    containerId = await threadsContainer(c, {
      media_type: 'VIDEO',
      video_url: firstVideo(p, 'threads').url!,
      text: p.caption,
    });
  } else if (p.format === 'carousel') {
    const slides = images(p, 'threads').slice(0, 10);
    const children: string[] = [];
    for (const slide of slides) {
      const child = await threadsContainer(c, {
        media_type: 'IMAGE',
        image_url: slide.url!,
        is_carousel_item: 'true',
      });
      await threadsAwait(c, child);
      children.push(child);
    }
    containerId = await threadsContainer(c, {
      media_type: 'CAROUSEL',
      children: children.join(','),
      text: p.caption,
    });
  } else {
    const image = p.media.find((m) => m.kind === 'image' && m.url);
    containerId = image
      ? await threadsContainer(c, { media_type: 'IMAGE', image_url: image.url!, text: p.caption })
      : await threadsContainer(c, { media_type: 'TEXT', text: p.caption });
  }

  await threadsAwait(c, containerId);
  return threadsPublish(c, containerId);
}

async function threadsComments(c: PlatformCredentials, mediaId: string): Promise<RawComment[]> {
  const res = await call<{
    data?: { id: string; text?: string; timestamp?: string; username?: string; permalink?: string }[];
  }>(
    'threads',
    `${THREADS}/${mediaId}/replies?fields=id,text,timestamp,username,permalink&access_token=${encodeURIComponent(c.accessToken)}`,
  );
  return (res.data ?? []).map((reply) => ({
    commentId: reply.id,
    mediaId,
    authorName: reply.username ? `@${reply.username}` : 'Someone',
    text: reply.text ?? '',
    permalink: reply.permalink ?? null,
    createdAtMs: reply.timestamp ? Date.parse(reply.timestamp) : Date.now(),
  }));
}

async function threadsReply(c: PlatformCredentials, commentId: string, text: string): Promise<string> {
  const containerId = await threadsContainer(c, { media_type: 'TEXT', text, reply_to_id: commentId });
  await threadsAwait(c, containerId);
  const published = await threadsPublish(c, containerId);
  return published.id;
}

// ── Pinterest ───────────────────────────────────────────────────────────────

const PINTEREST = 'https://api.pinterest.com/v5';
/** How long a video Pin waits for Pinterest to finish processing it. */
const PINTEREST_MEDIA_MS = 90_000;
/**
 * Pinterest's own truncation points, copied from its quickstart
 * (`nodejs/src/pin.js`): a Pin is refused outright when a field is over them.
 */
const PIN_TITLE = 100;
const PIN_DESCRIPTION = 800;

const pinterestAuth = (token: string) => ({ authorization: `Bearer ${token}` });

/** One board on the connected account: where its Pins go. */
export type PinterestBoard = { id: string; name: string };

/**
 * Pinterest's access token dies in 30 days and its refresh token lasts a year,
 * so what is stored is the refresh token with the app that issued it — the same
 * shape as TikTok. A token pasted by hand has no app beside it, so it is used
 * as it stands and stops working when Pinterest expires it.
 */
export async function pinterestAccessToken(c: PlatformCredentials): Promise<string> {
  if (!c.clientId || !c.clientSecret) return c.accessToken;
  const res = await call<{ access_token?: string; refresh_token?: string }>('pinterest', `${PINTEREST}/oauth/token`, {
    form: { grant_type: 'refresh_token', refresh_token: c.accessToken },
    headers: { authorization: `Basic ${Buffer.from(`${c.clientId}:${c.clientSecret}`).toString('base64')}` },
  });
  if (!res.access_token) {
    throw new PlatformError('pinterest', 'Pinterest refused the stored token. Press Continue with Pinterest again.');
  }
  // Continuous refresh hands back a new refresh token and kills the old one, so the new one is kept first.
  if (res.refresh_token && res.refresh_token !== c.accessToken) {
    c.accessToken = res.refresh_token;
    await c.rotate?.(res.refresh_token);
  }
  return res.access_token;
}

/** The boards this token may pin to. The connect screen asks which one. */
export async function pinterestBoards(token: string): Promise<PinterestBoard[]> {
  const listed = await call<{ items?: { id?: string; name?: string }[] }>(
    'pinterest',
    `${PINTEREST}/boards?page_size=50`,
    { headers: pinterestAuth(token) },
  );
  return (listed.items ?? [])
    .filter((b): b is { id: string; name?: string } => typeof b.id === 'string')
    .map((b) => ({ id: b.id, name: b.name || b.id }));
}

/**
 * `externalId` is the BOARD, not the account.
 *
 * Pinterest addresses a Pin by the board it goes on, and an account has many,
 * so the board is chosen when the account is connected — the way the Facebook
 * Page and the YouTube channel are. Verifying only proves the token works and
 * names the account for the card, so it hands the stored board straight back
 * rather than overwriting it with something it discovered.
 *
 * The field names were guessed from Pinterest's quickstart, because its API
 * reference renders client-side and cannot be fetched. Every one of them came
 * back right off the live account on 2026-12-24: business_name, username,
 * follower_count and profile_image here, and id on /v5/boards.
 */
async function verifyPinterest(c: PlatformCredentials): Promise<PlatformProfile> {
  const token = await pinterestAccessToken(c);
  const me = await call<{
    username?: string;
    business_name?: string;
    profile_image?: string;
    follower_count?: number;
  }>('pinterest', `${PINTEREST}/user_account`, { headers: pinterestAuth(token) });
  const username = typeof me.username === 'string' ? me.username : null;
  return {
    displayName: me.business_name || username || 'Pinterest',
    handle: username ? `@${username}` : null,
    externalId: c.externalId ?? '',
    followers: typeof me.follower_count === 'number' ? me.follower_count : null,
    avatarUrl: me.profile_image ?? null,
  };
}

/**
 * A video Pin is three calls: register the upload, PUT the file where Pinterest
 * says, then wait for it to finish. Pinterest hands back the form fields its
 * bucket wants, so they are sent as given rather than guessed at.
 */
async function pinterestMediaId(token: string, videoUrl: string): Promise<string> {
  const registered = await call<{
    media_id: string;
    upload_url: string;
    upload_parameters: Record<string, string> | null;
  }>('pinterest', `${PINTEREST}/media`, { headers: pinterestAuth(token), json: { media_type: 'video' } });

  const file = await fetch(videoUrl);
  if (!file.ok) throw new PlatformError('pinterest', `Could not read the rendered video (HTTP ${file.status}).`);
  const form = new FormData();
  for (const [key, value] of Object.entries(registered.upload_parameters ?? {})) form.append(key, value);
  form.append('file', new Blob([await file.arrayBuffer()]), 'video.mp4');
  const sent = await fetch(registered.upload_url, { method: 'POST', body: form });
  if (!sent.ok) throw new PlatformError('pinterest', `Pinterest refused the video upload (HTTP ${sent.status}).`);

  const until = Date.now() + PINTEREST_MEDIA_MS;
  for (;;) {
    const media = await call<{ status?: string }>(
      'pinterest',
      `${PINTEREST}/media/${encodeURIComponent(registered.media_id)}`,
      { headers: pinterestAuth(token) },
    );
    if (media.status === 'succeeded') return registered.media_id;
    if (media.status === 'failed') throw new PlatformError('pinterest', 'Pinterest could not process that video.');
    if (Date.now() > until) {
      throw new PlatformError('pinterest', 'Pinterest is still processing that video. Try again in a minute.');
    }
    await sleep(3000);
  }
}

/**
 * A still for a video Pin whose piece carries none.
 *
 * Pinterest refuses a video Pin without a cover, and the desk's reels are
 * video and nothing else — so without this no reel the crew makes could ever
 * be pinned. The first frame is what Pinterest would have shown anyway.
 *
 * reel.ts is imported here rather than at the top because it pulls the lint
 * and stock-search modules in with it, and this is the only path in the file
 * that ever needs them.
 */
async function pinterestCover(video: MediaAsset): Promise<string> {
  const { ffmpegPath, runFfmpeg } = await import('./reel');
  const dir = await mkdtemp(join(tmpdir(), 'pin-cover-'));
  try {
    const src = join(dir, 'in.mp4');
    const out = join(dir, 'cover.jpg');
    await writeFile(src, await downloadAsset(video));
    await runFfmpeg(ffmpegPath(), ['-i', src, '-frames:v', '1', '-pix_fmt', 'yuvj420p', '-q:v', '2', '-y', out]);
    const stored = await storeFile({
      // Beside the video it came from, so a second publish of the same piece
      // overwrites one file instead of littering the bucket.
      path: `${(video.storagePath ?? `${postFolder('covers')}/${Date.now()}`).replace(/\.[^./]+$/, '')}-pin-cover.jpg`,
      bytes: await readFile(out),
      contentType: 'image/jpeg',
    });
    return stored.url;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function publishPinterest(c: PlatformCredentials, p: PublishPayload): Promise<{ id: string; url: string }> {
  if (!c.externalId) {
    throw new PlatformError('pinterest', 'No Pinterest board is chosen. Connect the account again and pick one.');
  }
  const token = await pinterestAccessToken(c);
  const body: Record<string, unknown> = {
    board_id: c.externalId,
    title: p.title.slice(0, PIN_TITLE),
    description: p.caption.slice(0, PIN_DESCRIPTION),
  };

  if (p.format === 'reel' || p.format === 'video') {
    const video = firstVideo(p, 'pinterest');
    // Pinterest will not take a video Pin without a still, so one is cut from
    // the video when the piece has none of its own.
    const cover = p.cover ?? p.media.find((m) => m.kind === 'image' && m.url)?.url ?? (await pinterestCover(video));
    body.media_source = {
      source_type: 'video_id',
      media_id: await pinterestMediaId(token, video.url!),
      cover_image_url: cover,
    };
  } else {
    const picture = images(p, 'pinterest')[0];
    if (!picture?.url) throw new PlatformError('pinterest', 'That post has no picture to pin.');
    body.media_source = { source_type: 'image_url', url: picture.url };
  }

  const pin = await call<{ id: string }>('pinterest', `${PINTEREST}/pins`, {
    headers: pinterestAuth(token),
    json: body,
  });
  return { id: pin.id, url: `https://www.pinterest.com/pin/${pin.id}/` };
}

// ── TikTok ──────────────────────────────────────────────────────────────────

const TIKTOK = 'https://open.tiktokapis.com/v2';
const MB = 1024 * 1024;
/** How long a publish waits for TikTok's verdict before trusting that it went through. */
const TIKTOK_STATUS_MS = 90_000;

/**
 * TikTok's access tokens are short-lived, so what is stored is the refresh token
 * and the app that issued it. Each refresh replaces the refresh token and kills
 * the old one, so the new one is kept before anything else happens.
 * shortcut: two refreshes in the same instant and the slower one's call fails (healAccounts brings it back); cache the access token if that ever shows up.
 */
async function tiktokAccessToken(c: PlatformCredentials): Promise<string> {
  if (!c.clientId || !c.clientSecret) throw new PlatformError('tiktok', 'That token cannot be renewed. Press Continue with TikTok again.');
  const res = await call<{ access_token?: string; refresh_token?: string; error?: string; error_description?: string }>(
    'tiktok',
    `${TIKTOK}/oauth/token/`,
    { form: { client_key: c.clientId, client_secret: c.clientSecret, grant_type: 'refresh_token', refresh_token: c.accessToken } },
  );
  if (!res.access_token) {
    throw new PlatformError('tiktok', `TikTok refused the stored token: ${res.error_description ?? res.error ?? 'no reason given'}`);
  }
  if (res.refresh_token && res.refresh_token !== c.accessToken) {
    c.accessToken = res.refresh_token;
    await c.rotate?.(res.refresh_token);
  }
  return res.access_token;
}

/** TikTok's error code in words the owner can act on. Pure. */
export function tiktokErrorText(code: string, message: string): string {
  if (code === 'unaudited_client_can_only_post_to_private_accounts') {
    return 'TikTok has not audited this app yet, so it can only post as "Only me" to a private account. Make the TikTok account private to test, or finish TikTok\'s audit to post publicly.';
  }
  return `${code}: ${message}`;
}

/** One Content Posting call. TikTok says `ok` in the body even when the HTTP status does not tell the story. */
async function tiktokPost<T>(token: string, path: string, json?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${TIKTOK}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8' },
      body: json === undefined ? undefined : JSON.stringify(json),
    });
  } catch (e) {
    throw new PlatformError('tiktok', `Network error talking to tiktok: ${(e as Error).message}`);
  }
  const body = (await res.json().catch(() => null)) as { data?: T; error?: { code?: string; message?: string } } | null;
  if (body?.error?.code !== 'ok' || !body.data) {
    throw new PlatformError('tiktok', tiktokErrorText(body?.error?.code ?? `HTTP ${res.status}`, body?.error?.message ?? 'TikTok gave no reason.'));
  }
  return body.data;
}

export interface TikTokCreator {
  creator_username?: string;
  creator_nickname?: string;
  creator_avatar_url?: string;
  privacy_level_options?: string[];
  comment_disabled?: boolean;
  duet_disabled?: boolean;
  stitch_disabled?: boolean;
  max_video_post_duration_sec?: number;
}

/** What a person picks on the Post to TikTok screen, one post at a time. */
export interface TikTokChoices {
  privacy: string;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  yourBrand: boolean;
  brandedContent: boolean;
  /**
   * Send it to the creator's TikTok drafts instead of posting it.
   *
   * The Content Posting API carries two scopes and the portal will not let
   * either go: `video.publish` posts straight to the profile, `video.upload`
   * puts the video in the creator's inbox to finish in the TikTok app. Our
   * review was turned down on 2026-12-04 for exactly that gap — a scope
   * requested and never used — so this is the second destination. The review
   * cleared on 2026-12-24 and a direct post can now go out to everyone, so a
   * draft is the choice of a creator who wants the last word, not a way round
   * a restriction.
   */
  draft?: boolean;
}

const tiktokCreator = (token: string) => tiktokPost<TikTokCreator>(token, '/post/publish/creator_info/query/');

/** The account as it stands now, for the screen: TikTok requires it fresh each time the screen opens. */
export async function tiktokCreatorInfo(c: PlatformCredentials): Promise<TikTokCreator> {
  return tiktokCreator(await tiktokAccessToken(c));
}

/** Check a previously accepted upload without submitting the video a second time. */
export async function tiktokDelivery(c: PlatformCredentials, publishId: string) {
  const token = await tiktokAccessToken(c);
  const info = await tiktokPost<{ status?:string; publicaly_available_post_id?: (string | number)[] }>(
    token, '/post/publish/status/fetch/', { publish_id: publishId },
  );
  if (info.status === 'FAILED') return { state: 'ready' };
  if (info.status !== 'PUBLISH_COMPLETE') return { state: 'submitted' };
  const id = info.publicaly_available_post_id?.[0];
  const creator = id ? await tiktokCreator(token) : null;
  const link = id && creator?.creator_username ? `https://www.tiktok.com/@${creator.creator_username}/video/${id}` : undefined;
  return { state: 'published', ...(link ? { link } : {}) };
}

/**
 * A person's choices as TikTok's `post_info`, or why they cannot go. Anything the
 * creator has switched off at TikTok stays off whatever was ticked. Pure.
 */
export function tiktokPostInfo(choices: TikTokChoices, creator: TikTokCreator, title: string): Record<string, unknown> {
  if (!creator.privacy_level_options?.includes(choices.privacy)) {
    throw new PlatformError('tiktok', 'TikTok no longer offers that privacy choice for this account. Open the screen again and choose.');
  }
  if (choices.brandedContent && choices.privacy === 'SELF_ONLY') {
    throw new PlatformError('tiktok', 'Branded content visibility cannot be set to private.');
  }
  return {
    title: title.slice(0, 2200),
    privacy_level: choices.privacy,
    disable_comment: !choices.allowComment || creator.comment_disabled === true,
    disable_duet: !choices.allowDuet || creator.duet_disabled === true,
    disable_stitch: !choices.allowStitch || creator.stitch_disabled === true,
    brand_organic_toggle: choices.yourBrand,
    brand_content_toggle: choices.brandedContent,
  };
}

async function verifyTikTok(c: PlatformCredentials): Promise<PlatformProfile> {
  const token = await tiktokAccessToken(c);
  const res = await call<{ data: { user: { open_id: string; display_name: string; avatar_url?: string } } }>(
    'tiktok',
    `${TIKTOK}/user/info/?fields=open_id,display_name,avatar_url`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  const u = res.data.user;
  // Only for the @name on the console: a creator TikTok has told to wait can still be connected.
  const creator = await tiktokCreator(token).catch(() => null);
  return {
    displayName: u.display_name,
    handle: creator?.creator_username ? `@${creator.creator_username}` : null,
    externalId: u.open_id,
    followers: null,
    avatarUrl: u.avatar_url ?? null,
  };
}

/**
 * Which of the Content Posting API's two doors a video goes through. Pure.
 *
 * `video.publish` posts straight to the profile and carries the creator's
 * choices as `post_info`; `video.upload` drops it in their TikTok inbox to
 * finish in the app, and must carry no `post_info` at all — TikTok refuses the
 * inbox call with one, and the creator sets all of it there instead.
 */
export function tiktokInit(
  draft: boolean,
  post_info: Record<string, unknown> | null,
  source_info: Record<string, unknown>,
): { path: string; body: Record<string, unknown> } {
  return draft
    ? { path: '/post/publish/inbox/video/init/', body: { source_info } }
    : { path: '/post/publish/video/init/', body: { post_info, source_info } };
}

/** TikTok's chunk rule: one chunk up to 64 MB; above that 32 MB chunks, the last one taking the remainder. Pure. */
export function tiktokChunks(size: number): { chunkSize: number; count: number } {
  if (size <= 64 * MB) return { chunkSize: size, count: 1 };
  return { chunkSize: 32 * MB, count: Math.floor(size / (32 * MB)) };
}

/**
 * Send the bytes rather than a link.
 * shortcut: FILE_UPLOAD, though TikTok prefers PULL_FROM_URL for hosted media; that needs a media URL on a verified velocityrides.app path, and our signed Storage URLs are not.
 */
async function publishTikTok(c: PlatformCredentials, p: PublishPayload): Promise<{ id: string; url: string }> {
  if (!p.tiktok) throw new PlatformError('tiktok', 'TikTok needs your own yes on each post. Open the piece and press Post to TikTok.');
  const video = firstVideo(p, 'tiktok');
  const token = await tiktokAccessToken(c);
  const creator = await tiktokCreator(token);
  // A draft carries no post_info: the creator chooses the privacy, the title
  // and the interaction settings in the TikTok app when they finish it. That is
  // the whole point of the inbox, and tiktokPostInfo would refuse an empty
  // privacy anyway.
  const draft = p.tiktok.draft === true;
  const post_info = draft ? null : tiktokPostInfo(p.tiktok, creator, p.caption);
  const longest = creator.max_video_post_duration_sec;
  if (longest && video.durationSec && video.durationSec > longest) {
    throw new PlatformError('tiktok', `This account can post videos up to ${longest} seconds, and this one is longer.`);
  }
  const bytes = await downloadAsset(video).catch(() => {
    throw new PlatformError('tiktok', 'Could not read the rendered video back from storage.');
  });
  const { chunkSize, count } = tiktokChunks(bytes.length);

  const where = tiktokInit(draft, post_info, {
    source: 'FILE_UPLOAD',
    video_size: bytes.length,
    chunk_size: chunkSize,
    total_chunk_count: count,
  });
  const init = await tiktokPost<{ publish_id: string; upload_url: string }>(token, where.path, where.body);

  for (let i = 0; i < count; i++) {
    const from = i * chunkSize;
    const to = i === count - 1 ? bytes.length : from + chunkSize;
    const put = await fetch(init.upload_url, {
      method: 'PUT',
      headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${from}-${to - 1}/${bytes.length}` },
      body: new Uint8Array(bytes.subarray(from, to)),
    });
    if (put.status !== 201 && put.status !== 206) {
      throw new PlatformError('tiktok', `Upload failed: HTTP ${put.status} ${(await put.text()).slice(0, 200)}`);
    }
  }

  // TikTok finishes on its own time. A verdict inside the wait is reported; past it, the upload stands.
  const deadline = Date.now() + TIKTOK_STATUS_MS;
  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);
    const state = await tiktokPost<{ status?: string; fail_reason?: string; publicaly_available_post_id?: (string | number)[] }>(
      token,
      '/post/publish/status/fetch/',
      { publish_id: init.publish_id },
    );
    if (state.status === 'FAILED') throw new PlatformError('tiktok', `TikTok would not post it: ${state.fail_reason ?? 'no reason given'}`);
    // A draft is done when TikTok has it: there is no public post and no id to
    // link to, so the creator's own profile is the nearest honest address.
    if (draft && state.status === 'SEND_TO_USER_INBOX') {
      return {
        id: init.publish_id,
        url: creator.creator_username ? `https://www.tiktok.com/@${creator.creator_username}` : 'https://www.tiktok.com/',
      };
    }
    if (state.status === 'PUBLISH_COMPLETE') {
      const postId = state.publicaly_available_post_id?.[0];
      return {
        id: init.publish_id,
        url: postId && creator.creator_username ? `https://www.tiktok.com/@${creator.creator_username}/video/${postId}` : 'https://www.tiktok.com/',
      };
    }
  }
  return { id: init.publish_id, url: 'https://www.tiktok.com/' };
}

// ── YouTube ─────────────────────────────────────────────────────────────────

/**
 * YouTube access tokens last an hour, so what is stored is the refresh token
 * plus the OAuth client that issued it. Every call mints a fresh access token.
 */
async function youtubeAccessToken(c: PlatformCredentials): Promise<string> {
  if (!c.clientId || !c.clientSecret) {
    throw new PlatformError('youtube', 'YouTube needs the OAuth client ID and secret alongside the refresh token.');
  }
  const res = await call<{ access_token: string }>('youtube', 'https://oauth2.googleapis.com/token', {
    form: {
      client_id: c.clientId,
      client_secret: c.clientSecret,
      refresh_token: c.accessToken,
      grant_type: 'refresh_token',
    },
  });
  return res.access_token;
}

/** One public Short, as the research desk finds it: real numbers, nothing inferred. */
export interface ViralShort {
  videoId: string;
  url: string;
  title: string;
  channel: string;
  views: number;
  likes: number;
  seconds: number;
  publishedAtMs: number;
}

/** `PT1M3S` → 63. Pure. */
export function isoSeconds(iso: string): number {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/.exec(iso.trim());
  if (!m) return 0;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

/**
 * The most-viewed recent Shorts for a topic in one country — what the research
 * desk studies.
 *
 * Public data, so either the connected channel's own token (the `youtube.force-ssl`
 * scope it already has, no new consent) or a plain `YOUTUBE_API_KEY` will do.
 * With neither, this answers with nothing rather than guessing: an invented
 * video id is a reel nobody can watch.
 *
 * Two calls, because search does not return view counts and a view count is the
 * only reason to call one of these viral.
 */
export async function youtubeViralShorts(params: {
  query: string;
  /** ISO-3166 like `PK`. */
  country: string;
  credentials: PlatformCredentials | null;
  /** Nothing older than this many days: last year's hit teaches last year's edit. */
  days?: number;
  want?: number;
}): Promise<ViralShort[]> {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  const token = params.credentials ? await youtubeAccessToken(params.credentials).catch(() => null) : null;
  if (!token && !key) return [];
  const auth = (url: URL): RequestInit => {
    if (token) return { headers: { authorization: `Bearer ${token}` } };
    url.searchParams.set('key', key as string);
    return {};
  };

  const since = new Date(Date.now() - (params.days ?? 45) * 86_400_000).toISOString();
  const find = new URL('https://www.googleapis.com/youtube/v3/search');
  for (const [k, v] of Object.entries({
    part: 'id',
    q: params.query.slice(0, 120),
    type: 'video',
    // `short` is under four minutes; the real Shorts cut happens on duration below.
    videoDuration: 'short',
    order: 'viewCount',
    publishedAfter: since,
    regionCode: params.country,
    maxResults: '25',
  })) {
    find.searchParams.set(k, v);
  }
  const found = await call<{ items?: { id?: { videoId?: string } }[] }>('youtube', find.toString(), auth(find));
  const ids = (found.items ?? []).map((i) => i.id?.videoId).filter((v): v is string => /^[\w-]{11}$/.test(v ?? ''));
  if (!ids.length) return [];

  const read = new URL('https://www.googleapis.com/youtube/v3/videos');
  read.searchParams.set('part', 'snippet,statistics,contentDetails');
  read.searchParams.set('id', ids.slice(0, 50).join(','));
  const details = await call<{
    items?: {
      id?: string;
      snippet?: { title?: string; channelTitle?: string; publishedAt?: string };
      statistics?: { viewCount?: string; likeCount?: string };
      contentDetails?: { duration?: string };
    }[];
  }>('youtube', read.toString(), auth(read));

  return (details.items ?? [])
    .map((v) => ({
      videoId: v.id ?? '',
      url: `https://www.youtube.com/watch?v=${v.id ?? ''}`,
      title: (v.snippet?.title ?? '').slice(0, 200),
      channel: (v.snippet?.channelTitle ?? '').slice(0, 120),
      views: Number(v.statistics?.viewCount ?? 0),
      likes: Number(v.statistics?.likeCount ?? 0),
      seconds: isoSeconds(v.contentDetails?.duration ?? ''),
      publishedAtMs: Date.parse(v.snippet?.publishedAt ?? '') || 0,
    }))
    // A Short is a vertical video of at most 3 minutes; past that it is a film,
    // and its edit teaches nothing about a reel.
    .filter((v) => v.videoId && v.seconds > 0 && v.seconds <= 180 && v.views > 0)
    .sort((a, b) => b.views - a.views)
    .slice(0, params.want ?? 6);
}

export interface YouTubeChannel {
  channelId: string;
  name: string;
  handle: string | null;
  subscribers: number | null;
  avatarUrl: string | null;
}

/**
 * The channels this sign-in can post to. Google ties a sign-in to the channel
 * picked on its own screen and an upload cannot name another, so this is
 * normally that one channel.
 */
export async function youtubeChannels(c: PlatformCredentials): Promise<YouTubeChannel[]> {
  const token = await youtubeAccessToken(c);
  const res = await call<{
    items?: {
      id: string;
      snippet: { title: string; customUrl?: string; thumbnails?: { default?: { url: string } } };
      statistics?: { subscriberCount?: string };
    }[];
  }>('youtube', 'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true&maxResults=50', {
    headers: { authorization: `Bearer ${token}` },
  });
  return (res.items ?? []).map((channel) => ({
    channelId: channel.id,
    name: channel.snippet.title,
    handle: channel.snippet.customUrl ?? null,
    subscribers: channel.statistics?.subscriberCount ? Number(channel.statistics.subscriberCount) : null,
    avatarUrl: channel.snippet.thumbnails?.default?.url ?? null,
  }));
}

async function verifyYouTube(c: PlatformCredentials): Promise<PlatformProfile> {
  const channels = await youtubeChannels(c);
  const channel = channels.find((x) => x.channelId === c.externalId) ?? channels[0];
  if (!channel) throw new PlatformError('youtube', 'That account has no YouTube channel.');
  return {
    displayName: channel.name,
    handle: channel.handle,
    externalId: channel.channelId,
    followers: channel.subscribers,
    avatarUrl: channel.avatarUrl,
  };
}

/**
 * YouTube is the one network that will not fetch the file itself, so the video
 * is streamed through us: start a resumable session, then PUT the bytes.
 */
async function publishYouTube(c: PlatformCredentials, p: PublishPayload): Promise<{ id: string; url: string }> {
  const token = await youtubeAccessToken(c);
  const video = firstVideo(p, 'youtube');

  const start = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        snippet: {
          // A vertical upload under a minute is a Short; the hashtag is what
          // tells YouTube to treat it as one.
          title: `${(p.youtube?.title || p.title).slice(0, 90)}${p.format === 'reel' ? ' #Shorts' : ''}`.slice(0, 100),
          description: (p.youtube?.description || p.caption).slice(0, 5000),
          tags: (p.youtube?.tags.length ? p.youtube.tags : p.tags).slice(0, 20),
        },
        status: { privacyStatus: p.privacy ?? 'public', selfDeclaredMadeForKids: false, ...(p.aiMade ? { containsSyntheticMedia: true } : {}) },
      }),
    },
  );
  const uploadUrl = start.headers.get('location');
  if (!start.ok || !uploadUrl) {
    throw new PlatformError('youtube', `Could not start the upload: ${(await start.text()).slice(0, 300)}`);
  }

  const bytes = await downloadAsset(video).catch(() => {
    throw new PlatformError('youtube', 'Could not read the rendered video back from storage.');
  });

  const done = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'content-type': 'video/mp4', 'content-length': String(bytes.length) },
    body: new Uint8Array(bytes),
  });
  if (!done.ok) throw new PlatformError('youtube', `Upload failed: ${(await done.text()).slice(0, 300)}`);
  const result = (await done.json()) as { id: string };
  return { id: result.id, url: `https://www.youtube.com/watch?v=${result.id}` };
}

async function youtubeComments(c: PlatformCredentials, mediaId: string): Promise<RawComment[]> {
  const token = await youtubeAccessToken(c);
  const res = await call<{
    items?: {
      snippet?: {
        topLevelComment?: {
          id: string;
          snippet?: { authorDisplayName?: string; textOriginal?: string; publishedAt?: string };
        };
      };
    }[];
  }>(
    'youtube',
    `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&videoId=${encodeURIComponent(mediaId)}&maxResults=50&order=time`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  return (res.items ?? [])
    .map((item) => item.snippet?.topLevelComment)
    .filter((comment): comment is NonNullable<typeof comment> => Boolean(comment?.id))
    .map((comment) => ({
      commentId: comment.id,
      mediaId,
      authorName: comment.snippet?.authorDisplayName ?? 'Someone',
      text: comment.snippet?.textOriginal ?? '',
      permalink: `https://www.youtube.com/watch?v=${mediaId}&lc=${comment.id}`,
      createdAtMs: comment.snippet?.publishedAt ? Date.parse(comment.snippet.publishedAt) : Date.now(),
    }));
}

async function youtubeReply(c: PlatformCredentials, commentId: string, text: string): Promise<string> {
  const token = await youtubeAccessToken(c);
  const res = await call<{ id: string }>('youtube', 'https://www.googleapis.com/youtube/v3/comments?part=snippet', {
    headers: { authorization: `Bearer ${token}` },
    json: { snippet: { parentId: commentId, textOriginal: text } },
  });
  return res.id;
}

/** Wait until YouTube has finished with an upload: Google Ads cannot use a video still being processed. */
export async function youtubeProcessed(c: PlatformCredentials, videoId: string): Promise<void> {
  const token = await youtubeAccessToken(c);
  const deadline = Date.now() + INGEST_TIMEOUT_MS;
  for (;;) {
    const res = await call<{ items?: { status?: { uploadStatus?: string; rejectionReason?: string; failureReason?: string } }[] }>(
      'youtube',
      `https://www.googleapis.com/youtube/v3/videos?part=status&id=${encodeURIComponent(videoId)}`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    const status = res.items?.[0]?.status;
    if (status?.uploadStatus === 'processed') return;
    if (status?.uploadStatus === 'failed' || status?.uploadStatus === 'rejected') {
      throw new PlatformError('youtube', `YouTube would not take the video: ${status.rejectionReason ?? status.failureReason ?? status.uploadStatus}`);
    }
    if (Date.now() > deadline) throw new PlatformError('youtube', 'YouTube is still processing the video after 5 minutes.');
    await sleep(POLL_INTERVAL_MS);
  }
}

// ── X ───────────────────────────────────────────────────────────────────────

const X_API = 'https://api.x.com/2';

/**
 * X's user access token lasts two hours, so what is stored is the refresh token
 * `offline.access` gives, plus the app that issued it; every call mints a fresh
 * access token. X replaces the refresh token on each refresh and kills the old
 * one, so the new one is kept before anything else happens.
 *
 * A token pasted by hand comes with no app beside it. It is then used as it is
 * and dies two hours later — which is the whole reason the card has a sign-in
 * button now.
 */
export async function xAccessToken(c: PlatformCredentials, saveGrant?: (grant: {
  access: string; replacement?: string; expiresMs: number;
}) => Promise<void>): Promise<string> {
  if (!c.clientId) return c.accessToken;
  const res = await call<{ access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string }>(
    'x',
    `${X_API}/oauth2/token`,
    {
      form: { grant_type: 'refresh_token', refresh_token: c.accessToken, client_id: c.clientId },
      ...(c.clientSecret
        ? { headers: { authorization: `Basic ${Buffer.from(`${c.clientId}:${c.clientSecret}`).toString('base64')}` } }
        : {}),
    },
  );
  if (!res.access_token) {
    throw new PlatformError('x', `X refused the stored token: ${res.error_description ?? res.error ?? 'no reason given'}`);
  }
  if (saveGrant) await saveGrant({ access: res.access_token, replacement: res.refresh_token, expiresMs: Date.now() + (res.expires_in ?? 7200) * 1000 });
  if (res.refresh_token && res.refresh_token !== c.accessToken) {
    c.accessToken = res.refresh_token;
    await c.rotate?.(res.refresh_token);
  }
  return res.access_token;
}

async function verifyX(c: PlatformCredentials): Promise<PlatformProfile> {
  const token = await xAccessToken(c);
  const res = await call<{ data: { id: string; name: string; username: string } }>(
    'x',
    `${X_API}/users/me?user.fields=public_metrics,profile_image_url`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  const d = res.data as typeof res.data & {
    public_metrics?: { followers_count: number };
    profile_image_url?: string;
  };
  return {
    displayName: d.name,
    handle: `@${d.username}`,
    externalId: d.id,
    followers: d.public_metrics?.followers_count ?? null,
    avatarUrl: d.profile_image_url ?? null,
  };
}

/** X wants the bytes, as multipart, before it will attach a still to a post. */
async function xUploadImage(token: string, asset: MediaAsset): Promise<string> {
  const bytes = await downloadAsset(asset);
  const form = new FormData();
  form.append('media', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'image.png');
  form.append('media_category', 'tweet_image');

  const res = await fetch(`${X_API}/media/upload`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: form,
  });
  const text = await res.text();
  if (!res.ok) throw new PlatformError('x', `Media upload failed: ${text.slice(0, 300)}`);
  const body = JSON.parse(text) as { data?: { id?: string }; media_id_string?: string };
  const id = body.data?.id ?? body.media_id_string;
  if (!id) throw new PlatformError('x', 'X accepted the image but returned no media id.');
  return id;
}

/** A segment of a chunked upload. X takes up to 8 MB a segment; this stays well under. */
const X_CHUNK = 4 * MB;

/**
 * What X charges to create one post, in USD, as its own pricing page states:
 * $0.015 for a post, and $0.200 for a post carrying a link. It is billed to the
 * developer account the app belongs to — ours, not the customer's — which is
 * why nothing posts here on a schedule (`postsOnItsOwn`) and why the link never
 * goes in: the owner's call, 2026-12-13.
 */
const X_POST_USD = 0.015;
const X_LINK_POST_USD = 0.2;

const hasUrl = (text: string) => /\bhttps?:\/\/\S|\bwww\.\S/i.test(text);

/** The caption as X gets it: no link, inside 280. Pure — the console's Post on X panel applies the same rule. */
export function captionForX(caption: string): string {
  return caption
    .replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    .slice(0, 280);
}

/**
 * A reel goes up in chunks — initialize, append each segment, finalize — and
 * then waits while X transcodes it. The one-shot endpoint above takes stills
 * only, which is why a video posted through it came out as text.
 */
async function xUploadVideo(token: string, asset: MediaAsset): Promise<string> {
  const bytes = await downloadAsset(asset);
  const init = await call<{ data?: { id?: string } }>('x', `${X_API}/media/upload/initialize`, {
    headers: { authorization: `Bearer ${token}` },
    json: { media_type: 'video/mp4', media_category: 'tweet_video', total_bytes: bytes.length },
  });
  const id = init.data?.id;
  if (!id) throw new PlatformError('x', 'X started the upload but returned no media id.');

  for (let at = 0, segment = 0; at < bytes.length; at += X_CHUNK, segment += 1) {
    const form = new FormData();
    form.append('media', new Blob([new Uint8Array(bytes.subarray(at, at + X_CHUNK))], { type: 'video/mp4' }), 'chunk.mp4');
    form.append('segment_index', String(segment));
    const res = await fetch(`${X_API}/media/upload/${id}/append`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
    if (!res.ok) throw new PlatformError('x', `X rejected part of the video: ${(await res.text()).slice(0, 200)}`);
  }

  await call('x', `${X_API}/media/upload/${id}/finalize`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  await xAwaitVideo(token, id);
  return id;
}

/** X transcodes before a post can carry the video; the id used too early is refused. */
async function xAwaitVideo(token: string, mediaId: string): Promise<void> {
  const deadline = Date.now() + INGEST_TIMEOUT_MS;
  for (;;) {
    const res = await call<{ data?: { processing_info?: { state?: string; error?: { message?: string } } } }>(
      'x',
      `${X_API}/media/upload?command=STATUS&media_id=${mediaId}`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    const info = res.data?.processing_info;
    if (!info || info.state === 'succeeded') return;
    if (info.state === 'failed') {
      throw new PlatformError('x', `X would not take the video: ${info.error?.message ?? 'it could not be processed'}`);
    }
    if (Date.now() > deadline) throw new PlatformError('x', 'X is still processing the video after 5 minutes.');
    await sleep(POLL_INTERVAL_MS);
  }
}

async function publishX(c: PlatformCredentials, p: PublishPayload): Promise<{ id: string; url: string }> {
  const token = await xAccessToken(c);
  // The link always comes out: X charges more than ten times as much for a post
  // that carries one, every single time, so it belongs in the profile.
  const text = captionForX(p.caption);
  // The reel if there is one, otherwise the still: X takes one or the other here.
  const video = p.media.find((m) => m.kind === 'video' && m.url);
  const image = p.media.find((m) => m.kind === 'image' && m.url);
  const mediaIds: string[] = [];
  if (video || image) {
    try {
      mediaIds.push(video ? await xUploadVideo(token, video) : await xUploadImage(token, image!));
    } catch (e) {
      // A text post that goes out beats a post that didn't because the upload
      // failed. The error is logged, not swallowed silently.
      logger.warn('social: X would not take the file; posting text only', { error: (e as Error).message });
    }
  }

  const res = await call<{ data: { id: string } }>('x', `${X_API}/tweets`, {
    headers: { authorization: `Bearer ${token}` },
    json: {
      text,
      ...(mediaIds.length ? { media: { media_ids: mediaIds } } : {}),
    },
  });
  // On the same meter as the models, because it is the same bill: the admin
  // page can answer "what did X cost us this month" without guessing, and the
  // workspace's monthly cap stops a runaway the way it stops one on AI.
  void recordAi({ model: 'x-api', usd: hasUrl(text) ? X_LINK_POST_USD : X_POST_USD, what: 'A post on X' });
  return { id: res.data.id, url: `https://x.com/i/web/status/${res.data.id}` };
}

// ── LinkedIn ────────────────────────────────────────────────────────────────

async function verifyLinkedIn(c: PlatformCredentials): Promise<PlatformProfile> {
  const orgId = c.externalId?.startsWith('urn:li:organization:') ? c.externalId.split(':').pop() : null;
  // A Page connection may come from the Pages app, which holds Community
  // Management and nothing else: no openid, so /v2/userinfo answers 403. The
  // person is not what that connection is about anyway — the Page is — so the
  // member read is attempted but never required once a Page URN is in hand.
  const me = await call<{ sub: string; name: string; picture?: string }>(
    'linkedin',
    'https://api.linkedin.com/v2/userinfo',
    { headers: { authorization: `Bearer ${c.accessToken}` } },
  ).catch((e) => {
    if (!orgId) throw e;
    return null;
  });
  // When the posts will carry the company Page, the card must name the Page —
  // not the admin who happened to sign in. Falls back to their name if the
  // organization read is refused, because the credential itself is still good.
  let displayName = me?.name ?? '';
  if (orgId) {
    const page = await call<{ localizedName?: string }>(
      'linkedin',
      `https://api.linkedin.com/v2/organizations/${orgId}`,
      { headers: { authorization: `Bearer ${c.accessToken}`, 'x-restli-protocol-version': '2.0.0' } },
    ).catch(() => null);
    displayName = page?.localizedName || displayName || `LinkedIn Page ${orgId}`;
  }
  return {
    displayName,
    handle: null,
    externalId: c.externalId ?? me?.sub ?? '',
    followers: null,
    avatarUrl: me?.picture ?? null,
  };
}

/** Post as the organisation when a URN was given, otherwise as the person. */
function linkedinAuthor(c: PlatformCredentials): string {
  const id = c.externalId ?? '';
  return id.startsWith('urn:li:') ? id : `urn:li:person:${id}`;
}

/**
 * A video is not postable until LinkedIn has transcoded it; posting the URN too
 * early is accepted and then shows an empty post, so this waits it out.
 */
async function linkedinAwaitVideo(c: PlatformCredentials, assetUrn: string): Promise<void> {
  const id = assetUrn.split(':').pop() ?? '';
  const deadline = Date.now() + INGEST_TIMEOUT_MS;
  for (;;) {
    const asset = await call<{ recipes?: { status?: string }[] }>(
      'linkedin',
      `https://api.linkedin.com/v2/assets/${id}`,
      { headers: { authorization: `Bearer ${c.accessToken}`, 'x-restli-protocol-version': '2.0.0' } },
    );
    const status = asset.recipes?.[0]?.status ?? '';
    if (status === 'AVAILABLE') return;
    if (status === 'CLIENT_ERROR' || status === 'SERVER_ERROR') {
      throw new PlatformError('linkedin', `LinkedIn could not process the video (${status}).`);
    }
    if (Date.now() > deadline) {
      throw new PlatformError('linkedin', 'LinkedIn is still processing the video after 5 minutes.');
    }
    await sleep(POLL_INTERVAL_MS);
  }
}

async function linkedinUploadMedia(c: PlatformCredentials, asset: MediaAsset): Promise<string> {
  const author = linkedinAuthor(c);
  const isVideo = asset.kind === 'video';
  const registered = await call<{
    value?: { asset?: string; uploadMechanism?: Record<string, { uploadUrl?: string }> };
  }>('linkedin', 'https://api.linkedin.com/v2/assets?action=registerUpload', {
    headers: { authorization: `Bearer ${c.accessToken}`, 'x-restli-protocol-version': '2.0.0' },
    json: {
      registerUploadRequest: {
        owner: author,
        recipes: [`urn:li:digitalmediaRecipe:feedshare-${isVideo ? 'video' : 'image'}`],
        serviceRelationships: [
          { relationshipType: 'OWNER', identifier: 'urn:li:userGeneratedContent' },
        ],
      },
    },
  });

  const mechanism = registered.value?.uploadMechanism ?? {};
  const uploadUrl = Object.values(mechanism)[0]?.uploadUrl;
  const assetUrn = registered.value?.asset;
  if (!uploadUrl || !assetUrn) throw new PlatformError('linkedin', 'LinkedIn did not return an upload URL.');

  const bytes = await downloadAsset(asset);
  const put = await fetch(uploadUrl, {
    method: 'POST',
    headers: { authorization: `Bearer ${c.accessToken}`, 'content-type': 'application/octet-stream' },
    body: new Uint8Array(bytes),
  });
  if (!put.ok) {
    throw new PlatformError('linkedin', `${isVideo ? 'Video' : 'Image'} upload failed: ${(await put.text()).slice(0, 300)}`);
  }
  if (isVideo) await linkedinAwaitVideo(c, assetUrn);
  return assetUrn;
}

async function publishLinkedIn(c: PlatformCredentials, p: PublishPayload): Promise<{ id: string; url: string }> {
  const author = linkedinAuthor(c);
  const asset = p.media.find((m) => m.kind === 'video' && m.url) ?? p.media.find((m) => m.kind === 'image' && m.url);

  let assetUrn: string | null = null;
  if (asset) {
    try {
      assetUrn = await linkedinUploadMedia(c, asset);
    } catch (e) {
      // A reel without its video is no post at all: fail, so it can be sent again.
      if (asset.kind === 'video') throw e;
      logger.warn('social: LinkedIn would not take the media; posting text only', {
        error: (e as Error).message,
      });
    }
  }

  const res = await call<{ id: string }>('linkedin', 'https://api.linkedin.com/v2/ugcPosts', {
    headers: { authorization: `Bearer ${c.accessToken}`, 'x-restli-protocol-version': '2.0.0' },
    json: {
      author,
      lifecycleState: 'PUBLISHED',
      specificContent: {
        'com.linkedin.ugc.ShareContent': {
          shareCommentary: { text: p.caption.slice(0, 3000) },
          shareMediaCategory: assetUrn ? (asset?.kind === 'video' ? 'VIDEO' : 'IMAGE') : 'NONE',
          ...(assetUrn
            ? { media: [{ status: 'READY', media: assetUrn, description: { text: asset?.alt ?? '' } }] }
            : {}),
        },
      },
      visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' },
    },
  });
  return { id: res.id, url: `https://www.linkedin.com/feed/update/${res.id}` };
}

// ── registry ────────────────────────────────────────────────────────────────

interface Adapter {
  label: string;
  verify: (c: PlatformCredentials) => Promise<PlatformProfile>;
  publish?: (c: PlatformCredentials, p: PublishPayload) => Promise<{ id: string; url: string }>;
  /** Read what people said under one of our posts. */
  listComments?: (c: PlatformCredentials, mediaId: string) => Promise<RawComment[]>;
  /** Answer one of them. */
  reply?: (c: PlatformCredentials, commentId: string, text: string) => Promise<string>;
  /** Read the direct-message inbox. */
  listThreads?: (c: PlatformCredentials, limit: number) => Promise<RawThread[]>;
  /** Answer one of those, addressed to the person rather than to a thread. */
  sendDm?: (c: PlatformCredentials, recipientId: string, text: string) => Promise<string>;
  /** How our own last few dozen posts actually did. */
  recentPosts?: (c: PlatformCredentials, limit: number) => Promise<PostPerformance[]>;
  /** The profile as a stranger arriving from one reel would see it. */
  profileDetail?: (c: PlatformCredentials) => Promise<ProfileDetail>;
  /** What the console tells you to paste, in order. */
  fields: { key: keyof PlatformCredentials; label: string; hint: string; secret: boolean }[];
}

export const ADAPTERS: Record<Platform, Adapter> = {
  pinterest: {
    label: 'Pinterest',
    verify: verifyPinterest,
    publish: publishPinterest,
    // No comments and no inbox: Pinterest's API has no reply endpoint the
    // Comments page could use, so claiming either would be a dead button.
    fields: [
      {
        key: 'accessToken',
        label: 'Pinterest access token',
        hint: 'Continue with Pinterest does this for you. A pasted token is for recovery only, and dies in 30 days.',
        secret: true,
      },
      {
        key: 'externalId',
        label: 'Board ID',
        hint: 'The board every Pin goes on. The sign-in lists your boards and you pick one.',
        secret: false,
      },
    ],
  },
  facebook: {
    label: 'Facebook Page',
    verify: verifyFacebook,
    publish: publishFacebook,
    listComments: facebookComments,
    reply: facebookReply,
    fields: [
      {
        key: 'accessToken',
        label: 'Page access token',
        hint: 'Graph API Explorer → your Page → pages_manage_posts, pages_read_engagement. Exchange it for a long-lived token.',
        secret: true,
      },
      { key: 'externalId', label: 'Page ID', hint: 'Page → About → Page transparency.', secret: false },
    ],
  },
  instagram: {
    label: 'Instagram',
    verify: verifyInstagram,
    publish: publishInstagram,
    listComments: instagramComments,
    reply: instagramReply,
    listThreads: instagramThreads,
    sendDm: instagramSendDm,
    recentPosts: instagramRecentPosts,
    profileDetail: instagramProfileDetail,
    fields: [
      {
        key: 'accessToken',
        label: 'Access token',
        hint: 'The same long-lived Page token, with instagram_basic, instagram_content_publish and instagram_manage_comments.',
        secret: true,
      },
      {
        key: 'externalId',
        label: 'Instagram Business account ID',
        hint: 'GET /{page-id}?fields=instagram_business_account',
        secret: false,
      },
    ],
  },
  youtube: {
    label: 'YouTube',
    verify: verifyYouTube,
    publish: publishYouTube,
    listComments: youtubeComments,
    reply: youtubeReply,
    fields: [
      {
        key: 'accessToken',
        label: 'OAuth refresh token',
        hint: 'Scopes youtube.upload and youtube.force-ssl, obtained once with access_type=offline.',
        secret: true,
      },
      { key: 'clientId', label: 'OAuth client ID', hint: 'Google Cloud console → Credentials.', secret: false },
      { key: 'clientSecret', label: 'OAuth client secret', hint: 'From the same credential.', secret: true },
    ],
  },
  tiktok: {
    label: 'TikTok',
    verify: verifyTikTok,
    publish: publishTikTok,
    fields: [
      {
        key: 'accessToken',
        label: 'Access token',
        hint: 'TikTok for Developers → Content Posting API, scope video.publish.',
        secret: true,
      },
    ],
  },
  threads: {
    label: 'Threads',
    verify: verifyThreads,
    publish: publishThreads,
    listComments: threadsComments,
    reply: threadsReply,
    fields: [
      {
        key: 'accessToken',
        label: 'Threads access token',
        hint: 'Threads API, scopes threads_basic, threads_content_publish and threads_manage_replies.',
        secret: true,
      },
    ],
  },
  x: {
    label: 'X',
    verify: verifyX,
    publish: publishX,
    fields: [
      {
        key: 'accessToken',
        label: 'OAuth 2.0 refresh token',
        hint: 'Use Continue with X instead: a pasted user token dies two hours later.',
        secret: true,
      },
    ],
  },
  linkedin: {
    label: 'LinkedIn',
    verify: verifyLinkedIn,
    publish: publishLinkedIn,
    fields: [
      {
        key: 'accessToken',
        label: 'Access token',
        hint: 'LinkedIn app, scopes openid profile w_member_social.',
        secret: true,
      },
      {
        key: 'externalId',
        label: 'Organization URN (optional)',
        hint: 'urn:li:organization:xxxxx to post as the company rather than a person.',
        secret: false,
      },
    ],
  },
};

/** Post one finished piece to one network, or explain why that network can't take it. */
export async function publishTo(
  platform: Platform,
  credentials: PlatformCredentials,
  payload: PublishPayload,
): Promise<{ id: string; url: string }> {
  const adapter = ADAPTERS[platform];
  if (!adapter.publish) {
    throw new PlatformError(
      platform,
      `Publishing to ${adapter.label} is not implemented yet — the account is connected for reporting only.`,
    );
  }
  logger.info('social: publishing', { platform, format: payload.format });
  return adapter.publish(credentials, payload);
}

export function canListComments(platform: Platform): boolean {
  return typeof ADAPTERS[platform].listComments === 'function';
}

export async function listComments(
  platform: Platform,
  credentials: PlatformCredentials,
  mediaId: string,
): Promise<RawComment[]> {
  const adapter = ADAPTERS[platform];
  if (!adapter.listComments) return [];
  return adapter.listComments(credentials, mediaId);
}

export async function replyToComment(
  platform: Platform,
  credentials: PlatformCredentials,
  commentId: string,
  text: string,
): Promise<string> {
  const adapter = ADAPTERS[platform];
  if (!adapter.reply) {
    throw new PlatformError(platform, `Replying on ${adapter.label} is not supported by its API here.`);
  }
  return adapter.reply(credentials, commentId, text);
}

export function canMessage(platform: Platform): boolean {
  return typeof ADAPTERS[platform].sendDm === 'function';
}

export async function listThreads(
  platform: Platform,
  credentials: PlatformCredentials,
  limit: number,
): Promise<RawThread[]> {
  const adapter = ADAPTERS[platform];
  if (!adapter.listThreads) return [];
  return adapter.listThreads(credentials, limit);
}

export async function sendDm(
  platform: Platform,
  credentials: PlatformCredentials,
  recipientId: string,
  text: string,
): Promise<string> {
  const adapter = ADAPTERS[platform];
  if (!adapter.sendDm) {
    throw new PlatformError(platform, `Direct messages on ${adapter.label} are not supported by its API here.`);
  }
  return adapter.sendDm(credentials, recipientId, text);
}
