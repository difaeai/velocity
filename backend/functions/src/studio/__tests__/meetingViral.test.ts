import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearFirestore, db } from '../../travelMate/__tests__/helpers';
import { generateJson } from '../../social/engine';
import { vexaMeetingEnd, vexaMeetingHistory, vexaMeetingReply, vexaMeetingTurn } from '../meeting';
import { instagramReel, vexaViralCancel, vexaViralDesk, vexaViralReview, vexaViralSubmit } from '../viral';

vi.mock('../../social/engine', async (original) => ({
  ...(await original<typeof import('../../social/engine')>()),
  modelReady: () => true,
  generateJson: vi.fn(async () => ({
    data: {
      answer: 'The next cut should open on the product.',
      memory: 'Keep Friday’s launch and the owner’s budget.',
    },
  })),
}));
const run = (fn: unknown, uid: string, data: object, token: object = { role: 'admin' }) =>
  (fn as { run: (r: unknown) => Promise<any> }).run({ data, auth: { uid, token } });
beforeEach(async () => {
  vi.restoreAllMocks();
  await clearFirestore();
  vi.clearAllMocks();
});
describe('Team meetings', () => {
  it('routes an open Urdu ads question to Ads and lets a tapped teammate take the next turn',async()=>{
    const ids={meetingId:'routing-room',requestId:'ads-turn'};
    await db().doc('system/socialAds').set({currency:'PKR',lastSyncAtMs:100,account:{week:{reach:9876,spend:123}}});
    const ask={...ids,text:'ads ki kia performance hai?',audience:'auto'};
    const turn=await run(vexaMeetingTurn,'owner',ask);
    expect(turn.people.map((p:{id:string})=>p.id)).toEqual(['ads']);
    expect(await run(vexaMeetingTurn,'owner',ask)).toEqual(turn);
    await expect(run(vexaMeetingReply,'owner',{...ids,member:'sales'})).rejects.toMatchObject({code:'not-found'});
    await run(vexaMeetingReply,'owner',{...ids,member:'ads'});
    expect(vi.mocked(generateJson).mock.lastCall?.[0].prompt).toContain('9876');
    expect(JSON.parse(vi.mocked(generateJson).mock.lastCall![0].prompt).today).toMatch(/day,? \d+ \w+ \d{4}.*, Pakistan time$/);
    const page=await run(vexaMeetingHistory,'owner',{meetingId:ids.meetingId});
    expect(page.pending).toBeNull();
    expect(page.people).toHaveLength(5);
    const follow={...ids,requestId:'selected-turn',text:'Is post ko boost kar do',audience:'content'};
    expect((await run(vexaMeetingTurn,'owner',follow)).people.map((p:{id:string})=>p.id)).toEqual(['content']);
    await run(vexaMeetingReply,'owner',{...follow,member:'content'});
    expect(JSON.parse(vi.mocked(generateJson).mock.lastCall![0].prompt).ownerStatements).toContain(ask.text);
    // The server refuses it, so the team does not promise it either.
    expect(JSON.parse(vi.mocked(generateJson).mock.lastCall![0].prompt).remember).toContain('closed for now');
    await expect(run(vexaMeetingTurn,'owner',{...follow,requestId:'bad-person',audience:'other-user'})).rejects.toMatchObject({code:'failed-precondition'});
  },60000);
  it('recovers missing speakers and carries private notes across meetings', async () => {
    const ids = { meetingId: 'meeting-a', requestId: 'turn-one' };
    await db()
      .doc('socialEmployees/writer')
      .set({ name: 'Ana', role: 'content-writer', title: 'Writer', status: 'active' });
    await db().doc('salesLeads/lead').set({ name: 'Friday buyer', status: 'new', createdAtMs: 1 });
    const t = await run(vexaMeetingTurn, 'owner', { ...ids, text: 'How will this reel help sales?' });
    expect(t.people.map((p: { id: string }) => p.id)).toEqual([
      'vexa',
      'research',
      'content',
      'ads',
      'sales',
      'staff-writer',
    ]);
    await run(vexaMeetingReply, 'owner', { ...ids, member: 'sales' });
    expect(vi.mocked(generateJson).mock.lastCall?.[0].prompt).toContain('Friday buyer');
    const pending = await run(vexaMeetingHistory, 'owner', { meetingId: ids.meetingId });
    expect(pending.pending).toBe(ids.requestId);
    expect(Object.keys(pending.rows[0].replies)).toEqual(['sales']);
    await expect(run(vexaMeetingEnd, 'owner', { meetingId: ids.meetingId })).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    for (const p of t.people) await run(vexaMeetingReply, 'owner', { ...ids, member: p.id });
    expect(generateJson).toHaveBeenCalledTimes(6);
    await run(vexaMeetingEnd, 'owner', { meetingId: ids.meetingId });
    const follow = { meetingId: 'meeting-b', requestId: 'turn-two' };
    await run(vexaMeetingTurn, 'owner', { ...follow, text: 'What did we agree?' });
    await run(vexaMeetingReply, 'owner', { ...follow, member: 'sales' });
    expect(vi.mocked(generateJson).mock.lastCall?.[0].prompt).toContain('Friday’s launch');
    expect((await run(vexaMeetingHistory, 'other', { meetingId: ids.meetingId })).rows).toEqual([]);
    await expect(run(vexaMeetingReply, 'other', { ...ids, member: 'sales' })).rejects.toMatchObject({
      code: 'not-found',
    });
  }, 60000);
});
describe('Paid campaigns', () => {
  const data = {
    requestId: 'submission-1',
    url: 'https://www.instagram.com/reel/Example123/?igsh=abc',
    brief: 'Our summer collection for new customers.',
  };
  it('verifies a posted source, charges once across retries, and refunds once before distribution', async () => {
    expect(() => instagramReel('https://www.instagram.com/p/Example123')).toThrow();
    const buyer = db().doc('studioUsers/customer');
    await db().doc('workspaces/shop').set({ ownerUid: 'customer' });
    const token = { ws: 'shop' };
    await expect(run(vexaViralSubmit, 'customer', data, token)).rejects.toMatchObject({ code: 'failed-precondition' });
    await buyer.set({ viralCredits: 50 });
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) =>
      String(url).includes('instagram_oembed')
        ? Promise.resolve(
            Response.json({ html: '<blockquote data-instgrm-permalink="https://www.instagram.com/reel/Example123/">' }),
          )
        : realFetch(url, init),
    );
    for (const [path, name] of [
      ['socialAccounts/instagram', 'One'],
      ['socialAccountAlternates/instagram/profiles/two', 'Two'],
    ]) {
      await db().doc(path).set({ status: 'connected', externalId: name, displayName: name });
    }
    const [first, second] = await Promise.all([
      run(vexaViralSubmit, 'customer', data, token),
      run(vexaViralSubmit, 'customer', data, token),
    ]);
    expect(first.id).toBe(second.id);
    expect((await buyer.get()).get('viralCredits')).toBe(0);
    const parent = db().doc('studioUsers/customer/desks/shop/viralCampaigns/' + first.id);
    const variants = (await parent.collection('variants').get()).docs;
    expect(variants.map((d) => d.get('externalId')).sort()).toEqual(['One', 'Two']);
    const review = { uid: 'customer', wid: 'shop', campaign: first.id, variant: variants[0].id, action: 'publish' };
    await expect(run(vexaViralReview, 'customer', review, token)).rejects.toMatchObject({ code: 'permission-denied' });
    const desk = await run(vexaViralDesk, 'customer', {}, token);
    expect(desk.rows).toHaveLength(1);
    expect(JSON.stringify(desk.rows)).not.toContain('externalId');
    await Promise.all([0, 1].map(() => run(vexaViralCancel, 'customer', { campaign: first.id }, token)));
    expect((await buyer.get()).get('viralCredits')).toBe(50);
    await run(vexaViralSubmit, 'customer', data, token);
    expect((await buyer.get()).get('viralCredits')).toBe(50);
  }, 90000);
  it('leaves funds untouched when Instagram cannot verify the source', async () => {
    const wallet = db().doc('studioUsers/admin');
    await wallet.set({ viralCredits: 50 });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }));
    await expect(run(vexaViralSubmit, 'admin', data)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect((await wallet.get()).get('viralCredits')).toBe(50);
  });
});
