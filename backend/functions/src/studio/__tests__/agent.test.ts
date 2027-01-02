import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearFirestore } from '../../travelMate/__tests__/helpers';
import { generateJson } from '../../social/engine';
import { seal } from '../../social/secrets';
import { inWords } from '../../analytics';
import { db } from '../../lib/firebase';
import { cleanReply, commentsHere, emptyLibrary, spokenIn, strays, vexaAgentStep } from '../agent';
import { closedFor, withoutBudget } from '../agentDesk';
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

it('takes what they pay for an ad out of its words, and nothing else', () => {
  expect(withoutBudget('Easy daily commutes starting at Rs 500 a day. WhatsApp us!', 500)).toBe('Easy daily commutes. WhatsApp us!');
  expect(withoutBudget('Shoes, 1,500 rupees per day, for women', 1500)).toBe('Shoes, for women');
  for (const keep of ['A car for Rs 2,500 a day', 'Rs 500 off on every ride', 'A ride for Rs 500']) expect(withoutBudget(keep, 500)).toBe(keep);
  expect(withoutBudget('A car for Rs 500 a day')).toBe('A car for Rs 500 a day');
});

it('knows the sentence that asks for something closed from the one that only sounds like it', () => {
  const tube = ' https://www.youtube.com/watch?v=abc';
  const reel = ' https://www.instagram.com/reel/Dg9/';
  for (const [told, sentences] of Object.entries({
    "made like somebody else's video": ['Is video jaisi ek reel banao' + tube, 'Aisi hi mere liye bana do' + reel, 'Copy this video for my shop' + tube, 'Is tarah ki video chahiye: https://youtu.be/abc', 'اس ویڈیو جیسی ایک ریل بناؤ' + tube],
    'Boosting a post that is already out': ['Meri sab se achi post ko boost kar do', 'Boost this post', 'Boost it' + reel, 'Can you boost my best Instagram post for 500 rupees a day?', 'is post ko promote karo', 'پوسٹ بوسٹ کر دو'],
    'Posting a finished video file': ['Meri apni banayi hui video Instagram par post kar do', 'I have a video on my computer, put it on my page', 'meri gallery se video laga do', 'upload my video to instagram', 'میرے موبائل میں ویڈیو ہے وہ پوسٹ کر دو'],
  }))
    for (const said of sentences) expect([said, closedFor(said)]).toEqual([said, expect.stringMatching(new RegExp(`^[^.]*${told}[^.]* is closed for now`))]);
  // Not closed, and the live model turned many of these down when the words above stood beside them. To learn from a video first and
  // then make a reel is open too: the lesson is kept, and the reel after it carries no `reference`, which is all the server refuses.
  for (const said of [
    'Is video se seekho' + tube, 'Is video se seekho, phir isi tarah ki reel banao' + tube, 'Isi tarah ka ek acha comment likho is video par' + tube, 'Is video jaisi aur videos dhoondo' + tube, 'Like this video' + tube, 'Is jaisi chahiye, same size https://shop.pk/shorts/p/12', 'Sana ko bhi aisa hi jawab bana do https://www.instagram.com/direct/inbox/',
    'Meri pichli reel jaisi ek aur reel banao', 'Meri lamp ki dukan ke liye ek reel banao: naye saal ki sale, 20% off', 'Khud banaye hue achar ki ek reel banao', 'meri winter shoes wali reel post krdo', 'Reel banao, us mein mera phone number likh do',
    'Boost my sales, what should I do first?', 'Mere ad ka budget boost kar do', 'Write a post: Boost your energy with our new juice', 'Promote my new lamps with 500 a day', 'Vexa Booster kholo',
  ])
    expect([said, closedFor(said)]).toEqual([said, '']);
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

  it('does not promise a customer what nobody said', async () => {
    const chatPage = { url: 'https://web.whatsapp.com/', title: 'WhatsApp', text: 'Hina: Multan bhejte hain?\n[5] text box "Type a message" = ""' };
    const write = { lang: 'en', heard: 'Answer her', say: 'I tell Hina yes.', actions: [{ do: 'type', id: 5, name: 'Type a message', text: 'Yes, in 3 days.' }] };
    const she = { ...input, heard: { ur: '', en: 'Answer her' }, lang: 'en' as const, chat: 'chat-promise', page: chatPage };
    answers(write);
    answers({ made_up: ['delivers to Multan'], say: 'Hina asks about Multan. Do you deliver there?', voice: 'x' });
    expect(await ask({ ...she, turn: 'turn-pro1' })).toMatchObject({ say: 'Hina asks about Multan. Do you deliver there?', voice: '', actions: [] });
    expect(prompt().message).toBe('Yes, in 3 days.');
    // They said it now, and it goes. Without a second look it goes as well: every message waits for their yes.
    answers(write);
    answers({ made_up: [], say: '', voice: '' });
    expect(await ask({ ...she, turn: 'turn-pro2', heard: { ur: '', en: 'Yes, in 3 days' } })).toMatchObject({ actions: write.actions });
    expect(prompt().owner).toEqual([{ user: 'Answer her', vexa: 'Hina asks about Multan. Do you deliver there?' }, { user: 'Yes, in 3 days' }]);
    answers(write);
    vi.mocked(generateJson).mockRejectedValueOnce(new Error('429: quota'));
    expect(await ask({ ...she, turn: 'turn-pro3' })).toMatchObject({ actions: write.actions });
    // Anywhere else words are only words.
    vi.clearAllMocks();
    answers(write);
    await ask({ ...she, turn: 'turn-pro4', page });
    expect(generateJson).toHaveBeenCalledTimes(1);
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

  it('answers in the language they chose, whatever they say it in', async () => {
    const how = { ...input, heard: { ur: 'ہاؤ آر یو', en: 'how are you doing today' } };
    answers({ lang: 'en', heard: 'How are you?', say: 'Main theek hun.', voice: 'میں ٹھیک ہوں۔', actions: [] });
    expect(await ask({ ...how, lang: 'ur' })).toMatchObject({ lang: 'ur', voice: 'میں ٹھیک ہوں۔' });
    expect(prompt().spoken).toBe('Urdu');
    expect(prompt().remember).toMatch(/^They chose Urdu.*how you understood the whole job/);
    // Answered in the other one all the same: she says it again, and an answer is better than none.
    answers({ lang: 'en', heard: 'How are you?', say: 'I am doing very well today.', actions: [] });
    answers({ lang: 'ur', heard: 'How are you?', say: 'Main bilkul theek hun aur aap?', voice: 'ٹھیک', actions: [] });
    expect(await ask({ ...how, lang: 'ur' })).toMatchObject({ say: 'Main bilkul theek hun aur aap?' });
    expect(prompt().remember).toMatch(/^You have just answered in English/);
    answers({ lang: 'en', heard: 'How are you?', say: 'I am doing very well today.', actions: [] });
    vi.mocked(generateJson).mockRejectedValueOnce(new Error('429: quota'));
    expect(await ask({ ...how, lang: 'ur' })).toMatchObject({ say: 'I am doing very well today.' });
    expect(strays({ say: 'Writing to Sana: Ji haan, size 38 hai.', actions: [{ do: 'type', id: 5, text: 'Ji haan, size 38 hai.' }] }, 'en')).toBe(false);
    expect(strays({ say: 'Aap ke do order hain.' }, 'en')).toBe(true);
    answers({ lang: 'ur', heard: 'How are you?', say: 'I am well.', voice: 'x', actions: [] });
    expect(await ask({ ...how, lang: 'en', steps: ['Waited'] })).toMatchObject({ lang: 'en', voice: '' });
    expect(prompt().remember).not.toMatch(/how you understood/);
    // On WhatsApp the live model promised goods that nobody had said were there.
    expect(prompt().remember).not.toMatch(/in stock/);
    answers({ lang: 'en', heard: 'Answer them', say: 'Is size 38 in stock?', actions: [] });
    await ask({ ...how, page: { ...input.page, url: 'https://web.whatsapp.com/' } });
    expect(prompt().remember).toMatch(/in stock.*ask them first/);
    // What the server refuses is said beside the sentence that asks for it, and only there.
    expect(prompt().remember).not.toMatch(/closed for now/);
    answers({ lang: 'en', heard: 'Make one like this', say: 'That is closed for now. Shall my team learn from it?', actions: [] });
    await ask({ ...how, heard: { ur: '', en: 'make one like this' }, page: { ...input.page, url: 'https://www.youtube.com/watch?v=abc' } });
    expect(prompt().remember).toMatch(/^A reel or post made like somebody else's video is closed for now.*actions \[\]\. Begin/);
    // An older extension sends none.
    answers({ lang: 'en', heard: 'How are you?', say: 'I am well.', actions: [] });
    expect(await ask(how)).toMatchObject({ lang: 'en' });
    expect([prompt().spoken, prompt().remember.startsWith('Begin')]).toEqual(['English', true]);
  });

  it('leaves out the press that would send words whose box a button has yet to open', () => {
    const click = (id: number, more = {}) => ({ do: 'click', id, ...more });
    const type = (id: number) => ({ do: 'type', id, text: 'Thank you' });
    expect(cleanReply({ actions: [click(8), type(8), click(9, { final: true })] }).actions).toHaveLength(2);
    expect(cleanReply({ actions: [type(51), type(52), click(60, { final: true })] }).actions).toHaveLength(3);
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
    expect(await answer()).toBe('Daraz khol rahi hun.'); // what she says on the way is not kept, what she did is
    expect((await chats({ sessionId: 'chat-0001' })).rows[0].did).toEqual(['Opened https://www.daraz.pk/']);
    answers({ lang: 'ur', heard: 'Power bank dhoondo', say: 'Teen mil gaye.', actions: [] });
    await ask({ ...input, steps: ['Opened https://www.daraz.pk/', 'Scrolled down'] });
    expect(prompt().talk).toEqual([]); // its own first half is in steps, not in the talk
    expect((await chats({})).rows).toMatchObject([{ id: 'chat-0001', title: 'Power bank dhoondo' }]);
    expect((await chats({ sessionId: 'chat-0001' })).rows).toMatchObject([{ question: 'Power bank dhoondo', answer: 'Teen mil gaye.', sequence: 1, did: ['Opened https://www.daraz.pk/'] }]);

    await db.doc('studioUsers/owner/desks/velocity/sessions/chat-0001/turns/phone-0001').set({ question: 'Sasta wala?', answer: 'Pehla.', sequence: 2 });
    answers({ lang: 'ur', heard: 'Usay kholo', say: 'Khol rahi hun.', actions: [{ do: 'click', id: 4 }] });
    await ask({ ...input, turn: 'turn-0002' });
    expect(prompt().talk).toEqual([{ user: 'Power bank dhoondo', vexa: 'Teen mil gaye.' }, { user: 'Sasta wala?', vexa: 'Pehla.' }]);
  });

  it('keeps in every chat what was done there, names it after that, and knows it in the next one', async () => {
    const say = async (more: object, reply: object) => {
      answers({ lang: 'en', say: 'Good.', actions: [], ...reply });
      await ask({ ...input, lang: 'en', heard: { ur: '', en: '' }, ...more });
    };
    await say({ turn: 'turn-hello', heard: { ur: '', en: 'how are you??' } }, { heard: 'How are you?' });
    expect((await chats({})).rows).toMatchObject([{ title: 'How are you?', jobs: [] }]);
    const order = { turn: 'turn-order', heard: { ur: '', en: 'take an order for Hina' } };
    await say(order, { heard: 'Take an order for Hina', say: 'I take it.', actions: [{ do: 'scroll', to: 'down' }] });
    const steps = ['Pressed link "Add new order"', 'Scrolled down', 'You said "Done" but made no move', 'Started: Watch the video X. It goes on by itself, and you will be told when it ends'];
    // They stopped her: no model is asked any more.
    vi.mocked(generateJson).mockClear();
    await ask({ ...input, ...order, steps: [...steps, 'Stopped'], over: true });
    expect(generateJson).not.toHaveBeenCalled();
    const kept = async () => (await chats({ sessionId: 'chat-0001' })).rows[0];
    expect(await kept()).toMatchObject({ question: 'Take an order for Hina', answer: 'I take it.', did: ['Pressed link "Add new order"', 'Started: Watch the video X', 'Stopped'] });
    expect((await chats({})).rows).toMatchObject([{ title: 'Take an order for Hina', jobs: ['Take an order for Hina'] }]);
    // Later the work she left running is done. It belongs to what they had asked for.
    await say({ turn: 'turn-order', steps: ['Done: Watch the video X. {"studied":1}'] }, { say: 'I learned from the video.' });
    expect(prompt().talk.at(-1).user).toBe('Take an order for Hina');
    expect(await kept()).toMatchObject({ sequence: 2, answer: 'I learned from the video.', did: expect.arrayContaining(['Stopped', 'Done: Watch the video X']) });
    // What she did before they cut in stands with what they asked then.
    await say({ turn: 'turn-price', heard: { ur: '', en: 'and the price?' }, steps: ['Pressed button "Create"', 'They cut in while you were at "take an order"', 'Opened https://shop.example/'] }, { heard: 'And the price?' });
    expect(await kept()).toMatchObject({ question: 'And the price?', did: ['Opened https://shop.example/'] });
    // What they wanted when they cut in, and stopped before she had an answer to it.
    await ask({ ...input, turn: 'turn-stops', heard: { ur: '', en: 'open the last order' }, steps: ['They cut in while you were at "the price"', 'Pressed link "#1043"', 'Stopped'], over: true });
    expect(await kept()).toMatchObject({ question: 'open the last order', answer: 'Stopped.', did: ['Pressed link "#1043"', 'Stopped'] });
    await say({ chat: 'chat-0002', turn: 'turn-asks', desk: true, heard: { ur: '', en: 'what did you do yesterday?' } }, { heard: 'What did you do yesterday?' });
    expect(prompt().chats).toMatchObject([{ jobs: ['Take an order for Hina', 'And the price?', 'open the last order'] }]);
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
      desk('socialPosts/p-wait', { date: '2020-01-01', format: 'reel', status: 'awaiting_approval', caption: 'Eid shoes', captions: { facebook: 'Eid shoes, now in store' }, targets: ['instagram', 'facebook'] }),
      desk('socialComments/instagram_9', { platform: 'instagram', commentId: '9', authorName: 'Sana', text: 'Price?', status: 'new', createdAtMs: 5 }),
      desk('socialInsights/latest', { date: '2026-12-24', sampled: 9, medianReach: 174, best: [{ hook: 'Eid sale', postedAtMs: Date.UTC(2026, 11, 23, 12), reach: 6098, sends: 303, saves: 48, likes: 71, comments: 6 }], worst: [{ hook: 'Old stock', postedAtMs: Date.UTC(2026, 11, 20, 12), reach: 12, sends: 0, saves: 0, likes: 1, comments: 0 }] }),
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
    expect(prompt().desk).toContain('one usually reaches 174 people:\n- "Eid sale", posted 2026-12-23: reached 6098, sent on 303 times, saved 48 times, 71 likes, 6 comments');
    // Asked for the weakest, she had only the best to choose from.
    expect(prompt().desk).toContain('THE WEAKEST of those 9, weakest first:\n- "Old stock", posted 2026-12-20: reached 12,');
    // "When does the next one go out?" needs its hour, and today.
    expect(prompt().desk).toMatch(/reel, 2099-01-01, approved, goes out Thursday,? 1 January 2099,? (at )?10:00: "New year"/);
    expect([0, 60_000].map((ago) => inWords(Date.now() - ago))).toContain(prompt().today);
    expect(prompt().desk).toContain('1. "New shoes", for messages, shown to women aged 20–40 in Lahore, 500 PKR a day for 5 days; it says: "In stock"');
    expect(prompt().desk).not.toContain('Not theirs');
    expect(prompt().desk).toContain('Sana on instagram: "Price?"');
    expect(prompt().desk).toContain('PRODUCT HUNT: none this week');
    expect(actions).toEqual([
      expect.objectContaining({ call: 'adminReviewSocialPost', data: expect.objectContaining({ postId: 'p-wait', approve: true, publishNow: true }), ask: true, words: 'instagram: Eid shoes\n\nfacebook: Eid shoes, now in store' }),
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
    expect(prompt().remember).not.toContain('never ask which');
    answers({ lang: 'ur', heard: 'Post 1 ki tasveer badal do', say: 'Badalwa rahi hun.', actions: [] });
    await ask({ ...input, desk: true, heard: { ur: 'پوسٹ 1 کی تصویر بدل دو', en: 'post 1 ki tasveer badal do' } }, shop);
    expect(prompt().remember).toContain('never ask which');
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
        { do: 'desk', task: 'ad', goal: 'messages', text: 'Winter shoes, Rs 2,499, for women in Lahore, starting at Rs 500 a day. Write to us!', perDay: 500, days: 5 },
        { do: 'desk', task: 'ad', goal: 'calls', text: 'Winter shoes' },
        { do: 'desk', task: 'change_ad', n: 1, text: 'Say that delivery is free', perDay: 700 },
      ],
    });
    const library = 'https://www.facebook.com/ads/library/';
    expect(await ask({ ...input, desk: true, page: { ...page, url: library } }, shop)).toMatchObject({
      actions: [
        // What they pay for the ad is no price in it.
        { call: 'adminDraftAd', data: { brief: 'Winter shoes, Rs 2,499, for women in Lahore. Write to us!', goal: 'messages', dailyBudget: 500, days: 5 }, ask: false },
        { call: 'adminDraftAd', data: { brief: 'Winter shoes' }, ask: false },
        { call: 'adminDraftAd', data: { brief: 'Sell shoes', note: 'Say that delivery is free', replaces: 'd1', dailyBudget: 700, days: 5 }, ask: false },
      ],
    });
    expect(prompt().desk).toContain('AD ACCOUNT: connected; all ads together may spend 3000 PKR a day, one ad runs 10 days at most');
    expect(prompt().remember).toContain('open its whole address');
    expect(emptyLibrary(`${library}?active_status=active&country=PK&q=shoes`)).toBe(false);
    expect(emptyLibrary('https://www.facebook.com/')).toBe(false);

    // What they did not say is not in the call at all: as a null it was refused ("Say what the ad should do.").
    answers({ lang: 'en', heard: 'Do it', say: 'On it.', actions: [{ do: 'desk', task: 'ad', text: 'Winter shoes' }, { do: 'desk', task: 'test_ad', text: 'Winter shoes in Lahore' }, { do: 'desk', task: 'hunt', text: 'toys' }] });
    const short = (await ask({ ...input, desk: true }, shop)) as { actions: { data: object }[] };
    expect(short.actions.map((a) => Object.keys(a.data))).toEqual([['brief'], ['brief'], ['ask']]);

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

    // "Delete it" never posts it, whatever the model writes.
    const posted = { lang: 'ur', heard: '', say: 'Pehli post delete kar rahi hun.', actions: [{ do: 'desk', task: 'publish', n: 1 }] };
    for (const [ur, en, call] of [
      ['پہلی پوسٹ ڈیلیٹ کر دو', 'pehli post delete kar do', ''],
      ['پہلی پوسٹ ہٹا دو', 'pehli post hata do', ''],
      ['', 'pehli post mein qeemat bhi likh do', ''],
      ['', 'delete the first post', ''],
      ['پہلی پوسٹ لگا دو', 'pehli post laga do', 'adminReviewSocialPost'],
      ['', 'pehli post kar do', 'adminReviewSocialPost'],
      ['', 'jo caption likha hai us ke saath post kar do', 'adminReviewSocialPost'],
      ['ہاں', 'haan', 'adminReviewSocialPost'],
    ]) {
      answers(posted);
      expect(await ask({ ...input, desk: true, heard: { ur, en } }, shop)).toMatchObject({ actions: [{ call }] });
    }

    answers({ lang: 'en', heard: 'Post the new year one', say: 'Posting it.', actions: [{ do: 'desk', task: 'publish', n: 2 }] });
    expect(await ask({ ...input, desk: true }, shop)).toMatchObject({ actions: [{ call: '', name: '"New year" is approved already and goes out on 2099-01-01' }] });
  });

  it('does in the browser what the phone app’s other screens do', async () => {
    const shop = { uid: 'teacher', token: { ws: 'shop2' } };
    const ends = Date.now() + 86_400_000;
    await db.doc('workspaces/shop2').set({ ownerUid: 'teacher', plan: 'all', brand: { name: 'Gul Shoes' }, paidUntilMs: ends, accessUntilMs: ends });
    const desk = (path: string, data: object) => db.doc(`workspaces/shop2/${path}`).set(data);
    const video = { ...page, url: 'https://www.youtube.com/watch?v=abc12345678&t=9s' };
    const answer = async (actions: object[], on: object = video) => {
      answers({ lang: 'en', heard: 'Do it', say: 'Doing it.', actions: actions.map((a) => ({ do: 'desk', ...a })) });
      return ((await ask({ ...input, desk: true, page: on }, shop)) as { actions: { call: string; data: object; ask: boolean; name: string; words: string }[] }).actions;
    };

    // Nothing there yet: it says so, and what cannot be done is not tried.
    expect((await answer([{ task: 'send_lead', n: 1 }, { task: 'ad_ideas', n: 1 }, { task: 'delete', n: 1 }, { task: 'drop_rule', n: 1 }])).map((a) => a.call)).toEqual(['', '', '', '']);
    expect(prompt().desk).toContain('RULES for the team: none');
    expect(prompt().desk).toContain('makes posts only when asked; what it made waits for their yes');
    expect(prompt().desk).toContain('no mailbox is connected');
    expect(prompt().desk).not.toMatch(/LEARNED|AD TEST|AD IDEAS|PEOPLE for/);

    const lead = { website: null, title: '', description: '', signals: [], sentAtMs: null };
    await Promise.all([
      desk('system/socialAutomation', { crewInstructions: 'Be warm\n\nNever say cheap', enabled: true, autoPublish: false, dailyStory: true }),
      desk('socialPosts/p1', { date: '2026-12-20', format: 'reel', status: 'published', caption: 'Eid shoes', targets: ['instagram'] }),
      desk('socialAds/120001', { name: 'Eid', status: 'ACTIVE', dailyBudget: 500 }),
      desk(`salesLeads/${'a'.repeat(20)}`, { ...lead, name: 'Iron Gym', email: 'iron@gym.example', status: 'drafted', draft: { subject: 'Shoes for your trainers', body: 'We make them in Lahore.' } }),
      desk(`salesLeads/${'b'.repeat(20)}`, { ...lead, name: 'Run Club', email: 'run@club.example', status: 'replied', draft: { subject: 'Old', body: 'Old' }, reply: { atMs: 1, text: 'What is the price?', messageId: 'm', intent: 'question' }, replyDraft: { subject: 'Re: Shoes', body: 'Rs 2,499 a pair.' } }),
      desk(`salesLeads/${'c'.repeat(20)}`, { ...lead, name: 'Answered', email: 'a@b.example', status: 'replied', draft: null, replyDraft: { subject: 'x', body: 'y' }, answeredAtMs: 5 }),
      desk('viralReels/abc12345678', { atMs: Date.now(), url: 'https://www.youtube.com/watch?v=abc12345678', read: { summary: 'A cobbler at work', hook: 'A hammer hits the sole', whyItWorks: ['You want to see it finished'], ourVersion: 'Our own workshop in 20 seconds' } }),
      desk('researchTests/t1', { atMs: Date.now(), brief: 'Winter shoes in Lahore', currency: 'PKR', pretest: { score: 0.45, verdict: 'adjust', objections: ['No price in it'] }, forecast: { spend: 2500, results: [20, 45], label: 'conversations' } }),
      desk('adCampaignIdeas/120001', { atMs: Date.now(), campaignName: 'Eid', ideas: [{ title: 'Two pairs', hook: 'Buy one for your brother', format: 'video', audience: 'men in Lahore' }] }),
      desk('boosterSearches/s1', { atMs: Date.now(), ask: 'a packaging supplier in Lahore', hits: [{ person: { name: 'Bilal', title: 'Owner', company: 'Box House', url: 'https://box.example' }, warmth: 'web', opener: 'Do you make shoe boxes?' }] }),
    ]);

    // Learning: from the video that is open, from an address they gave, and from the market.
    expect(
      await answer([{ task: 'learn', url: 'page' }, { task: 'learn', url: 'https://youtu.be/xyz12345678' }, { task: 'learn' }, { task: 'make', kind: 'reel', text: 'Our workshop', like: 'page' }, { task: 'rule', text: 'Delivery is\nfree in Lahore' }, { task: 'rule', text: 'This would undo the one before' }]),
    ).toMatchObject([
      { call: 'researchStudyViral', data: { links: ['https://www.youtube.com/watch?v=abc12345678'] }, ask: false },
      { call: 'researchStudyViral', data: { links: ['https://www.youtube.com/watch?v=xyz12345678'] }, ask: false },
      { call: 'researchStudyViral', data: {}, ask: false },
      // A piece like somebody's video is refused by the server, so she says so before anything is copied.
      { call: '', name: expect.stringContaining('closed for now') },
      { call: 'adminUpdateSocialSettings', data: { crewInstructions: 'Be warm\n\nNever say cheap\nDelivery is free in Lahore' }, ask: true, words: 'Delivery is free in Lahore', name: 'Keep this rule for the team' },
    ]);
    expect(await answer([{ task: 'drop_rule', n: 1 }])).toMatchObject([{ call: 'adminUpdateSocialSettings', data: { crewInstructions: '\nNever say cheap' }, ask: true, words: 'Be warm', name: 'Delete this rule of the team' }]);
    const told = prompt().desk as string;
    expect(told).toContain('RULES for the team: \n1. Be warm\n2. Never say cheap');
    expect(told).toContain('makes new posts every day, with a story every day; what it made waits for their yes');
    expect(told).toContain('1. Run Club wrote back "What is the price?"; the answer: "Re: Shoes", Rs 2,499 a pair.');
    expect(told).toContain('2. Iron Gym: "Shoes for your trainers", We make them in Lahore.');
    expect(told).not.toContain('Answered');
    expect(told).toContain('LEARNED from the video https://www.youtube.com/watch?v=abc12345678: A cobbler at work. It opens with: A hammer hits the sole.');
    expect(told).toContain('45% would act on it, verdict adjust, what holds them back: No price in it; 2500 PKR would buy about 20 to 45 conversations');
    expect(told).toContain('AD IDEAS for "Eid": \n1. Two pairs: "Buy one for your brother", video, for men in Lahore');
    expect(told).toContain('1. Bilal, Owner at Box House, a stranger: https://box.example; first message: "Do you make shoe boxes?"');

    // A video elsewhere is played by the extension, which adds a copy of it; where there is none, nothing else is watched in its place.
    const reel = { ...page, url: 'https://www.instagram.com/reel/abc/' };
    expect(await answer([{ task: 'learn', url: 'page' }, { task: 'learn', url: 'www.tiktok.com/@gul/video/7' }, { task: 'make', kind: 'reel', text: 'Our workshop' }], reel)).toMatchObject([
      { call: 'researchStudyViral', data: { links: [reel.url] }, ask: false, watch: 'page' },
      { call: 'researchStudyViral', data: { links: ['https://www.tiktok.com/@gul/video/7'] }, ask: false, watch: 'https://www.tiktok.com/@gul/video/7' },
      { call: 'adminGenerateSocialPost', data: { format: 'reel', brief: 'Our workshop', publishWhenDone: false }, ask: false },
    ]);
    expect(await answer([{ task: 'learn', url: 'page' }], { ...page, url: 'chrome://newtab/' })).toMatchObject([{ call: '', name: expect.stringContaining('no video') }]);

    // What goes out, spends, or starts going out by itself waits for a yes. The extension's core.js knows some of these by their names.
    expect(
      await answer([{ task: 'switch', what: 'post_without_asking', on: true }, { task: 'switch', what: 'daily_work', on: false }, { task: 'test_ad', text: 'Winter shoes in Lahore', perDay: 500, days: 5 }, { task: 'ad_ideas', n: 1 }, { task: 'delete', n: 1 }, { task: 'send_lead', n: 1 }]),
    ).toMatchObject([
      { call: 'adminUpdateSocialSettings', data: { autoPublish: true }, ask: true, name: 'Let the team post everything without asking first' },
      { call: 'adminUpdateSocialSettings', data: { enabled: false }, ask: false },
      { call: 'researchDummyCampaign', data: { brief: 'Winter shoes in Lahore', dailyBudget: 500, days: 5 }, ask: false },
      { call: 'adsCampaignIdeas', data: { campaignId: '120001' }, ask: false },
      { call: 'adminDeleteSocialPost', data: { postId: 'p1' }, ask: true, name: expect.stringContaining('stays up where it was posted') },
      { call: '', name: expect.stringContaining('No mailbox is connected') },
    ]);
    vi.stubEnv('SOCIAL_TOKEN_KEY', Buffer.alloc(32, 7).toString('base64'));
    await desk('system/sales', { mode: 'mailbox', sendMode: 'approve', smtp: { host: 'smtp.example', port: 465, user: 'u', from: 'hello@gul.example' } });
    await desk('system/sales/secret/credentials', { pass: seal('made up') });
    const find = { task: 'leads', kind: 'gyms', city: 'Lahore' };
    expect(await answer([{ task: 'send_lead', n: 1 }, { task: 'send_lead', n: 2 }, { task: 'skip_lead', n: 2 }, find, { task: 'people', text: 'a packaging supplier in Lahore' }])).toMatchObject([
      { call: 'salesLeadAction', data: { leadId: 'b'.repeat(20), action: 'sendReply' }, ask: true, words: 'Re: Shoes\n\nRs 2,499 a pair.' },
      { call: 'salesLeadAction', data: { leadId: 'a'.repeat(20), action: 'send' }, ask: true, name: 'Send this email to Iron Gym, iron@gym.example' },
      { call: 'salesLeadAction', data: { leadId: 'a'.repeat(20), action: 'skip' }, ask: false },
      { call: 'salesFindLeads', data: { kind: 'gyms', city: 'Lahore' }, ask: false },
      { call: 'boosterSearch', data: { ask: 'a packaging supplier in Lahore' }, ask: false },
    ]);
    // The rest of the desk: a waiting piece, an ad that is out, and the shop.
    const refused = { ok: false, id: null, url: null, atMs: 1 };
    await Promise.all([
      desk('socialPosts/p1', { date: '2026-12-20', format: 'reel', status: 'needs_approval', script: { hook: 'Eid shoes' }, caption: 'Eid shoes', targets: ['instagram'] }),
      desk('socialPosts/p2', { date: '2026-12-19', format: 'post', status: 'failed', caption: 'Boots', targets: ['instagram'], error: 'Every network rejected the post — see the per-network errors.', results: { instagram: { ...refused, error: 'The picture is too small.' } } }),
      desk('socialPosts/p3', { date: '2026-12-18', format: 'post', status: 'partial', caption: 'Laces', targets: ['instagram', 'facebook'], results: { instagram: { ...refused, ok: true, error: null }, facebook: { ...refused, error: 'Not connected.' } } }),
      desk('system/ads', { currency: 'PKR' }),
    ]);
    expect(
      await answer([{ task: 'change', n: 1, text: 'Say the price' }, { task: 'turn_down', n: 1 }, { task: 'resume_ad', n: 1 }, { task: 'end_ad', n: 1 }, { task: 'budget', n: 1, perDay: 700 }, { task: 'pause_ad', n: 1 }]),
    ).toMatchObject([
      { call: 'adminRequestSocialChanges', data: { postId: 'p1', feedback: 'Say the price\n\nTheir own words, which count where the two differ: "Do it"', scope: ['script'] }, ask: false },
      { call: 'adminReviewSocialPost', data: { postId: 'p1', approve: false }, ask: false },
      { call: 'adminAdAction', data: { campaignId: '120001', action: 'resume' }, ask: true, name: 'Run the ad "Eid" again for 500 PKR a day' },
      { call: 'adminAdAction', data: { campaignId: '120001', action: 'end' }, ask: true, name: 'End the ad "Eid" for good' },
      { call: 'adminAdAction', data: { campaignId: '120001', action: 'budget', dailyBudget: 700 }, ask: true, name: 'Give the ad "Eid" 700 PKR a day' },
      { call: 'adminAdAction', data: { campaignId: '120001', action: 'pause' }, ask: false },
    ]);
    expect(prompt().desk).toContain('failed: Not on instagram: The picture is too small.: "Boots"');
    expect(prompt().desk).toContain('posted, but not everywhere: Not on facebook: Not connected.: "Laces"');
    // Nothing can be posted before an account is connected: it goes on waiting, and she says where that is done.
    expect(await answer([{ task: 'publish', n: 1 }, { task: 'change', n: 1, part: 'caption', text: 'Say the price' }])).toMatchObject([
      { call: '', name: expect.stringMatching(/^instagram not connected yet.*dashboard\/social\/accounts$/) },
      { call: 'adminRequestSocialChanges', data: { scope: ['caption'] }, name: 'Change the text under the reel "Eid shoes": Say the price' },
    ]);
    const comments = { task: 'refresh', what: 'comments' };
    expect(await answer([{ task: 'refresh', what: 'store' }, { task: 'refresh', what: 'ads' }, { task: 'connect_store', url: 'https://gul.example' }, comments])).toMatchObject([
      { call: 'storeSyncNow', ask: false },
      { call: 'adminSyncAds', ask: false },
      { call: 'storeStartConnect', data: { url: 'https://gul.example' }, ask: true },
      { call: '', name: expect.stringContaining('switched off') },
    ]);
    // Reading the comments also answers them in public, where that was switched on: every new customer starts so.
    for (const [autoReply, name, told] of [[false, 'Fetch the newest comments', 'it answers comments only on their yes'], [true, 'Fetch the newest comments and answer them', 'it answers comments without asking them']] as const) {
      await db.doc('workspaces/shop2/system/socialAutomation').update({ engagementEnabled: true, autoReply });
      expect(await answer([comments])).toMatchObject([{ call: 'adminSyncSocialComments', ask: autoReply, name }]);
      expect(prompt().desk).toContain(told);
    }

    // They chose once that emails go out by themselves: then finding buyers is sending.
    await desk('system/sales', { mode: 'mailbox', sendMode: 'direct', smtp: { host: 'smtp.example', port: 465, user: 'u', from: 'hello@gul.example' } });
    expect(await answer([find])).toMatchObject([{ call: 'salesFindLeads', ask: true, name: expect.stringContaining('send an email to each') }]);
  });
});
