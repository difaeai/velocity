import { afterEach, describe, expect, it, vi } from 'vitest';

import { promoteOnX, setXAdStatus, toolArgs } from '../xAds';

vi.mock('../googleAds', () => ({ inCurrency: (amount: number) => amount }));
vi.mock('../accounts', () => ({ loadCredentials: async () => ({ accessToken: 'test-token' }) }));
vi.mock('../platforms', () => ({ xAccessToken: async () => 'test-token', captionForX: (text: string) => text }));
vi.mock('../workspace', () => ({
  sdb: { doc: () => ({ get: async () => ({ get: (k: string) => k === 'x' ? { accountId: 'accountA' } : 'actor1' }) }) },
}));

const input = { accountId: 'accountA', budget: 1000, currency: 'PKR', days: 5, name: 'Launch', market: 'Pakistan' };
const postId = '2093830254712242205';

function gateway(denied?: string) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const tools = [
    ['create_campaign', 'account_id name funding_instrument_id'],
    ['create_line_item', 'account_id campaign_id daily_budget_amount_local_micro total_budget_amount_local_micro start_time end_time placements objective'],
    ['add_targeting_criterion', 'account_id line_item_id targeting_type targeting_value operator_type'],
    ['promote_post', 'account_id line_item_id tweet_ids'],
    ['create_ad_post', 'account_id as_user_id nullcast text'],
  ].map(([name, keys]) => ({ name, inputSchema: { properties: Object.fromEntries(keys.split(' ').map((key) =>
    [key, { type: key.endsWith('_micro') ? 'integer' : key === 'nullcast' ? 'boolean' : 'string' }])) } }));
  const answers: Record<string, unknown> = {
    list_funding_instruments: { data: [{ id: 'closed', able_to_fund: false }, { id: 'fi', currency: 'PKR', able_to_fund: true }] },
    search_targeting_locations: { data: [{ name: 'Another country', targeting_value: 'wrong' }, { name: 'Pakistan', targeting_value: 'pk' }] },
    create_campaign: { data: { id: 'abc123' } }, create_line_item: { data: { id: 'item1' } },
    create_ad_post: { data: { id_str: postId } }, list_line_items: { data: [{ id: 'item1', campaign_id: 'abc123' }] },
  };
  vi.stubGlobal('fetch', vi.fn(async (_url, options: RequestInit) => {
    const { method, params } = JSON.parse(String(options.body));
    if (method === 'tools/list') return Response.json({ result: { tools } });
    calls.push({ name: params.name, args: params.arguments });
    const result = params.name === denied ? { isError: true, content: [{ text: 'Permission denied' }] }
      : { structuredContent: answers[params.name] ?? {} };
    return new Response(`event: message\ndata: ${JSON.stringify({ result })}\n\n`);
  }));
  return calls;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('X Ads customer flow', () => {
  it('prepares an existing post paused with the confirmed funding, country, and spending limits', async () => {
    const calls = gateway();
    const result = await promoteOnX({ ...input, tweetId: postId });
    expect(result).toMatchObject({ docId: 'x-abc123', accountId: 'accountA', lineItemId: 'item1', tweetId: postId });
    expect(calls.map((c) => c.name)).toEqual(['list_funding_instruments', 'search_targeting_locations', 'create_campaign', 'create_line_item', 'add_targeting_criterion', 'promote_post']);
    expect(calls[2].args.funding_instrument_id).toBe('fi');
    expect(calls[3].args).toMatchObject({ daily_budget_amount_local_micro: 1_000_000_000, total_budget_amount_local_micro: 5_000_000_000 });
    expect(calls[4].args.targeting_value).toBe('pk');
    expect(calls[5].args.tweet_ids).toBe(postId);
  });
  it('keeps a stopped campaign from spending when the promoted post is refused', async () => {
    const calls = gateway('promote_post');
    await expect(promoteOnX({ ...input, tweetId: postId })).rejects.toThrow('Permission denied');
    expect(calls.some((c) => c.name.startsWith('activate_'))).toBe(false);
  });
  it('creates an ad-only post and promotes the exact 64-bit identifier', async () => {
    const calls = gateway();
    await promoteOnX({ ...input, adText: 'Our new collection' });
    expect(calls.find((c) => c.name === 'create_ad_post')?.args).toMatchObject({ nullcast: true, text: 'Our new collection' });
    expect(calls.at(-1)?.args.tweet_ids).toBe(postId);
  });
  it('activates both objects on the original billing account when approved', async () => {
    const calls = gateway();
    await setXAdStatus('abc123', 'run', 'original', 'item1');
    expect(calls).toEqual([
      { name: 'activate_line_item', args: { account_id: 'original', line_item_id: 'item1' } },
      { name: 'activate_campaign', args: { account_id: 'original', campaign_id: 'abc123' } },
    ]);
  });
  it('resolves older rows without a saved line item and stops on a refused activation', async () => {
    const calls = gateway('activate_line_item');
    await expect(setXAdStatus('abc123', 'run', 'original')).rejects.toThrow('Permission denied');
    expect(calls.map((c) => c.name)).toEqual(['list_line_items', 'activate_line_item']);
  });
  it('refuses a switched account, unconfirmed target, and links in new ads before campaign creation', async () => {
    const calls = gateway();
    await expect(promoteOnX({ ...input, accountId: 'other', tweetId: postId })).rejects.toThrow('changed');
    await expect(promoteOnX({ ...input, market: 'Unknown', tweetId: postId })).rejects.toThrow('country');
    await expect(promoteOnX({ ...input, adText: 'Visit example.com' })).rejects.toThrow('link');
    expect(calls.some((c) => c.name === 'create_campaign')).toBe(false);
  });
  it('fails closed when a new required field is missing or a post ID would lose precision', () => {
    const tool = { name: 'promote_post', inputSchema: { required: ['post_id'], properties: { post_id: { type: 'integer' } } } };
    expect(() => toolArgs(tool, {})).toThrow('requires post_id');
    expect(() => toolArgs(tool, { post_id: postId })).toThrow('numeric value');
  });
});
