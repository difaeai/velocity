import React, { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Text, View } from 'react-native';
import { call } from '../api';
import { Btn, Lede, Page, SectionTitle } from '../components/kit';
import { useDb } from '../store';
import { C } from '../theme';
import { connectInVexa } from '../web';

type Platform = { platform: string; label: string; active: { name: string; status: string } | null; saved: { key: string; name: string }[] };
type Accounts = { multiple: boolean; platforms: Platform[] };

/**
 * The card each platform's sign-in lives on. Instagram, Facebook and Threads
 * share the first card on that page, so they need no hash to be in view.
 */
const CARD: Record<string, string> = { tiktok: '#tiktok', youtube: '#youtube', linkedin: '#linkedin', x: '#x', 'x-ads': '#x-ads', pinterest: '#pinterest' };

/** What a platform insists on before Vexa can post publicly for you. */
const BEFORE: Record<string, string> = {
  tiktok: 'Your TikTok account must not be private. TikTok only offers "Everyone" to a public account — on a private one every post Vexa makes can go no wider than your followers. Turn Private account off in the TikTok app (Settings and privacy → Privacy) before you connect.',
};

export default function ConnectedAccounts() {
  const { account, me } = useDb();
  const [data, setData] = useState<Accounts | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!account) return;
    try { setData(await call<Accounts>('vexaListSocialProfiles', {}, account)); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not read connected accounts.'); }
  }, [account]);
  useEffect(() => {
    void load();
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') void load(); });
    return () => sub.remove();
  }, [load]);
  /** The sheet closes itself once the account lands, so read the list straight after. */
  async function connect(platform: string | null) {
    setBusy(true);
    try { await connectInVexa(platform, CARD[platform ?? ''] ?? ''); await load(); }
    finally { setBusy(false); }
  }
  function change(platform: string, key: string, name: string, action: 'activate' | 'remove') {
    Alert.alert(action === 'activate' ? 'Switch active account?' : 'Disconnect account?',
      action === 'activate' ? `Upcoming ${platform} work will use ${name}.` : `Remove Vexa’s stored connection for ${name}?`,
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Confirm', onPress: async () => {
        if (!account) return;
        setBusy(true);
        try { await call('adminManageSocialProfile', { action, platform, key }, account); await load(); }
        catch (e) { setError(e instanceof Error ? e.message : 'Could not change the account.'); }
        finally { setBusy(false); }
      } }]);
  }
  return <Page>
    <Lede text={data?.multiple ? 'Connect another profile to make it active. Switch back to any saved profile here.' : 'Connect each business profile below. The sign-in opens in your browser, because TikTok, Google and Meta all insist you see their own permission screen.'} />
    {(me.houseAdmin || me.plan === 'all' || me.plan === 'ads') &&
      <Btn label="Connect X Ads" disabled={busy} onPress={() => void connect('x-ads')} />}
    <Btn label={data?.multiple ? 'Connect or manage accounts' : 'Manage connections'} disabled={busy} onPress={() => void connect(null)} />
    {error ? <Text accessibilityRole="alert" style={{ color: C.text }}>{error}</Text> : null}
    {!data && !error && <Lede text="Loading connections…" />}
    {data?.platforms.map((p) => <View key={p.platform} style={{ gap: 8, marginVertical: 8 }}>
      <SectionTitle text={p.label} />
      <Text style={{ color: C.text }}>{p.active ? `${p.active.name} · ${p.active.status}` : 'No active account'}</Text>
      {!p.active && BEFORE[p.platform] ? <Lede text={BEFORE[p.platform]} /> : null}
      {!p.active && <Btn small disabled={busy} label={`Connect ${p.label}`} onPress={() => void connect(p.platform)} />}
      {data.multiple && p.saved.map((s) => <View key={s.key} style={{ gap: 6 }}>
        <Text style={{ color: C.text }}>{s.name}</Text>
        <Btn small disabled={busy} label="Use this account" onPress={() => change(p.platform, s.key, s.name, 'activate')} />
        <Btn small disabled={busy} kind="danger" label="Disconnect saved account" onPress={() => change(p.platform, s.key, s.name, 'remove')} />
      </View>)}
    </View>)}
    <Btn kind="ghost" label="Refresh" disabled={busy} onPress={() => void load()} />
  </Page>;
}
