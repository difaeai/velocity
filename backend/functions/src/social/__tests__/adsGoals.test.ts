/**
 * Ads for leads, website sales and app installs: what each needs at Meta before
 * anything is drawn, and what Meta is sent once the owner says yes. Against the
 * emulators, with Meta answered here. The shapes are those of Meta's own guides
 * (lead ads, app ads, and the "Objective Mapping" table): a wrong field is
 * refused only at launch.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Vision and the model judge both call out, and neither is reachable from a
// test. What they refuse is tested in social/__tests__/safety.test.ts.
vi.mock('../safety', async (load) => ({
  ...(await load<typeof import('../safety')>()),
  assertTextSafe: async () => undefined,
  assertSocialPostTextSafe: async () => undefined,
  inspectImage: async () => undefined,
  inspectVideo: async () => undefined,
}));
import type { CallableRequest } from 'firebase-functions/v2/https';

import { dayKey } from '../../analytics';
import { clearFirestore, db, makeReq } from '../../travelMate/__tests__/helpers';

const KEY = process.env.SOCIAL_TOKEN_KEY;
process.env.SOCIAL_TOKEN_KEY = Buffer.alloc(32, 7).toString('base64');

vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  storeFile: async ({ path }: { path: string }) => ({ url: `https://files.test/${path}`, path, expiresAtMs: 0 }),
  refreshAssetUrl: async (a: unknown) => a,
  downloadAsset: async () => Buffer.from('jpg'),
}));
let home = '';
vi.mock('../../sales/site', async (original) => ({
  ...(await original<typeof import('../../sales/site')>()),
  fetchPage: async (url: string) => ({ url, html: home, status: 200 }),
}));

import { deskText, readDesk } from '../../studio/agentDesk';
import { adminCreateAd, adminDraftAd, adminSetAdsSettings, adminSyncAds } from '../ads';
import { formQuestions, privacyLink } from '../adsGoals';
import { seal } from '../secrets';

const PLAY = 'https://play.google.com/store/apps/details?id=com.shop.app';
const posts: { path: string; token: string | null; form: Record<string, string> }[] = [];
/** What Meta answers, by the end of the path that is read. A string is a refusal. */
let meta: Record<string, object | string>;

beforeEach(async () => {
  await clearFirestore();
  posts.length = 0;
  home = '<footer><a href="/shipping">Shipping</a> <a class="x" href="/privacy-policy">Privacy <b>policy</b></a></footer>';
  meta = {
    '42': { access_token: 'page-token', leadgen_tos_accepted: true, has_whatsapp_number: true },
    adspixels: { data: [{ id: '70', last_fired_time: '2026-12-01T10:00:00+0000' }, { id: '71', last_fired_time: '2026-12-20T10:00:00+0000' }] },
    '70/stats': { data: [{ data: [{ value: 'PageView', count: 90 }, { value: 'Purchase', count: 4 }] }] },
    '71/stats': { data: [{ data: [{ value: 'PageView', count: 9 }] }] },
    advertisable_applications: { data: [{ id: '80', name: 'Shop', object_store_urls: { google_play: PLAY }, advertisable_app_events: ['fb_mobile_activate_app'] }] },
  };
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname !== 'graph.facebook.com') return new Response('{}', { status: 404 });
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, '');
    const known = Object.entries(meta).find(([end]) => path === end || path.endsWith(`/${end}`))?.[1];
    let body: object = typeof known === 'string' ? { error: { message: known } } : (known ?? { data: [{ key: '1', name: 'Lahore', type: 'city' }] });
    if (init?.method === 'POST') {
      const form = Object.fromEntries(new URLSearchParams(String(init.body)));
      posts.push({ path, token: form.access_token ?? null, form });
      body = path.endsWith('/adimages') ? { images: { a: { hash: 'h1' } } } : { id: `${900 + posts.length}`, success: true };
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  await db()
    .doc('system/socialAds')
    .set({ adAccountId: 'act_1', currency: 'PKR', pageId: '42', mode: 'ask', dailyCap: 9000, maxDays: 14, link: 'https://shop.test/winter' });
  await db().doc('system/socialAds/secret/credentials').set({ token: seal('meta-token') });
});

// Not after all of them: the next wipe of the database is a fetch too.
afterEach(() => vi.unstubAllGlobals());
afterAll(() => {
  if (KEY === undefined) delete process.env.SOCIAL_TOKEN_KEY;
  else process.env.SOCIAL_TOKEN_KEY = KEY;
});

const run = (fn: { run: (r: CallableRequest<unknown>) => unknown }, data: object) => {
  const req = makeReq(data, 'ads-admin');
  (req.auth as { token: Record<string, unknown> }).token = { uid: 'ads-admin', role: 'admin' };
  return fn.run(req) as Promise<Record<string, unknown>>;
};
const sent = (path: string) => posts.find((p) => p.path === path)?.form ?? {};
const refused = (goal: string, words: string) =>
  expect(run(adminDraftAd, { brief, goal })).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringContaining(words) });

const brief = 'Winter shoes in Lahore';
const plan = (objective: string, more: object = {}) => ({
  name: 'Winter shoes', objective, audience: { cities: ['Lahore'], ageMin: 22, ageMax: 40, genders: 'all', interests: [] },
  dailyBudget: 700, days: 6, format: 'image', primaryText: 'Warm shoes, Rs 2,499.', headline: 'Ask for your size', cta: 'BOOK_TRAVEL', lines: ['Cold feet?'], why: 'Because.', ...more,
});

/** Draft it, see that Meta has heard of nothing, approve it, and return the campaign the desk kept. */
async function drawnAndApproved(agreed: object) {
  const drafted = await run(adminDraftAd, { brief, plan: agreed });
  expect(posts).toEqual([]);
  const made = await run(adminCreateAd, { brief, plan: drafted.plan, source: { kind: 'draft', draftId: drafted.draftId }, launch: true });
  return { drafted, kept: (await db().doc(`socialAds/${made.campaignId as string}`).get()).data()! };
}
const story = () => JSON.parse(sent('act_1/adcreatives').object_story_spec).link_data;

describe('an ad for leads', () => {
  it('makes the form as the Page, with the privacy policy found on the website, and opens it from the ad', async () => {
    const { drafted, kept } = await drawnAndApproved(plan('leads', { ask: ['City', 'Which size do you wear?'] }));
    expect(drafted.plan).toMatchObject({ cta: 'SIGN_UP', ask: ['City', 'Which size do you wear?'] });

    const form = posts.find((p) => p.path === '42/leadgen_forms')!;
    expect(form.token).toBe('page-token');
    expect(JSON.parse(form.form.questions)).toEqual([
      { type: 'FULL_NAME', key: 'full_name' },
      { type: 'PHONE', key: 'phone_number' },
      { type: 'CITY', key: 'city' },
      { type: 'CUSTOM', key: 'question_2', label: 'Which size do you wear?' },
    ]);
    expect(JSON.parse(form.form.privacy_policy).url).toBe('https://shop.test/privacy-policy');
    expect(sent('act_1/campaigns').objective).toBe('OUTCOME_LEADS');
    expect(sent('act_1/adsets')).toMatchObject({ optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD', promoted_object: '{"page_id":"42"}' });
    expect(story()).toMatchObject({ link: 'https://fb.me/', call_to_action: { type: 'SIGN_UP', value: { lead_gen_form_id: kept.leadFormId } } });
    expect(sent('act_1/adcreatives')).not.toHaveProperty('url_tags');
    expect(kept).toMatchObject({ objectiveKind: 'leads', leadFormId: expect.stringMatching(/^\d+$/) });
  });

  it('says what is missing before anything is drawn', async () => {
    meta['42'] = { access_token: 'page-token', leadgen_tos_accepted: false };
    await refused('leads', 'https://www.facebook.com/legal/leadgen/tos');
    meta['42'] = { leadgen_tos_accepted: true };
    await refused('leads', 'Connect the ad account again');
    meta['42'] = { access_token: 'page-token', leadgen_tos_accepted: true };
    home = '<a href="/about">About</a>';
    await refused('leads', 'privacy policy');
    await run(adminSetAdsSettings, { privacyUrl: 'https://shop.test/our-privacy' });
    expect((await run(adminDraftAd, { brief, goal: 'leads' })).plan).toMatchObject({ objective: 'leads', ask: [] });
    expect(posts).toEqual([]);
  });
});

describe('an ad for website sales', () => {
  it('is bought for the purchases of the pixel that reports them', async () => {
    const { drafted, kept } = await drawnAndApproved(plan('sales', { cta: 'SHOP_NOW' }));
    expect(drafted.plan).toMatchObject({ cta: 'SHOP_NOW' });
    expect(sent('act_1/campaigns').objective).toBe('OUTCOME_SALES');
    expect(sent('act_1/adsets')).toMatchObject({ optimization_goal: 'OFFSITE_CONVERSIONS', promoted_object: '{"pixel_id":"70","custom_event_type":"PURCHASE"}' });
    expect(sent('act_1/adsets')).not.toHaveProperty('destination_type');
    expect(story()).toMatchObject({ link: 'https://shop.test/winter', call_to_action: { type: 'SHOP_NOW' } });
    expect(sent('act_1/adcreatives')).toHaveProperty('url_tags');
    expect(kept.objectiveKind).toBe('sales');
  });

  it('is refused with no pixel, or one that saw no purchase, and left to Meta when it does not tell', async () => {
    meta['70/stats'] = meta['71/stats'];
    await refused('sales', 'one test order');
    meta['70/stats'] = 'Permissions error';
    expect((await run(adminDraftAd, { brief, goal: 'sales' })).plan).toMatchObject({ objective: 'sales', cta: 'SHOP_NOW' });
    meta.adspixels = { data: [] };
    await refused('sales', 'no Meta pixel');
    meta.adspixels = 'Try later.';
    await refused('sales', 'Try later.');
    await db().doc('system/socialAds').update({ link: 'https://wa.me/923001234567' });
    await refused('sales', 'counted on your website');
  });
});

describe('an ad for app installs', () => {
  it('opens the Google Play listing on Android phones and is bought for installs', async () => {
    const { kept } = await drawnAndApproved(plan('installs'));
    expect(sent('act_1/campaigns').objective).toBe('OUTCOME_APP_PROMOTION');
    expect(sent('act_1/adsets').optimization_goal).toBe('APP_INSTALLS');
    expect(JSON.parse(sent('act_1/adsets').promoted_object)).toEqual({ application_id: '80', object_store_url: PLAY });
    expect(JSON.parse(sent('act_1/adsets').targeting)).toMatchObject({ user_os: ['Android'], device_platforms: ['mobile'] });
    expect(story()).toMatchObject({ link: PLAY, call_to_action: { type: 'INSTALL_MOBILE_APP', value: { link: PLAY } } });
    expect(kept).toMatchObject({ objectiveKind: 'installs', storeUrl: PLAY });
  });

  it('is bought and judged by taps when the app reports no installs, and the owner is told', async () => {
    meta.advertisable_applications = { data: [{ id: '80', object_store_urls: { google_play: PLAY } }] };
    const { drafted, kept } = await drawnAndApproved(plan('installs'));
    expect(sent('act_1/adsets').optimization_goal).toBe('LINK_CLICKS');
    expect(kept).toMatchObject({ objectiveKind: 'traffic', forecast: { label: 'link clicks' }, budgetNote: expect.stringContaining('counts taps') });
    expect(drafted.plan).toMatchObject({ objective: 'installs' });
  });

  it('needs the app the owner means, on Google Play', async () => {
    const other = { id: '81', name: 'Other', object_store_urls: { google_play: PLAY.replace('shop', 'other') } };
    const { data } = meta.advertisable_applications as { data: object[] };
    meta.advertisable_applications = { data: [...data, other] };
    await refused('installs', 'more than one app (Shop, Other)');
    await db().doc('system/socialAds').update({ link: PLAY });
    expect((await run(adminDraftAd, { brief, goal: 'installs' })).plan).toMatchObject({ cta: 'INSTALL_MOBILE_APP' });
    await refused('traffic', 'choose app installs');
    meta.advertisable_applications = { data: [other] };
    await refused('installs', 'does not know your app');
    await db().doc('system/socialAds').update({ link: 'https://apps.apple.com/pk/app/shop/id1' });
    await refused('installs', 'Android apps on Google Play only');
  });
});

describe('the ad the desk proposes by itself', () => {
  it('is drawn from the month’s plan, also when a post did well: money behind a live post is refused', async () => {
    Object.assign(meta, { 'act_1/campaigns': { data: [] }, 'act_1/insights': { data: [] }, 'act_1/ads': { data: [] } });
    const now = Date.now();
    await db().doc('socialInsights/latest').set({ best: [{ mediaId: '17900000000000001', multiple: 2.4, postedAtMs: now - 86_400_000, hook: 'Eid sale' }] });
    await db().doc(`socialPlans/${dayKey(now).slice(0, 7)}`).set({ ads: ['Winter shoes for students'] });
    await run(adminSyncAds, {});
    expect((await db().doc('system/socialAds').get()).get('lastSyncStatus')).toContain('Drew a campaign from this month');
    expect((await db().collection('adDrafts').get()).docs.map((d) => d.get('brief'))).toEqual([expect.stringContaining('Winter shoes for students')]);
    expect(posts).toEqual([]);
  });
});

describe('which goals can run', () => {
  it('is read with the account, and told to Vexa before an ad is talked over', async () => {
    Object.assign(meta, { 'act_1/campaigns': { data: [] }, 'act_1/insights': { data: [] }, 'act_1/ads': { data: [] } });
    meta['42'] = { access_token: 'page-token', leadgen_tos_accepted: false, has_whatsapp_number: true };
    meta.advertisable_applications = 'Not now.';
    await db().doc('system/socialAds').update({ goals: { installs: null } });
    await run(adminSyncAds, {});
    // Meta did not answer about the app, so nothing is claimed about installs.
    expect((await db().doc('system/socialAds').get()).get('goals')).toEqual({ messages: null, sales: null, leads: expect.stringContaining('terms') });
    const told = deskText(await readDesk(), true).split('\n').find((l) => l.startsWith('- leads:'));
    expect(told).toContain('https://www.facebook.com/legal/leadgen/tos');
  });
});

describe('the lead form’s parts', () => {
  it('asks nothing twice', () => {
    expect(formQuestions(['Email', 'Your email?', 'What is your budget?']).map((q) => q.key)).toEqual(['full_name', 'phone_number', 'email', 'question_3']);
  });
  it('finds the privacy page only behind a web address', () => {
    expect(privacyLink('<a href="mailto:privacy@shop.test">Privacy</a><a href="https://cdn.test/privacy.html">Terms</a>', 'https://shop.test')).toBe('https://cdn.test/privacy.html');
    expect(privacyLink('<a href="javascript:void(0)">Privacy</a>', 'https://shop.test')).toBeNull();
    // A broken page of links that never close is given up on, not read for ever.
    expect(privacyLink('<a href="x">'.repeat(100_000), 'https://shop.test')).toBeNull();
  });
});
