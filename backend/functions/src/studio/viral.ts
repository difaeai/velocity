import { createHash } from 'node:crypto';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall } from '../lib/sessionCallable';
import { z } from 'zod';
import { db, FieldValue, SCHEDULE_REGION } from '../lib/firebase';
import { input as asked, requireAuth } from '../lib/guards';
import { rateLimit } from '../lib/ratelimit';
import { loadCredentials } from '../social/accounts';
import { refreshAssetUrl } from '../social/assets';
import { brandName, brandBlock } from '../social/crew';
import { generateJson } from '../social/engine';
import { renderChecked, underlay } from '../social/footage';
import { publishTo, tiktokCreatorInfo, tiktokDelivery } from '../social/platforms';
import { referenceBrief, watchReference } from '../social/reference';
import { planReel } from '../social/reel';
import { assertTextSafe } from '../social/safety';
import { getSocialSettings } from '../social/settings';
import { PLATFORMS, supports, type MediaAsset, type Platform } from '../social/types';
import { storeVideo } from '../social/video';
import { accountCall, currentWorkspace, HOUSE, inWorkspace, isHouse, refuseUnsafe } from '../social/workspace';
import { VIRAL_PRICE } from './iap';

const key = z.string().regex(/^[\w-]{1,128}$/);
const referral = z.object({ uid: key, wid: key, campaign: key, variant: key });
const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 40);
const campaigns = (uid: string, wid: string) => db.collection(`studioUsers/${uid}/desks/${wid}/viralCampaigns`);
type Target = { platform: Platform; externalId: string; name: string };
type Result = {
  name: string;
  platform: Platform;
  state: string;
  link?: string;
  reach?: number;
  measuredAt?: number;
  rationale?: string;
};
type Results = Record<string, Result>;

export function instagramReel(raw: string) {
  const link = /^https:\/\/(?:www\.)?instagram\.com\/reel\/([\w-]{3,80})\/?(?:[?#][^\s]*)?$/i.exec(raw.trim());
  if (!link) throw new HttpsError('invalid-argument', 'Use the Instagram link to an already posted public reel.');
  return 'https://www.instagram.com/reel/' + link[1] + '/';
}
async function destinations(): Promise<Target[]> {
  const lists = await Promise.all(
    // Not LinkedIn: customers' campaigns were never sold a place on our company page.
    PLATFORMS.filter((p) => p !== 'linkedin' && supports(p, 'reel')).map(async (platform) => {
      const [current, others] = await Promise.all([
        db.doc('socialAccounts/' + platform).get(),
        db.collection(`socialAccountAlternates/${platform}/profiles`).get(),
      ]);
      const unique = new Map<string, Target>();
      for (const d of [current, ...others.docs]) {
        const externalId = d.get('externalId');
        if (d.get('status') === 'connected' && typeof externalId === 'string' && externalId)
          unique.set(externalId, {
            platform,
            externalId,
            name: String(d.get('handle') || d.get('displayName') || platform).slice(0, 100),
          });
      }
      return [...unique.values()];
    }),
  );
  return lists.flat();
}
async function verifySource(url: string) {
  const response = await fetch(
    'https://graph.facebook.com/v27.0/instagram_oembed?omitscript=true&url=' + encodeURIComponent(url),
    { signal: AbortSignal.timeout(10000) },
  );
  if (!response.ok)
    throw new HttpsError(
      'failed-precondition',
      'Instagram could not confirm this public reel. Check the link and embedding settings. Your credits are still available.',
    );
  const embed = (await response.json()) as { html?: string };
  if (!embed.html?.includes('instagram.com/'))
    throw new HttpsError('failed-precondition', 'Instagram did not return a public reel.');
}

// The signed-in brand's own media API supplies a verified caption when the source is on its connected profile.
async function readSource(url: string): Promise<string> {
  const creds = await loadCredentials('instagram');
  if (!creds?.externalId) return '';
  let cursor = '';
  for (let page = 0; page < 3; page++) {
    const query = new URLSearchParams({ fields: 'caption,permalink,media_product_type,media_url', limit: '50' });
    if (cursor) query.set('after', cursor);
    const response = await fetch(
      'https://graph.facebook.com/v27.0/' + encodeURIComponent(creds.externalId) + '/media?' + query,
      { headers: { Authorization: 'Bearer ' + creds.accessToken }, signal: AbortSignal.timeout(4000) },
    );
    if (!response.ok) return '';
    const data = (await response.json()) as {
      data?: { caption?: string; permalink?: string; media_url?: string; media_product_type?: string }[];
      paging?: { next?: string; cursors?: { after?: string } };
    };
    const match = data.data?.find((m) => m.permalink?.replace(/\/$/, '') === url.slice(0, -1));
    if (match) {
      const caption = String(match.caption ?? '').slice(0, 2000);
      if (!match.media_url || match.media_product_type !== 'REELS') return caption;
      const cdn = new URL(match.media_url);
      if (cdn.protocol !== 'https:' || !/(^|\.)(cdninstagram\.com|fbcdn\.net)$/.test(cdn.hostname)) return caption;
      try {
        const video = await fetch(cdn, { redirect: 'error', signal: AbortSignal.timeout(20000) });
        if (!video.ok || !video.body) return caption;
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const bytes of video.body as unknown as AsyncIterable<Uint8Array>) {
          size += bytes.length;
          if (size > 32 * 1024 * 1024) return caption;
          chunks.push(Buffer.from(bytes));
        }
        const notes = await watchReference({
          settings: await getSocialSettings(),
          date: new Date().toISOString().slice(0, 10),
          file: { bytes: Buffer.concat(chunks), name: url },
        });
        return [caption, referenceBrief(notes)].filter(Boolean).join('\n');
      } catch {
        return caption;
      }
    }
    cursor = data.paging?.cursors?.after ?? '';
    if (!data.paging?.next || !cursor) break;
  }
  return '';
}

export const vexaViralSubmit = accountCall(
  async (req) => {
    const { uid } = requireAuth(req);
    await refuseUnsafe(req);
    const ask = asked(
      z.object({ url: z.string().max(500), brief: z.string().trim().max(1600).default(''), requestId: key }),
      req.data,
      'Give the reel\u2019s link, and a line about what you want made from it.',
    );
    const url = instagramReel(ask.url);
    const wid = currentWorkspace();
    // The same source in the same workspace is one campaign, including after a client timeout.
    const id = hash(wid + ':' + url);
    const parent = campaigns(uid, wid).doc(id);
    const wallet = db.doc('studioUsers/' + uid);
    const [existing, funds] = await Promise.all([parent.get(), wallet.get()]);
    if (existing.exists && (!existing.get('cancelled') || existing.get('requestId') === ask.requestId)) return { id };
    if (Math.max(funds.get('viralCredits') || 0, funds.get('viralTestCredits') || 0) < VIRAL_PRICE)
      throw new HttpsError('failed-precondition', 'Add $50 in campaign credits first.');
    await rateLimit(uid, 'viralSubmit', 12, 3600);
    const [, targets, caption] = await Promise.all([
      verifySource(url),
      destinations(),
      inWorkspace(wid, () => readSource(url)).catch(() => ''),
    ]);
    if (!targets.length)
      throw new HttpsError(
        'failed-precondition',
        'No reel publishing profiles are connected yet. Your credits are still available.',
      );
    if (!caption && ask.brief.length < 12)
      throw new HttpsError(
        'failed-precondition',
        'Instagram verified the link but did not share its content. Describe the reel and your offer so the team can adapt it. Your credits are still available.',
      );
    if (targets.length > 490)
      throw new HttpsError('resource-exhausted', 'The distribution roster exceeds the campaign transaction limit.');
    await db.runTransaction(async (tx) => {
      const [old, balance] = await tx.getAll(parent, wallet);
      if (old.exists && (!old.get('cancelled') || old.get('requestId') === ask.requestId)) return;
      const sandbox = Number(balance.get('viralCredits') || 0) < VIRAL_PRICE;
      const field = sandbox ? 'viralTestCredits' : 'viralCredits';
      if (Number(balance.get(field) || 0) < VIRAL_PRICE)
        throw new HttpsError('failed-precondition', 'Add $50 in campaign credits first.');
      const results: Results = {};
      for (const [i, target] of targets.entries()) {
        const variant = hash(parent.path + ':' + ask.requestId + ':' + target.platform + ':' + target.externalId);
        results[variant] = { name: target.name, platform: target.platform, state: 'queued' };
        tx.set(parent.collection('variants').doc(variant), { ...target, index: i, state: 'queued', attempt: 1 });
      }
      tx.set(parent, {
        url,
        sourceCaption: caption,
        brief: ask.brief || caption.slice(0, 400),
        uid,
        wid,
        at: Date.now(),
        sandbox,
        cancelled: false,
        requestId: ask.requestId,
        results,
      });
      tx.update(wallet, { [field]: FieldValue.increment(-VIRAL_PRICE) });
    });
    return { id };
  },
  { timeoutSeconds: 300, memory: '2GiB' },
);

const creative = z.object({
  hook: z.string().trim().min(1).max(130),
  caption: z.string().trim().min(1).max(1800),
  frames: z
    .array(z.object({ scene: z.string().min(1).max(200), overlay: z.string().min(1).max(100) }))
    .min(2)
    .max(5),
  voiceover: z.string().max(500),
  cta: z.string().min(1).max(120),
  rationale: z.string().min(1).max(500),
});

// Only update a variant while its campaign and attempt are still current.
async function transition(
  ref: FirebaseFirestore.DocumentReference,
  states: string[],
  changes: FirebaseFirestore.DocumentData,
  summary: Partial<Result>,
  attempt?: number,
) {
  const parent = ref.parent.parent!;
  return db.runTransaction(async (tx) => {
    const [d, p] = await tx.getAll(ref, parent);
    if (
      !p.exists ||
      p.get('cancelled') ||
      !p.get('results')[ref.id] ||
      !states.includes(d.get('state')) ||
      (attempt && d.get('attempt') !== attempt)
    )
      return false;
    tx.update(ref, changes);
    tx.update(parent, { ['results.' + ref.id]: { ...p.get('results')[ref.id], ...summary } });
    return true;
  });
}

export const vexaViralRender = onDocumentWritten(
  {
    document: 'studioUsers/{uid}/desks/{wid}/viralCampaigns/{campaign}/variants/{variant}',
    region: SCHEDULE_REGION,
    memory: '2GiB',
    timeoutSeconds: 540,
    retry: true,
    concurrency: 1,
    maxInstances: 5,
  },
  async (event) => {
    const row = event.data?.after;
    if (!row?.exists || row.get('state') !== 'queued' || event.data?.before.get('attempt') === row.get('attempt'))
      return;
    const ref = row.ref,
      attempt = row.get('attempt') as number;
    const parent = ref.parent.parent!;
    const lease = await db.runTransaction(async (tx) => {
      const [d, p] = await tx.getAll(ref, parent);
      if (
        !p.exists ||
        p.get('cancelled') ||
        !p.get('results')[ref.id] ||
        d.get('attempt') !== attempt ||
        !['queued', 'rendering'].includes(d.get('state'))
      )
        return false;
      if (d.get('until') > Date.now()) throw new Error('Render is already in progress');
      tx.update(ref, { state: 'rendering', until: Date.now() + 550000 });
      tx.update(parent, { ['results.' + ref.id + '.state']: 'rendering' });
      return true;
    });
    if (!lease) return;
    try {
      await inWorkspace(event.params.wid, async () => {
        const campaign = await parent.get();
        const settings = await getSocialSettings();
        const prompt = {
          brand: brandBlock(),
          reel: campaign.get('url'),
          ownerDescription: campaign.get('brief'),
          sourceCaption: campaign.get('sourceCaption') || null,
          account: row.get('name'),
          platform: row.get('platform'),
          angleIndex: row.get('index'),
          otherDestinations: Object.values(campaign.get('results') as Results).map((r) => r.name),
        };
        const { data } = await generateJson({
          model: settings.textModel,
          what: 'Go Viral reel adaptation',
          system:
            'Write an original 20-second vertical reel using the owner’s description of their posted reel, for this named distribution profile. Use a distinct hook and visual concept for its audience. Avoid copying footage, invented claims or guaranteed results. Include a clear, relevant call to action. JSON keys: hook, frames (2 to 5 objects each with scene and overlay), voiceover, cta, caption and rationale. Keep on-screen lines short.',
          prompt: JSON.stringify(prompt),
        });
        const script = creative.parse(data);
        await assertTextSafe(JSON.stringify(script), 'generated reel script');
        const plan = planReel({
          format: 'reel',
          script: { ...script, hookVariants: [], viralHook: script.rationale },
          captionStyle: settings.captionStyle,
        });
        const postId = 'viral-' + ref.id;
        const media = await underlay({
          postId,
          scenes: plan.beats.map((b) => b.scene),
          orientation: 'portrait',
          footage: true,
          voiceover: script.voiceover,
        });
        try {
          const { bytes, passed } = await renderChecked(plan, {
            localClips: media.clips,
            music: media.music,
            voice: media.voice,
            wordmark: brandName(),
          });
          if (!passed) throw new Error('The safety check did not pass this reel.');
          if (!(await parent.get()).exists) return;
          const file = await storeVideo(postId, bytes);
          const asset: MediaAsset = {
            kind: 'video',
            provider: 'ffmpeg',
            model: null,
            jobId: null,
            storagePath: file.path,
            url: file.url,
            urlExpiresAtMs: file.expiresAtMs,
            durationSec: plan.seconds,
            aspect: '9:16',
            slide: 1,
            alt: script.hook,
          };
          await transition(
            ref,
            ['rendering'],
            { state: 'ready', asset, caption: script.caption, title: script.hook, rationale: script.rationale },
            { state: 'ready', rationale: script.rationale },
            attempt,
          );
        } finally {
          await media.cleanup();
        }
      });
    } catch {
      await transition(ref, ['rendering'], { state: 'failed' }, { state: 'failed' }, attempt);
    }
  },
);

export const vexaViralDesk = accountCall(async (req) => {
  const ctx = requireAuth(req),
    wid = currentWorkspace();
  const admin = isHouse() && ctx.role === 'admin';
  const { after } = asked(z.object({ after: referral.omit({ variant: true }).optional() }), req.data, 'Start again from the top of the list.');
  const wallet = await db.doc('studioUsers/' + ctx.uid).get();
  let q = (admin ? db.collectionGroup('viralCampaigns') : campaigns(ctx.uid, wid)).orderBy('at', 'desc');
  if (after) {
    if (!admin && (after.uid !== ctx.uid || after.wid !== wid))
      throw new HttpsError('permission-denied', 'Choose your own campaign.');
    const cursor = await campaigns(after.uid, after.wid).doc(after.campaign).get();
    if (!cursor.exists) throw new HttpsError('not-found', 'Refresh campaigns.');
    q = q.startAfter(cursor);
  }
  const [docs, targets] = await Promise.all([q.limit(11).get(), destinations()]);
  const rows = docs.docs.slice(0, 10).map((d) => ({
    uid: d.get('uid'),
    wid: d.get('wid'),
    campaign: d.id,
    at: d.get('at'),
    url: d.get('url'),
    brief: d.get('brief'),
    sandbox: d.get('sandbox'),
    cancelled: d.get('cancelled'),
    results: d.get('results'),
  }));
  return {
    admin,
    balance: wallet.get('viralCredits') || 0,
    testBalance: wallet.get('viralTestCredits') || 0,
    targets: targets.length,
    rows,
    more: docs.size > 10,
  };
});

export const vexaViralPreview = accountCall(async (req) => {
  const { uid } = requireAuth(req);
  const { campaign, variant } = asked(z.object({ campaign: key, variant: key }), req.data, 'Choose a campaign and which version to preview.');
  const parent = campaigns(uid, currentWorkspace()).doc(campaign);
  const [p, d] = await db.getAll(parent, parent.collection('variants').doc(variant));
  if (!p.exists || p.get('cancelled') || !p.get('results')[variant] || !d.get('asset'))
    throw new HttpsError('not-found', 'This campaign preview is unavailable.');
  const asset = await refreshAssetUrl(d.get('asset') as MediaAsset);
  return { url: asset.url };
});

export const vexaViralCancel = accountCall(async (req) => {
  const { uid } = requireAuth(req);
  const { campaign } = asked(z.object({ campaign: key }), req.data, 'Choose the campaign to stop.');
  const ref = campaigns(uid, currentWorkspace()).doc(campaign);
  await db.runTransaction(async (tx) => {
    const p = await tx.get(ref);
    if (!p.exists) throw new HttpsError('not-found', 'Choose your campaign.');
    if (p.get('cancelled')) return;
    if (
      Object.values(p.get('results') as Results).some((r) =>
        ['publishing', 'published', 'submitted', 'check network'].includes(r.state),
      )
    )
      throw new HttpsError('failed-precondition', 'Distribution has already started.');
    tx.update(ref, { cancelled: true });
    tx.update(db.doc('studioUsers/' + uid), {
      [p.get('sandbox') ? 'viralTestCredits' : 'viralCredits']: FieldValue.increment(VIRAL_PRICE),
    });
  });
  return { cancelled: true };
});

const choices = z.object({
  privacy: z.string().min(1).max(80),
  allowComment: z.boolean(),
  allowDuet: z.boolean(),
  allowStitch: z.boolean(),
  yourBrand: z.boolean(),
  brandedContent: z.literal(true),
});
export const vexaViralReview = onCall({ invoker: 'public', timeoutSeconds: 540, memory: '1GiB' }, async (req) => {
  const ctx = requireAuth(req);
  if (ctx.role !== 'admin' || ctx.token.ws !== undefined)
    throw new HttpsError('permission-denied', 'The distribution account owner reviews this reel.');
  const v = asked(
    referral.extend({
      action: z.enum(['preview', 'publish', 'retry', 'reset']),
      tiktok: choices.optional(),
      caption: z.string().trim().min(1).max(1800).optional(),
    }),
    req.data,
    'Choose a campaign, a version, and what to do with it.',
  );
  const parent = campaigns(v.uid, v.wid).doc(v.campaign),
    ref = parent.collection('variants').doc(v.variant);
  const [p, d] = await db.getAll(parent, ref);
  if (!p.exists || p.get('cancelled') || !p.get('results')[ref.id] || !d.exists)
    throw new HttpsError('not-found', 'This campaign is closed.');
  if (v.action === 'reset') {
    const state = d.get('state');
    if (state !== 'check network' && !(state === 'publishing' && Date.now() - Number(d.get('startedAt') || 0) > 600000))
      throw new HttpsError('failed-precondition', 'The network is still processing this upload.');
    if (!(await transition(ref, [state], { state: 'ready', checkedBy: ctx.uid }, { state: 'ready' })))
      throw new HttpsError('aborted', 'Refresh the campaign.');
    return { ready: true };
  }
  if (v.action === 'retry') {
    if (
      !(await transition(ref, ['failed'], { state: 'queued', attempt: FieldValue.increment(1) }, { state: 'queued' }))
    )
      throw new HttpsError('failed-precondition', 'This reel is already being processed.');
    return { queued: true };
  }
  if (d.get('state') !== 'ready') throw new HttpsError('failed-precondition', 'This reel is not awaiting approval.');
  const platform = d.get('platform') as Platform;
  const creds = await inWorkspace(HOUSE, () => loadCredentials(platform, d.get('externalId')));
  if (!creds || creds.externalId !== d.get('externalId'))
    throw new HttpsError('failed-precondition', 'Reconnect the original distribution profile.');
  const asset = await refreshAssetUrl(d.get('asset') as MediaAsset);
  if (v.action === 'preview')
    return {
      url: asset.url,
      caption: d.get('caption'),
      rationale: d.get('rationale'),
      creator: platform === 'tiktok' ? await tiktokCreatorInfo(creds) : null,
    };
  if (p.get('sandbox')) throw new HttpsError('failed-precondition', 'Store test credits cover previews only.');
  if (platform === 'tiktok' && !v.tiktok) throw new HttpsError('invalid-argument', 'Choose TikTok posting settings.');
  const caption = v.caption ?? d.get('caption');
  if (
    !(await transition(
      ref,
      ['ready'],
      { state: 'publishing', caption, approvedBy: ctx.uid, startedAt: Date.now() },
      { state: 'publishing' },
    ))
  )
    throw new HttpsError('aborted', 'Refresh the campaign to see the latest status.');
  try {
    const out = await publishTo(platform, creds, {
      format: 'reel',
      media: [asset],
      caption,
      title: d.get('title'),
      tags: [],
      tiktok: v.tiktok,
    });
    const state = platform === 'tiktok' && out.url === 'https://www.tiktok.com/' ? 'submitted' : 'published';
    await transition(
      ref,
      ['publishing'],
      { state, postId: out.id, link: out.url },
      state === 'submitted' ? { state } : { state, link: out.url },
    );
    return { state };
  } catch {
    await transition(ref, ['publishing'], { state: 'check network' }, { state: 'check network' });
    throw new HttpsError(
      'unavailable',
      'The network did not confirm delivery. Check the destination before attempting another post.',
    );
  }
});

export const vexaViralInsights = accountCall(async (req) => {
  const ctx = requireAuth(req);
  const v = asked(referral, req.data, 'Choose your campaign.');
  if (!(isHouse() && ctx.role === 'admin') && (ctx.uid !== v.uid || currentWorkspace() !== v.wid))
    throw new HttpsError('permission-denied', 'Choose your campaign.');
  const ref = campaigns(v.uid, v.wid).doc(v.campaign).collection('variants').doc(v.variant);
  const d = await ref.get();
  if (d.get('platform') === 'tiktok' && d.get('state') === 'submitted') {
    await rateLimit(ctx.uid, 'viralTikTokStatus', 60, 3600);
    const auth = await inWorkspace(HOUSE, () => loadCredentials('tiktok', d.get('externalId')));
    if (!auth || auth.externalId !== d.get('externalId'))
      throw new HttpsError('failed-precondition', 'Reconnect the publishing profile.');
    const outcome = await tiktokDelivery(auth, d.get('postId'));
    await transition(ref, ['submitted'], outcome, outcome);
    return outcome;
  }
  if (d.get('platform') !== 'instagram' || d.get('state') !== 'published')
    throw new HttpsError('failed-precondition', 'Reach is available for confirmed Instagram reels.');
  await rateLimit(ctx.uid, 'viralInsights', 60, 3600);
  const credentials = await inWorkspace(HOUSE, () => loadCredentials('instagram', d.get('externalId')));
  if (!credentials) throw new HttpsError('failed-precondition', 'Reconnect the publishing profile to read insights.');
  const response = await fetch(
    'https://graph.facebook.com/v27.0/' + encodeURIComponent(d.get('postId')) + '/insights?metric=reach',
    { headers: { Authorization: 'Bearer ' + credentials.accessToken }, signal: AbortSignal.timeout(12000) },
  );
  if (!response.ok) throw new HttpsError('unavailable', 'Instagram has not returned reach for this reel.');
  const data = (await response.json()) as { data?: { name: string; values?: { value: number }[] }[] };
  const reach = data.data?.find((m) => m.name === 'reach')?.values?.[0]?.value;
  if (typeof reach !== 'number') throw new HttpsError('unavailable', 'Instagram has not reported reach yet.');
  const measuredAt = Date.now();
  await transition(ref, ['published'], { reach, measuredAt }, { reach, measuredAt });
  return { reach, measuredAt };
});
