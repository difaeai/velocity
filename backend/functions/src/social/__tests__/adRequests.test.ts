import { beforeEach, describe, expect, it, vi } from 'vitest';

// Vision and the model judge both call out, and neither is reachable from a
// test. What they refuse is tested in social/__tests__/safety.test.ts.
vi.mock('../safety', async (load) => ({
  ...(await load<typeof import('../safety')>()),
  assertTextSafe: async () => undefined,
  assertSocialPostTextSafe: async () => undefined,
  inspectImage: async () => undefined,
  inspectVideo: async () => undefined,
}));
import { adminAdAction, adminLinkedinAds, adminXAds } from '../ads';
import { db } from '../../lib/firebase';

const { prepare, activate, prepareLi, activateLi, activatePn, store } = vi.hoisted(() => ({
  prepare: vi.fn(), activate: vi.fn(), prepareLi: vi.fn(), activateLi: vi.fn(), activatePn: vi.fn(),
  store: new Map<string, Record<string, unknown>>(),
}));
vi.mock('../xAds', async (load) => ({
  ...(await load<typeof import('../xAds')>()), promoteOnX: prepare, setXAdStatus: activate,
}));
vi.mock('../linkedinAds', async (load) => ({
  ...(await load<typeof import('../linkedinAds')>()), promoteOnLinkedIn: prepareLi, setLinkedinAdStatus: activateLi,
}));
vi.mock('../pinterestAds', async (load) => ({
  ...(await load<typeof import('../pinterestAds')>()), setPinterestAdStatus: activatePn,
}));
vi.mock('../../lib/ratelimit', () => ({ rateLimit: vi.fn() }));
vi.mock('../workspace', async (load) => ({
  ...(await load<typeof import('../workspace')>()),
  deskCall: (...args: unknown[]) => ({ run: args.at(-1) }),
  sdb: {
    doc: (path: string) => ref(path),
    collection: (path: string) => ({ doc: (id: string) => ref(path + '/' + id), where: () => ({
      get: async () => ({ docs: [...store.keys()].filter((key) => key.startsWith(path + '/')).map(snapshot) }),
    }) }),
  },
}));
function snapshot(path: string) {
  const data = store.get(path);
  return {
    exists: !!data, id: path.split('/').at(-1),
    get: (key: string) => data?.[key], data: () => data,
  };
}
function ref(path: string) {
  return {
    get: async () => snapshot(path),
    create: async (value: object) => {
      if (store.has(path)) throw Object.assign(new Error('exists'), { code: 6 });
      store.set(path, { ...value });
    },
    set: async (value: object) => { store.set(path, { ...store.get(path), ...value }); },
    update: async (value: object) => { store.set(path, { ...store.get(path), ...value }); },
    delete: async () => { store.delete(path); },
  };
}
const id = '67774bbc-9f9f-446c-85dc-abf3af0e358c';
const promote = () => adminXAds.run({
  auth: { uid: 'customer', token: {} },
  data: { action: 'promote', accountId: 'mine', tweetId: '123456', name: 'My campaign', market: 'Pakistan',
    dailyBudget: 1000, days: 5, requestId: id },
} as Parameters<typeof adminXAds.run>[0]);
const approve = () => adminAdAction.run({
  auth: { uid: 'customer', token: {} }, data: { campaignId: 'x-ab12', action: 'launch' },
} as Parameters<typeof adminAdAction.run>[0]);

beforeEach(() => {
  vi.clearAllMocks();
  store.clear();
  store.set('system/socialAds', { dailyCap: 1000, currency: 'PKR', mode: 'ask', maxDays: 14 });
  prepare.mockResolvedValue({ docId: 'x-ab12', accountId: 'mine', lineItemId: 'li', tweetId: '123456', endMs: Date.now() + 86400000 });
  activate.mockResolvedValue(undefined);
  prepareLi.mockResolvedValue({ docId: 'li-778899', accountId: 'mine', groupId: 'g42', postUrn: 'urn:li:share:7280123456789012345', endMs: Date.now() + 86400000 });
  activateLi.mockResolvedValue(undefined);
  // Apply the same reads and writes as the callable, without a Firebase project or X account.
  const batch = {
    set: (r: ReturnType<typeof ref>, data: object) => r.update(data),
    update: (r: ReturnType<typeof ref>, data: object) => r.update(data), commit: async () => {},
  };
  vi.spyOn(db, 'batch').mockReturnValue(batch as unknown as ReturnType<typeof db.batch>);
  vi.spyOn(db, 'runTransaction').mockImplementation(async (fn) => fn({
    get: (r: ReturnType<typeof ref>) => r.get(), update: batch.update,
  } as unknown as FirebaseFirestore.Transaction));
});

describe('submitting and approving X campaign requests', () => {
  it('remembers a repeated submission and approves the same line item only on request', async () => {
    await promote();
    await promote();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(activate).not.toHaveBeenCalled();
    expect(store.get('socialAds/x-ab12')).toMatchObject({ approval: 'pending', adsetId: 'li', xAccountId: 'mine' });
    await approve();
    expect(activate).toHaveBeenCalledWith('ab12', 'run', 'mine', 'li');
    expect(store.get('socialAds/x-ab12')).toMatchObject({ status: 'ACTIVE', approval: 'approved' });
  });
  it('persists the campaign before a direct launch and returns the same outcome on retry', async () => {
    store.get('system/socialAds')!.mode = 'direct';
    activate.mockImplementation(async () => { expect(store.get('socialAds/x-ab12')?.adsetId).toBe('li'); });
    await expect(promote()).resolves.toMatchObject({ launched: true });
    await expect(promote()).resolves.toMatchObject({ launched: true });
    expect(activate).toHaveBeenCalledTimes(1);
  });
  it('checks committed money again at approval time', async () => {
    await promote();
    store.set('socialAds/x-other', { managed: true, status: 'ACTIVE', dailyBudget: 500 });
    await expect(approve()).rejects.toThrow('daily limit');
    expect(activate).not.toHaveBeenCalled();
  });
});

describe('submitting and approving LinkedIn campaign requests', () => {
  const boost = () => adminLinkedinAds.run({
    auth: { uid: 'customer', token: {} },
    data: { action: 'promote', accountId: 'mine', postUrn: 'urn:li:share:7280123456789012345', name: 'My campaign',
      market: 'Pakistan', dailyBudget: 1000, days: 5, requestId: id },
  } as Parameters<typeof adminLinkedinAds.run>[0]);
  const approveLi = () => adminAdAction.run({
    auth: { uid: 'customer', token: {} }, data: { campaignId: 'li-778899', action: 'launch' },
  } as Parameters<typeof adminAdAction.run>[0]);

  it('creates it paused and runs it only once the owner approves', async () => {
    await boost();
    await boost();
    expect(prepareLi).toHaveBeenCalledTimes(1);
    expect(activateLi).not.toHaveBeenCalled();
    expect(store.get('socialAds/li-778899')).toMatchObject({
      network: 'linkedin', approval: 'pending', status: 'PAUSED', adsetId: 'g42',
      source: { kind: 'boost', postId: 'urn:li:share:7280123456789012345' },
    });
    // The id the button sends must survive adminAdAction's own check, or the
    // campaign could never be approved at all.
    await approveLi();
    expect(activateLi).toHaveBeenCalledWith('778899', 'run', 'g42');
    expect(store.get('socialAds/li-778899')).toMatchObject({ status: 'ACTIVE', approval: 'approved' });
  });

  it('checks committed money again at approval time', async () => {
    await boost();
    store.set('socialAds/li-other', { managed: true, status: 'ACTIVE', dailyBudget: 500 });
    await expect(approveLi()).rejects.toThrow('daily limit');
    expect(activateLi).not.toHaveBeenCalled();
  });
});

describe('a Pinterest campaign that spends', () => {
  it('can be stopped and ended from the desk like every other', async () => {
    store.set('socialAds/pn-549755', { network: 'pinterest', managed: true, status: 'ACTIVE', dailyBudget: 500, adsetId: 'g7' });
    const press = (action: string) =>
      adminAdAction.run({ auth: { uid: 'customer', token: {} }, data: { campaignId: 'pn-549755', action } } as Parameters<typeof adminAdAction.run>[0]);
    await press('pause');
    expect(activatePn).toHaveBeenCalledWith('549755', 'pause', 'g7');
    expect(store.get('socialAds/pn-549755')).toMatchObject({ status: 'PAUSED' });
    await press('end');
    expect(store.get('socialAds/pn-549755')).toMatchObject({ status: 'ARCHIVED' });
  });
});
