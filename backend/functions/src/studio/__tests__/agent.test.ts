import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearFirestore } from '../../travelMate/__tests__/helpers';
import { generateJson } from '../../social/engine';
import { db } from '../../lib/firebase';
import { cleanReply, commentsHere, emptyLibrary, spokenIn, vexaAgentStep } from '../agent';
import { vexaChatHistory } from '../chat';

vi.mock('../../social/engine', async (original) => ({
  ...(await original<typeof import('../../social/engine')>()),
  modelReady: () => true,
  generateJson: vi.fn(),
}));

const page = { url: 'https://www.daraz.pk/', title: 'Daraz', text: '[4] search box "Search in Daraz"' };
const input = { chat: 'chat-0001', turn: 'turn-0001', heard: { ur: 'پاور بینک ڈھونڈو', en: 'power bank dhundo' }, reads: 'hi', steps: [], desk: false, page };
const admin = { uid: 'owner', token: { role: 'admin' } };
const run = (fn: unknown, data: object, auth: object | null) => (fn as { run: (r: unknown) => Promise<unknown> }).run({ data, auth });
const ask = (data: object, auth: object | null = admin) => run(vexaAgentStep, data, auth);
const prompt = () => JSON.parse(vi.mocked(generateJson).mock.lastCall![0].prompt);
const answers = (data: unknown) => vi.mocked(generateJson).mockResolvedValueOnce({ data, sources: [] });

beforeEach(async () => {
  await clearFirestore();
  vi.clearAllMocks();
});

describe('what the browser agent is told to do', () => {
  it('returns the moves, asked of a model that does not spend the reels’ daily quota', async () => {
    answers({ lang: 'ur', heard: 'Power bank dhoondo', say: 'Dhoond rahi hun.', voice: 'ढूंढ रही हूँ।', actions: [{ do: 'type', id: '4', text: 'power bank', enter: true }] });
    expect(await ask(input)).toEqual({
      lang: 'ur',
      heard: 'Power bank dhoondo',
      say: 'Dhoond rahi hun.',
      voice: 'ढूंढ रही हूँ।',
      actions: [{ do: 'type', id: 4, text: 'power bank', enter: true }],
    });
    const sent = vi.mocked(generateJson).mock.lastCall![0];
    expect(sent.model).toMatch(/flash-lite/);
    expect(sent.system).toContain('Devanagari letters');
    expect(sent.live).toBe(true);
    expect(prompt()).toMatchObject({ heard: input.heard, page, desk: null });
  });

  it('refuses a page that is not a page and a stranger, and says so when no model answers', async () => {
    await expect(ask({ ...input, page: { ...page, text: 'x'.repeat(14_001) } })).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(ask(input, null)).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(ask(input, { uid: 'rider', token: {} })).rejects.toMatchObject({ code: 'permission-denied' });
    vi.mocked(generateJson).mockRejectedValueOnce(new Error('429: quota'));
    await expect(ask(input)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('lets talk that was not meant for her pass, and keeps none of it', async () => {
    answers({ lang: 'ur', heard: 'Khana lagao', say: '', actions: [] });
    expect(await ask({ ...input, chat: 'chat-room' })).toMatchObject({ say: '', actions: [] });
    expect(((await run(vexaChatHistory, { sessionId: 'chat-room' }, admin)) as { rows: unknown[] }).rows).toEqual([]);
  });

  it('drops a move it does not know, and every move planned on top of it', () => {
    const { actions } = cleanReply({
      actions: [{ do: 'click', id: 3 }, { do: 'run', code: 'alert(1)' }, { do: 'click', id: 5, final: true }],
    });
    expect(actions).toEqual([{ do: 'click', id: 3 }]);
  });

  it('knows Urdu from English, spoken or typed', () => {
    // The first four are what Chrome's two recognisers really wrote.
    for (const [ur, en, is] of [
      ['دراز کھولو اور دو ہزار روپے سے کم کا پاور بینک ڈھونڈو', 'daraz kholo aur ₹2000 se kam ka Power Bank dhundho', 'Urdu'],
      ['ہاں کر دو', 'han kar do', 'Urdu'],
      ['اوپن ڈ', 'open terrace and find the power bank under 2000 rupees', 'English'],
      ['رپلائی', 'reply to the first comment say thank you and tell them to download the app', 'English'],
      ['', 'Jooton ka naya ad banao Lahore ke liye, 500 rozana, 5 din', 'Urdu'],
      ['', 'login kar do', 'Urdu'],
      ['', 'meri winter shoes wali reel post krdo', 'Urdu'],
      ['', 'دراز کھولو', 'Urdu'],
      ['', 'Naya product: naam "Handmade Leather Wallet", price 2499, description bhi acchi si likh do', 'Urdu'],
      ['', 'Daraz', undefined],
      ['', '', undefined],
    ] as const)
      expect(spokenIn({ ur, en }), en).toBe(is);
  });

  it('never puts Hindi letters on the screen', () => {
    expect(cleanReply({ lang: 'ur', say: 'हो गया' })).toMatchObject({ say: '', voice: 'हो गया' });
  });
});

describe('one Vexa in the browser and on the phone', () => {
  const chats = (data: object) => run(vexaChatHistory, data, admin) as Promise<{ rows: Record<string, unknown>[] }>;

  it('keeps what was said in the phone app’s chats, and knows what was said there', async () => {
    answers({ lang: 'ur', heard: 'Power bank dhoondo', say: 'Daraz khol rahi hun.', actions: [{ do: 'open', url: 'https://www.daraz.pk' }] });
    await ask(input);
    const answer = async () => (await chats({ sessionId: 'chat-0001' })).rows[0].answer;
    answers({ lang: 'ur', heard: 'Power bank dhoondo', say: 'Neeche dekhti hun.', actions: [{ do: 'scroll', to: 'down' }] });
    await ask({ ...input, steps: ['Opened https://www.daraz.pk/'] });
    expect(await answer()).toBe('Daraz khol rahi hun.'); // a move on the way is not kept
    answers({ lang: 'ur', heard: 'Power bank dhoondo', say: 'Teen mil gaye.', actions: [] });
    await ask({ ...input, steps: ['Opened https://www.daraz.pk/', 'Scrolled down'] });
    expect(prompt().talk).toEqual([]); // its own first half is in steps, not in the talk
    expect((await chats({})).rows).toMatchObject([{ id: 'chat-0001', title: 'Power bank dhoondo' }]);
    expect((await chats({ sessionId: 'chat-0001' })).rows).toMatchObject([{ question: 'Power bank dhoondo', answer: 'Teen mil gaye.', sequence: 1 }]);

    await db.doc('studioUsers/owner/desks/velocity/sessions/chat-0001/turns/phone-0001').set({ question: 'Sasta wala?', answer: 'Pehla.', sequence: 2 });
    answers({ lang: 'ur', heard: 'Usay kholo', say: 'Khol rahi hun.', actions: [{ do: 'click', id: 4 }] });
    await ask({ ...input, turn: 'turn-0002' });
    expect(prompt().talk).toEqual([{ user: 'Power bank dhoondo', vexa: 'Teen mil gaye.' }, { user: 'Sasta wala?', vexa: 'Pehla.' }]);
  });

  it('sees the caller’s own desk, and turns a task into that desk’s own callable', async () => {
    const shop = { uid: 'shopkeeper', token: { ws: 'shop1' } };
    await db.doc('workspaces/shop1').set({ ownerUid: 'shopkeeper', plan: 'all', brand: { name: 'Gul Shoes' }, paidUntilMs: Date.now() + 86_400_000, accessUntilMs: Date.now() + 86_400_000 });
    const desk = (path: string, data: object) => db.doc(`workspaces/shop1/${path}`).set(data);
    await Promise.all([
      db.doc('socialPosts/velocity').set({ date: '2026-12-24', format: 'reel', status: 'awaiting_approval', caption: 'Not theirs', targets: ['instagram'] }),
      desk('socialAccounts/instagram', { platform: 'instagram', displayName: 'Gul Shoes', status: 'connected' }),
      desk('socialPosts/p-live', { date: '2026-12-24', format: 'post', status: 'published', caption: 'Out already', targets: ['instagram'] }),
      desk('socialPosts/p-set', { date: '2099-01-01', format: 'reel', status: 'ready', caption: 'New year', targets: ['instagram'] }),
      desk('socialPosts/p-wait', { date: '2020-01-01', format: 'reel', status: 'awaiting_approval', caption: 'Eid shoes', targets: ['instagram', 'facebook'] }),
      desk('socialComments/instagram_9', { platform: 'instagram', commentId: '9', authorName: 'Sana', text: 'Price?', status: 'new', createdAtMs: 5 }),
      desk('socialAds/120001', { name: 'Eid', status: 'ACTIVE', dailyBudget: 500, week: { spend: 900, results: 12 } }),
      desk('adDrafts/d1', { brief: 'Sell shoes', network: 'meta', plan: { headline: 'New shoes', primaryText: 'In stock', objective: 'messages', audience: { cities: ['Lahore'], ageMin: 20, ageMax: 40, genders: 'women', interests: [] }, days: 5 }, budget: 500, currency: 'PKR', atMs: 1 }),
      desk('productHunts/old', { ask: 'toys', category: null, country: 'Pakistan', currency: 'PKR', products: [], atMs: Date.now() - 9 * 86_400_000 }),
    ]);
    answers({
      lang: 'en', heard: 'All of it', say: 'Starting.',
      actions: [
        { do: 'desk', task: 'publish', n: 1 },
        { do: 'desk', task: 'reply', n: 1, text: 'Rs 2,000, Sana.' },
        { do: 'desk', task: 'start_ad', n: 1 },
        { do: 'desk', task: 'pause_ad', n: 1 },
        { do: 'desk', task: 'make', kind: 'reel', text: 'Eid sale' },
        { do: 'desk', task: 'publish', n: 3 },
      ],
    });
    const { actions } = (await ask({ ...input, desk: true }, shop)) as { actions: object[] };
    expect(prompt().business).toContain('Gul Shoes');
    expect(prompt().desk).toContain('1. reel, 2020-01-01, ready, waits for their yes: "Eid shoes" for instagram, facebook');
    expect(prompt().desk).toContain('1. "Eid", running, 500 PKR a day, this week 900 PKR spent, 12 results');
    expect(prompt().desk).toContain('AD ACCOUNT: not ready');
    expect(prompt().desk).toContain('1. "New shoes", for messages, shown to women aged 20–40 in Lahore, 500 PKR a day for 5 days; it says: "In stock"');
    expect(prompt().desk).not.toContain('Not theirs');
    expect(prompt().desk).toContain('Sana on instagram: "Price?"');
    expect(prompt().desk).toContain('PRODUCT HUNT: none this week');
    expect(actions).toEqual([
      expect.objectContaining({ call: 'adminReviewSocialPost', data: expect.objectContaining({ postId: 'p-wait', approve: true, publishNow: true }), ask: true, words: 'Eid shoes' }),
      expect.objectContaining({ call: 'adminReplySocialComment', data: { platform: 'instagram', commentId: '9', text: 'Rs 2,000, Sana.' }, ask: true, words: 'Rs 2,000, Sana.' }),
      expect.objectContaining({ call: 'adminCreateAd', data: expect.objectContaining({ launch: true, source: { kind: 'draft', draftId: 'd1' } }), ask: true, name: 'Start this ad for 500 PKR a day, 5 days' }),
      expect.objectContaining({ call: 'adminAdAction', data: { campaignId: '120001', action: 'pause' }, ask: false }),
      expect.objectContaining({ call: 'adminGenerateSocialPost', data: expect.objectContaining({ format: 'reel', publishWhenDone: false }), ask: false }),
      expect.objectContaining({ call: '', name: '"Out already" is already posted' }),
    ]);

    // A video is open: "the comments" are its own, and the desk's would only be mistaken for them.
    const video = { ...page, url: 'https://www.youtube.com/watch?v=abc' };
    answers({ lang: 'en', heard: 'What do the comments say?', say: 'Scrolling down to them.', actions: [{ do: 'scroll', to: 'down' }] });
    await ask({ ...input, desk: true, page: video, heard: { ur: '', en: 'comments mein log kya keh rahe hain?' } }, shop);
    expect(prompt().desk).not.toContain('Price?');
    expect(prompt().desk).toContain('Eid shoes');
    expect(prompt().remember).toContain('scroll down to them');
    expect(commentsHere(video, { ur: '', en: 'is youtube video ke comments parho' })).toBe('below');
    expect(commentsHere(video, { ur: '', en: 'instagram ke comments ka jawab do' })).toBeNull();
    const profile = { url: 'https://www.instagram.com/gulshoes/', text: '[1] link "Brown shoes"' };
    expect(commentsHere(profile, { ur: '', en: 'comments dikhao' })).toBeNull();
    expect(commentsHere({ ...profile, text: 'Price?\n[2] button "Reply"' }, { ur: '', en: 'pehle comment ka jawab likho' })).toBe('shown');

    // An ad: made for the goal they settled on, and drawn again when they want it different.
    await desk('system/socialAds', { adAccountId: 'act_1', currency: 'PKR', dailyCap: 3000, maxDays: 10 });
    answers({
      lang: 'en', heard: 'Go ahead', say: 'Making it.',
      actions: [
        { do: 'desk', task: 'ad', goal: 'messages', text: 'Winter shoes, Rs 2,499, for women in Lahore', perDay: 500, days: 5 },
        { do: 'desk', task: 'ad', goal: 'sales', text: 'Winter shoes' },
        { do: 'desk', task: 'change_ad', n: 1, text: 'Say that delivery is free', perDay: 700 },
      ],
    });
    const library = 'https://www.facebook.com/ads/library/';
    expect(await ask({ ...input, desk: true, page: { ...page, url: library } }, shop)).toMatchObject({
      actions: [
        { call: 'adminDraftAd', data: { goal: 'messages', dailyBudget: 500, days: 5 }, ask: false },
        { call: 'adminDraftAd', data: { brief: 'Winter shoes', goal: undefined }, ask: false },
        { call: 'adminDraftAd', data: { brief: 'Sell shoes', note: 'Say that delivery is free', replaces: 'd1', dailyBudget: 700, days: 5 }, ask: false },
      ],
    });
    expect(prompt().desk).toContain('AD ACCOUNT: connected; all ads together may spend 3000 PKR a day, one ad runs 10 days at most');
    expect(prompt().remember).toContain('open its whole address');
    expect(emptyLibrary(`${library}?active_status=active&country=PK&q=shoes`)).toBe(false);
    expect(emptyLibrary('https://www.facebook.com/')).toBe(false);

    // A product hunt: started on a word, and told from the desk once it is there.
    answers({ lang: 'en', heard: 'Do a product hunt', say: 'Hunting.', actions: [{ do: 'desk', task: 'hunt', text: 'kitchen things under Rs 2,000' }] });
    expect(await ask({ ...input, desk: true }, shop)).toMatchObject({
      actions: [{ call: 'productHuntSearch', data: { ask: 'kitchen things under Rs 2,000' }, ask: false, name: 'Hunt for products to sell: "kitchen things under Rs 2,000"' }],
      // What they ask for is counted on five hours that start with the first word.
      session: { usedPct: 0, endsAtMs: expect.any(Number) },
    });
    await desk('productHunts/new', {
      ask: 'kitchen things under Rs 2,000', category: null, country: 'Pakistan', currency: 'PKR', atMs: Date.now(),
      products: [
        {
          name: 'Vegetable chopper', signals: { rating: 4.6, reviews: 1200, retail: 1800, cost: 950, sellers: 9 }, score: { score: 78, known: 4 }, risks: ['Blades break'],
          vendors: [{ name: 'Retail shop', url: 'https://shop.example/1', supply: false, city: '' }, { name: 'Boulton Market Traders', url: 'https://supply.example/2', supply: true, city: 'Karachi' }],
        },
        { name: 'Oil sprayer', signals: { rating: null, reviews: null, retail: 900, cost: null, sellers: null }, score: { score: 40, known: 1 }, risks: [], vendors: [] },
      ],
    });
    answers({ lang: 'en', heard: 'What did you find?', say: 'A chopper.', actions: [] });
    await ask({ ...input, desk: true }, shop);
    expect(prompt().desk).toContain('1. "Vegetable chopper", sells for 1800 PKR, costs a seller 950 PKR, 4.6 stars from 1200 ratings, score 78 on 4 of 4 checks, buy from Boulton Market Traders in Karachi: https://supply.example/2, risk: Blades break');
    expect(prompt().desk).toContain('2. "Oil sprayer", sells for 900 PKR, wholesale price not found, score 40 on 1 of 4 checks');

    answers({ lang: 'en', heard: 'Post the new year one', say: 'Posting it.', actions: [{ do: 'desk', task: 'publish', n: 2 }] });
    expect(await ask({ ...input, desk: true }, shop)).toMatchObject({ actions: [{ call: '', name: '"New year" is approved already and goes out on 2099-01-01' }] });
  });
});
