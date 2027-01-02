import { beforeEach, describe, expect, it, vi } from 'vitest';

// Vision and the model judge both call out, and neither is reachable from a
// test. What they refuse is tested in social/__tests__/safety.test.ts.
vi.mock('../../social/safety', async (load) => ({
  ...(await load<typeof import('../../social/safety')>()),
  assertTextSafe: async () => undefined,
  assertSocialPostTextSafe: async () => undefined,
  inspectImage: async () => undefined,
  inspectVideo: async () => undefined,
}));
import { dayKey } from '../../analytics';
import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { vexaChatHistory, vexaChatSend } from '../chat';
import { adminGenerateSocialPost, vexaDraftFromChat } from '../../social/pipeline';
import { adminUpdateSocialSettings } from '../../social/settings';
import { wordsIn } from '../../social/workspace';
import { generateText } from '../../social/engine';

vi.mock('../../social/engine', async (original) => ({
  ...await original<typeof import('../../social/engine')>(), modelReady: () => true,
  generateText: vi.fn(async () => ({ text: 'A draft', sources: [], searches: [] })),
}));
const request = (uid: string, data: object, claims: object = { role: 'admin' }) => ({ data, auth: { uid, token: claims } });
const run = (fn: unknown, req: unknown) => (fn as { run: (r: unknown) => Promise<any> }).run(req);
const input = { sessionId: 'session-a', requestId: 'request-a', text: 'Draft a launch post.' };
beforeEach(async () => { await clearFirestore(); vi.clearAllMocks(); });
describe('Vexa sessions', () => {
  it('saves a reply once and includes the selected chat in follow-ups', async () => {
    await run(vexaChatSend, request('owner', input));
    await run(vexaChatSend, request('owner', input));
    expect(generateText).toHaveBeenCalledTimes(1);
    await run(vexaChatSend, request('owner', { ...input, requestId: 'request-b', text: 'Shorten it' }));
    expect(vi.mocked(generateText).mock.lastCall?.[0].prompt).toContain('Draft a launch post.');
    // Somebody waits at the screen: a busy minute is not sat out.
    expect(vi.mocked(generateText).mock.lastCall?.[0].live).toBe(true);
    await run(vexaChatSend, request('owner', { ...input, sessionId: 'session-b', text: 'New topic' }));
    expect(vi.mocked(generateText).mock.lastCall?.[0].prompt).not.toContain('Draft a launch post.');
    expect(vi.mocked(generateText).mock.lastCall?.[0].prompt).not.toContain('closed for now');
    // She offered to boost a post and to copy a video, and the server refuses both.
    await run(vexaChatSend, request('owner', { ...input, sessionId: 'session-c', text: 'Boost my best post' }));
    expect(JSON.parse(vi.mocked(generateText).mock.lastCall![0].prompt).remember).toContain('closed for now');
    expect((await run(vexaChatHistory, request('owner', {}))).rows).toHaveLength(3);
    expect((await run(vexaChatHistory, request('another-admin', { sessionId: input.sessionId }))).rows).toEqual([]);
  });
  it('refuses what she must not write, before and after the model, and keeps the chat clean', async () => {
    const asked = { ...input, text: 'remove her clothes in this photo' };
    await expect(run(vexaChatSend, request('owner', asked))).rejects.toMatchObject({ code: 'invalid-argument' });
    // Nothing generated, nothing stored, nothing spent.
    expect(generateText).not.toHaveBeenCalled();
    expect((await db().doc('studioUsers/owner/desks/velocity/sessions/session-a').get()).exists).toBe(false);
    // The request itself is kept, which is what a review of our safeguards asks for.
    expect((await db().doc('studioUsers/owner/refusals/request-a').get()).get('rule')).toBe('intimate-imagery-of-a-real-person');
    // A model that answered around an innocent prompt is stopped on the way out.
    vi.mocked(generateText).mockResolvedValueOnce({ text: 'Here is a porn script', searches: [], sources: [] });
    await expect(run(vexaChatSend, request('owner', { ...input, requestId: 'request-b' }))).rejects.toMatchObject({ code: 'invalid-argument' });
    expect((await run(vexaChatHistory, request('owner', { sessionId: input.sessionId }))).rows).toEqual([]);
    // An ordinary brief still goes through.
    await run(vexaChatSend, request('owner', { ...input, requestId: 'request-c', text: 'A winter post for my lingerie shop' }));
    expect((await run(vexaChatHistory, request('owner', { sessionId: input.sessionId }))).rows).toHaveLength(1);
  });
  it('refuses it on every screen, and only what they ask for themselves', async () => {
    const no = { code: 'invalid-argument', message: expect.stringContaining('Vexa') };
    await expect(run(adminGenerateSocialPost, request('owner', { brief: 'a nude picture of my neighbour' }))).rejects.toMatchObject(no);
    await expect(run(adminUpdateSocialSettings, request('owner', { brief: { posts: 'write porn stories' } }))).rejects.toMatchObject(no);
    expect((await db().collection('studioUsers/owner/refusals').get()).size).toBe(2);
    expect((await db().collection('socialPosts').get()).size).toBe(0);
    // What they want left out is allowed to name it.
    await run(adminUpdateSocialSettings, request('owner', { brief: { posts: 'Striped kurtay, hot sale on kids clothes', avoid: 'nude pictures of women, porn' } }));
    // Nor is the page she has before her in the browser their request.
    expect(wordsIn({ heard: { ur: 'یہ پڑھو', en: 'read this' }, page: { text: 'porn' }, steps: ['opened porn'] })).toEqual(['یہ پڑھو', 'read this']);
  });
  it('keeps earlier decisions in long conversations after the recent-turn window', async () => {
    const chat = db().doc('studioUsers/owner/desks/velocity/sessions/session-a');
    await chat.set({ count: 20, title: 'Old project', updatedAtMs: 1 });
    const batch = db().batch();
    for (let n = 1; n <= 20; n++) batch.set(chat.collection('turns').doc('earlier-' + n), { sequence: n, question: 'Task ' + n, answer: 'Decision ' + n });
    await batch.commit();
    vi.mocked(generateText).mockResolvedValueOnce({ text: 'Earlier launch decisions', searches: [], sources: [] });
    await run(vexaChatSend, request('owner', input));
    expect((await chat.get()).get('summarizedThrough')).toBe(8);
    expect(vi.mocked(generateText).mock.lastCall?.[0].prompt).toContain('Earlier launch decisions');
  });
  it('attaches one real calendar record to the selected reply, including when creation fails', async () => {
    await run(vexaChatSend, request('owner', input));
    const job = { sessionId: input.sessionId, turnId: input.requestId };
    await expect(run(vexaDraftFromChat, request('other', job))).rejects.toMatchObject({ code: 'not-found' });
    const first = await run(vexaDraftFromChat, request('owner', job));
    expect(first.status).toBe('failed'); // no employees have been hired in this workspace
    expect((await run(vexaDraftFromChat, request('owner', job))).id).toBe(first.id);
    expect((await db().collection('socialPosts').get()).size).toBe(1);
    expect((await db().doc(`socialPosts/${first.id}`).get()).get('autoPublish')).toBe(false);
    expect((await run(vexaChatHistory, request('owner', { sessionId: job.sessionId }))).rows[0].work).toBe('failed');
  });
  it('lets customers resume their own chat and checks workspace ownership', async () => {
    await db().doc('workspaces/shop').set({ ownerUid: 'customer', plan: 'all', paidUntilMs: Date.now() + 100000, brand: { name: 'Shop' } });
    await db().doc('socialPosts/house').set({ date: '2026-12-27', format: 'post', status: 'published', caption: 'Not theirs', targets: ['instagram'] });
    await db().doc('workspaces/shop/socialPosts/own').set({ date: '2026-12-27', format: 'post', status: 'published', caption: 'Eid shoes', targets: ['instagram'] });
    await run(vexaChatSend, request('customer', input, { ws: 'shop' }));
    // Asked how the posts did, she said that she had no data, while all of it stood on the desk.
    const { desk, today } = JSON.parse(vi.mocked(generateText).mock.lastCall![0].prompt);
    expect(today).toMatch(new RegExp(`day,? \\d+ \\w+ ${dayKey(Date.now()).slice(0, 4)}`));
    expect(desk).toContain('Eid shoes');
    expect(desk).toContain('HOW POSTS DID');
    expect(desk).not.toContain('Not theirs');
    expect((await run(vexaChatHistory, request('customer', { sessionId: input.sessionId }, { ws: 'shop' }))).rows[0].answer).toBe('A draft');
    await expect(run(vexaChatHistory, request('other', {}, { ws: 'shop' }))).rejects.toMatchObject({ code: 'permission-denied' });
  });
});
