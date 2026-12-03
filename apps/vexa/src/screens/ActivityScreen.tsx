import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { queryDocs } from '../api';
import { Btn, Lede, Page } from '../components/kit';
import { timeAgo, useDb } from '../store';
import { C } from '../theme';
import { openVexa } from './LiveDesk';

type Entry = { docId: string; format?: string; caption?: string; status?: string; createdAt?: number; error?: string };

export default function ActivityScreen({ attention = false }: { attention?: boolean }) {
  const { account, me } = useDb();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [version, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    async function read() {
      setBusy(true); setError('');
      try {
        const path = account?.wid ? `workspaces/${account.wid}/socialPosts` : 'socialPosts';
        const rows = account && (account.wid || me.houseAdmin) ? await queryDocs<Entry>(path, null, account, { orderBy: 'createdAt', limit: 50 }) : [];
        if (live) setEntries(rows);
      } catch (e) { if (live) setError(e instanceof Error ? e.message : 'Could not load recent work.'); }
      finally { if (live) setBusy(false); }
    }
    void read();
    return () => { live = false; };
  }, [account, me.houseAdmin, version]);
  const rows = entries.filter((e) => !attention || e.status === 'awaiting_approval' || e.status === 'failed');
  return <Page>
    <Lede text={attention ? 'Recent content waiting for approval or needing attention.' : 'Recent work from your content calendar.'} />
    {busy ? <Lede text="Loading recent work…" /> : error ? <Text accessibilityRole="alert" style={{ color: C.text }}>{error}</Text>
      : !rows.length ? <Lede text={attention ? 'No recent content needs your attention.' : 'Your calendar has no recent content.'} /> : null}
    {rows.map((r) => <View key={r.docId} style={{ gap: 5, marginBottom: 15 }}>
      <Text style={{ color: C.text }}>{r.caption?.slice(0, 140) || r.format || 'Content'}</Text>
      <Text style={{ color: C.textDim }}>{r.status?.replace(/_/g, ' ')} {r.createdAt ? '· ' + timeAgo(r.createdAt) : ''}</Text>
      {r.error ? <Text style={{ color: C.textDim }}>{r.error}</Text> : null}
    </View>)}
    <Btn label="Refresh" kind="ghost" disabled={busy} onPress={() => refresh((n) => n + 1)} />
    <Btn label="Open content calendar" onPress={() => openVexa('/dashboard/social/calendar')} />
  </Page>;
}
