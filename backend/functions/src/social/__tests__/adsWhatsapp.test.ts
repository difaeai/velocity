/**
 * An ad for WhatsApp chats, from the plan agreed with the owner to what Meta is
 * sent, against the emulators with Meta answered here. The shape is the one of
 * Meta's click-to-WhatsApp guide: a wrong field is refused only at launch.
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

import { clearFirestore, db, makeReq } from '../../travelMate/__tests__/helpers';

const KEY = process.env.SOCIAL_TOKEN_KEY;
process.env.SOCIAL_TOKEN_KEY = Buffer.alloc(32, 7).toString('base64');

vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  storeFile: async ({ path }: { path: string }) => ({ url: `https://files.test/${path}`, path, expiresAtMs: 0 }),
  refreshAssetUrl: async (a: unknown) => a,
  downloadAsset: async () => Buffer.from('jpg'),
}));

import { adminCreateAd, adminDraftAd } from '../ads';
import { seal } from '../secrets';

const posts: { path: string; form: Record<string, string> }[] = [];
let page: object;

beforeEach(async () => {
  await clearFirestore();
  posts.length = 0;
  page = { has_whatsapp_number: true, has_whatsapp_business_number: true };
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname !== 'graph.facebook.com') return new Response('{}', { status: 404 });
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, '');
    let body: object = path === '42' ? page : { data: [{ key: '1', name: 'Lahore', type: 'city', country_code: 'PK' }] };
    if (init?.method === 'POST') {
      posts.push({ path, form: Object.fromEntries(new URLSearchParams(String(init.body))) });
      body = path.endsWith('/adimages') ? { images: { a: { hash: 'h1' } } } : { id: `${posts.length}`, success: true };
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  // No website: a shop that sells in its chats needs none for this.
  await db().doc('system/socialAds').set({ adAccountId: 'act_1', currency: 'PKR', pageId: '42', mode: 'ask', dailyCap: 5000, maxDays: 14, link: '' });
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
const sent = (end: string) => posts.find((p) => p.path === `act_1/${end}`)?.form ?? {};

const brief = 'Sell winter shoes in Lahore';
const agreed = {
  name: 'Winter shoes', objective: 'messages', audience: { cities: ['Lahore'], ageMin: 22, ageMax: 40, genders: 'women', interests: [] },
  dailyBudget: 700, days: 6, format: 'image', primaryText: 'Warm shoes, Rs 2,499.', headline: 'Ask for your size', cta: 'LEARN_MORE', lines: ['Cold feet?'], why: 'They ask the price first.',
};

describe('an ad for WhatsApp chats', () => {
  it('draws the very plan that was agreed, and sends Meta a chat ad once it is approved', async () => {
    const drafted = await run(adminDraftAd, { brief, plan: agreed });
    expect(posts).toEqual([]);
    expect(drafted.plan).toMatchObject({ ...agreed, cta: 'WHATSAPP_MESSAGE' });

    const made = await run(adminCreateAd, { brief, plan: drafted.plan, source: { kind: 'draft', draftId: drafted.draftId }, launch: true });
    expect(made).toMatchObject({ launched: true, budget: 700 });
    expect(sent('campaigns').objective).toBe('OUTCOME_ENGAGEMENT');
    expect(sent('adsets')).toMatchObject({ optimization_goal: 'CONVERSATIONS', destination_type: 'WHATSAPP', promoted_object: '{"page_id":"42"}' });
    expect(JSON.parse(sent('adcreatives').object_story_spec).link_data).toMatchObject({
      link: 'https://api.whatsapp.com/send',
      call_to_action: { type: 'WHATSAPP_MESSAGE', value: { app_destination: 'WHATSAPP' } },
    });
    expect(sent('adcreatives')).not.toHaveProperty('url_tags');
    expect((await db().doc(`socialAds/${made.campaignId as string}`).get()).data()).toMatchObject({ objectiveKind: 'messages', status: 'ACTIVE' });
  });

  it('stops before anything is drawn when no number is linked to the Page, and goes on when Meta does not say', async () => {
    page = { has_whatsapp_number: false, has_whatsapp_business_number: false };
    await expect(run(adminDraftAd, { brief, goal: 'messages' })).rejects.toMatchObject({ message: expect.stringContaining('No WhatsApp number is linked') });
    page = {};
    expect((await run(adminDraftAd, { brief, goal: 'messages' })).plan).toMatchObject({ objective: 'messages', cta: 'WHATSAPP_MESSAGE' });
  });

  it('still wants a website for an ad that sends people to one', async () => {
    await expect(run(adminDraftAd, { brief, goal: 'traffic' })).rejects.toMatchObject({ message: expect.stringContaining('where the ads should send people') });
    expect(posts).toEqual([]);
  });
});
