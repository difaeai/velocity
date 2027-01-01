/**
 * The ads desk, on the phone.
 *
 * What somebody wants from their ads away from a computer is the same three
 * things every time: is it running, what did the week cost, and stop it. That
 * is this screen. It reads the same `socialAds` documents the console reads and
 * calls the same `adminAdAction`, so pausing here is pausing at Meta.
 *
 * Every figure shown is a figure the backend measured from the ad account. None
 * of it is worked out here, and nothing is shown that the week does not have:
 * a campaign with no spend yet says so rather than printing zeroes that look
 * like a result.
 *
 * Designing a new campaign stays on the desk. It is a conversation with pictures
 * and a budget, and nobody should be doing it one thumb at a time — but
 * **Campaign ideas**, which is where a new ad actually starts, opens from the
 * card at the top of this screen. It used to be a drawer entry of its own,
 * which put ads in two places in a menu that was already long.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { call, getDoc, queryDocs, type Account } from '../api';
import Glass from '../components/Glass';
import Tip from '../components/Tip';
import { BulbIcon, ChartUpIcon, ChevronRight, MegaphoneIcon, PauseIcon, PlayIcon } from '../components/Icons';
import {
  Btn,
  Confirm,
  Empty,
  ErrorNote,
  Lede,
  Page,
  SectionTitle,
  Sheet,
  SkeletonList,
  Stagger,
  Tag,
  useToast,
} from '../components/kit';
import { useKept } from '../kept';
import { useDb } from '../store';
import { C, R } from '../theme';

type Metrics = {
  spend?: number;
  impressions?: number;
  reach?: number;
  linkClicks?: number;
  ctr?: number;
  cpc?: number;
  results?: number;
  costPerResult?: number;
};

type Campaign = {
  docId: string;
  name?: string;
  status?: string;
  effectiveStatus?: string;
  network?: 'youtube' | 'tiktok' | 'x' | 'linkedin';
  managed?: boolean;
  dailyBudget?: number | null;
  week?: Metrics;
  lifetime?: Metrics;
  review?: string | null;
  verdict?: { grade?: string; headline?: string; reasons?: string[] } | null;
  targeting?: { cities?: string[]; interests?: string[] };
};

type Config = { currency?: string; dailyCap?: number; accountName?: string | null; adAccountId?: string | null };

const GRADE_TONE: Record<string, 'lime' | 'green' | 'dim' | 'warn' | 'bad'> = {
  good: 'green',
  ok: 'lime',
  learning: 'dim',
  idle: 'dim',
  bad: 'bad',
};

const money = (amount: number, currency: string): string => {
  const n = amount.toLocaleString('en-PK', { maximumFractionDigits: Math.abs(amount) < 100 ? 2 : 0 });
  return currency === 'PKR' ? `Rs ${n}` : currency === 'USD' ? `$${n}` : `${n} ${currency}`;
};

const live = (c: Campaign) => (c.effectiveStatus ?? c.status) === 'ACTIVE';

export default function AdsDesk({ onOpen }: { onOpen: (title: string) => void }) {
  const { account, me } = useDb();
  const base = account?.wid ? `workspaces/${account.wid}` : '';
  const can = Boolean(account && (account.wid || me.houseAdmin));

  const [rows, setRows, hadRows] = useKept<Campaign[]>('ads.campaigns', []);
  const [config, setConfig] = useKept<Config | null>('ads.config', null);
  const [first, setFirst] = useState(!hadRows);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Campaign | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [toast, say] = useToast();

  const load = useCallback(async () => {
    if (!account) return;
    const under = (rest: string) => (base ? `${base}/${rest}` : rest);
    try {
      const [campaigns, cfg] = await Promise.all([
        queryDocs<Campaign>(under('socialAds'), null, account, { limit: 30 }),
        getDoc<Config>(under('system/socialAds'), account).catch(() => null),
      ]);
      setRows([...campaigns].sort((a, b) => Number(live(b)) - Number(live(a))));
      setConfig(cfg);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read your campaigns.');
    } finally {
      setFirst(false);
    }
  }, [account, base]);

  useEffect(() => {
    void load();
  }, [load]);

  async function sync() {
    if (!account) return;
    setSyncing(true);
    try {
      await call('adminSyncAds', {}, account);
      await load();
      say('Fetched the latest figures.');
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not fetch the figures.');
    } finally {
      setSyncing(false);
    }
  }

  if (!can) {
    return (
      <Page>
        <Empty
          icon={<MegaphoneIcon size={30} />}
          title="Your ads open with your workspace"
          line="Finish setting up your business in Vexa and your campaigns show up here."
        />
      </Page>
    );
  }

  const currency = config?.currency ?? 'PKR';
  const running = rows.filter(live);
  const spentThisWeek = rows.reduce((n, c) => n + (c.week?.spend ?? 0), 0);

  return (
    <Page>
      <Lede text="Your campaigns, as the ad account has them. Every figure here was measured on the account — open one to see its week and to pause it." />

      {/* Campaign ideas is a room off this desk rather than a drawer entry of its
          own: it is where a new ad starts, and it is the one thing here worth
          reading before an ad account is even connected. */}
      <Tip
        id="ads.ideas"
        point="down"
        text="Tap me! Campaign ideas reads your own campaign and names the ten ads it is not running."
      />
      <Stagger index={0}>
        <Glass style={st.ideas} radius={R.lg} lit onPress={() => onOpen('Campaign ideas')}>
          <View style={st.ideasInner}>
            <View style={st.ideasIcon}>
              <BulbIcon size={22} />
            </View>
            <View style={{ flex: 1 }}>
              <View style={st.ideasHead}>
                <Text style={st.ideasTitle}>Campaign ideas</Text>
                <Tag text="New" tone="lime" />
              </View>
              <Text style={st.ideasLine}>Ten ads you are not running, and what each one buys for a day.</Text>
            </View>
            <ChevronRight size={18} />
          </View>
        </Glass>
      </Stagger>

      {first ? (
        <SkeletonList rows={3} />
      ) : error ? (
        <ErrorNote onRetry={() => void load()} line={error} />
      ) : !config?.adAccountId ? (
        <Empty
          icon={<MegaphoneIcon size={28} />}
          title="No ad account connected"
          line="Connecting an ad account asks Meta for permission, which has to be done in a browser once. Open Connected Accounts and it is the first thing there."
          cta="Connected Accounts"
          onCta={() => onOpen('Connected Accounts')}
        />
      ) : (
        <>
          <Glass style={st.summary}>
            <View style={st.summaryRow}>
              <Figure label="Running" value={`${running.length}`} />
              <Figure label="Spent this week" value={money(spentThisWeek, currency)} />
              <Figure label="Daily limit" value={config.dailyCap ? money(config.dailyCap, currency) : 'not set'} />
            </View>
            {config.accountName ? <Text style={st.account}>{config.accountName}</Text> : null}
          </Glass>

          <Btn
            kind="ghost"
            label={syncing ? 'Fetching…' : 'Fetch the latest figures'}
            onPress={() => void sync()}
            disabled={syncing}
            full
          />
          {rows.length === 0 ? (
            <Empty
              icon={<ChartUpIcon size={28} />}
              title="No campaigns yet"
              line="Campaign ideas is where a new one starts: it reads what you are already doing and says what you are not."
              cta="Campaign ideas"
              onCta={() => onOpen('Campaign ideas')}
            />
          ) : (
            <>
              <SectionTitle text="CAMPAIGNS" right={<Tag text={`${rows.length}`} />} />
              {rows.map((c, i) => (
                <Stagger key={c.docId} index={i}>
                  <Glass style={st.card} onPress={() => setOpen(c)}>
                    <View style={st.head}>
                      {live(c) ? <PlayIcon size={16} /> : <PauseIcon size={16} color={C.textDim} />}
                      <Text style={st.name} numberOfLines={1}>
                        {c.name ?? c.docId}
                      </Text>
                      <Tag
                        text={c.verdict?.grade ? c.verdict.grade : live(c) ? 'running' : 'paused'}
                        tone={GRADE_TONE[c.verdict?.grade ?? ''] ?? (live(c) ? 'green' : 'dim')}
                      />
                    </View>
                    <Text style={st.meta}>
                      {c.dailyBudget ? `${money(c.dailyBudget, currency)} a day` : 'no daily budget'}
                      {c.week?.spend ? ` · ${money(c.week.spend, currency)} spent this week` : ' · nothing spent yet'}
                      {c.network ? ` · ${c.network}` : ''}
                    </Text>
                    {c.verdict?.headline ? (
                      <Text style={st.verdict} numberOfLines={2}>
                        {c.verdict.headline}
                      </Text>
                    ) : null}
                  </Glass>
                </Stagger>
              ))}
            </>
          )}
        </>
      )}

      {open && account ? (
        <CampaignSheet
          campaign={open}
          currency={currency}
          account={account}
          onClose={() => setOpen(null)}
          onDone={(line) => {
            setOpen(null);
            say(line);
            void load();
          }}
        />
      ) : null}
      {toast}
    </Page>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <View style={st.figure}>
      <Text style={st.figureValue}>{value}</Text>
      <Text style={st.figureLabel}>{label}</Text>
    </View>
  );
}

function CampaignSheet({
  campaign,
  currency,
  account,
  onClose,
  onDone,
}: {
  campaign: Campaign;
  currency: string;
  account: Account;
  onClose: () => void;
  onDone: (line: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [stop, setStop] = useState<'pause' | 'end' | null>(null);
  const [error, setError] = useState('');
  const week = campaign.week;

  async function act(action: 'pause' | 'resume' | 'end') {
    setBusy(true);
    setError('');
    try {
      const res = await call<{ ok: boolean; message: string }>(
        'adminAdAction',
        { campaignId: campaign.docId, action },
        account,
      );
      onDone(res.message || 'Done.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not go through.');
      setBusy(false);
    }
  }

  // A week with no spend has no cost per anything, and printing zeroes next to
  // "cost per result" reads as a result of zero rather than as no data.
  const figures: [string, string][] = week?.spend
    ? [
        ['Spent', money(week.spend, currency)],
        ['Seen by', (week.reach ?? 0).toLocaleString('en-PK')],
        ['Clicks', (week.linkClicks ?? 0).toLocaleString('en-PK')],
        ...(week.ctr ? ([['Click rate', `${week.ctr.toFixed(2)}%`]] as [string, string][]) : []),
        ...(week.cpc ? ([['Per click', money(week.cpc, currency)]] as [string, string][]) : []),
        ...(week.results
          ? ([
              ['Results', week.results.toLocaleString('en-PK')],
              ['Per result', money(week.costPerResult ?? 0, currency)],
            ] as [string, string][])
          : []),
      ]
    : [];

  return (
    <>
      <Sheet open onClose={onClose} title={campaign.name ?? 'Campaign'}>
        <Text style={st.meta}>
          {live(campaign) ? 'Running' : 'Paused'}
          {campaign.dailyBudget ? ` · ${money(campaign.dailyBudget, currency)} a day` : ''}
          {campaign.managed ? ' · built by Vexa' : ' · built outside Vexa'}
        </Text>

        {campaign.review ? <Text style={st.review}>{campaign.review}</Text> : null}

        {campaign.verdict?.headline ? (
          <>
            <SectionTitle text="HOW IT IS DOING" />
            <Text style={st.body}>{campaign.verdict.headline}</Text>
            {(campaign.verdict.reasons ?? []).map((r) => (
              <Text key={r} style={st.reason}>
                • {r}
              </Text>
            ))}
          </>
        ) : null}

        <SectionTitle text="THIS WEEK" />
        {figures.length ? (
          <View style={st.grid}>
            {figures.map(([label, value]) => (
              <View key={label} style={st.cell}>
                <Text style={st.cellValue}>{value}</Text>
                <Text style={st.figureLabel}>{label}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Text style={st.meta}>Nothing spent this week yet, so there is nothing measured to show.</Text>
        )}

        {campaign.targeting?.cities?.length ? (
          <>
            <SectionTitle text="WHO IT TALKS TO" />
            <Text style={st.body}>{campaign.targeting.cities.join(', ')}</Text>
            {campaign.targeting.interests?.length ? (
              <Text style={st.meta}>{campaign.targeting.interests.join(' · ')}</Text>
            ) : null}
          </>
        ) : null}

        {error ? <Text style={st.error}>{error}</Text> : null}

        {live(campaign) ? (
          <Btn label="Pause it" onPress={() => setStop('pause')} disabled={busy} full />
        ) : (
          <Btn label={busy ? 'Starting…' : 'Start it again'} onPress={() => void act('resume')} disabled={busy} full />
        )}
        <Btn kind="ghost" label="End it for good" onPress={() => setStop('end')} disabled={busy} full />
      </Sheet>

      {stop ? (
        <Confirm
          open
          title={stop === 'pause' ? 'Pause this campaign?' : 'End this campaign?'}
          line={
            stop === 'pause'
              ? 'It stops spending straight away. You can start it again from here.'
              : 'It stops for good and cannot be started again. Pause it instead if you may want it back.'
          }
          cta={stop === 'pause' ? 'Pause it' : 'End it'}
          danger={stop === 'end'}
          busy={busy}
          onCancel={() => setStop(null)}
          onConfirm={() => {
            const which = stop;
            setStop(null);
            void act(which);
          }}
        />
      ) : null}
    </>
  );
}

const st = StyleSheet.create({
  ideas: { alignSelf: 'stretch', marginBottom: 12 },
  ideasInner: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  ideasIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(195,255,55,0.12)',
  },
  ideasHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ideasTitle: { color: C.text, fontSize: 15, fontWeight: '800' },
  ideasLine: { color: C.textDim, fontSize: 12, lineHeight: 17, marginTop: 3 },

  summary: { padding: 14, borderRadius: R.lg, marginBottom: 10 },
  summaryRow: { flexDirection: 'row', gap: 10 },
  figure: { flex: 1 },
  figureValue: { color: C.text, fontWeight: '800', fontSize: 16 },
  figureLabel: { color: C.textDim, fontSize: 11.5, marginTop: 2 },
  account: { color: C.textDim, fontSize: 12, marginTop: 10 },
  card: { padding: 12, borderRadius: R.lg, marginBottom: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { color: C.text, fontWeight: '700', flex: 1 },
  meta: { color: C.textDim, fontSize: 12.5, marginTop: 6, lineHeight: 18 },
  verdict: { color: C.text, fontSize: 13, marginTop: 6, lineHeight: 19 },
  body: { color: C.text, lineHeight: 22 },
  reason: { color: C.textDim, fontSize: 13, lineHeight: 20 },
  review: { color: '#FFC24B', fontSize: 13, lineHeight: 20, marginTop: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  cell: { width: '45%' },
  cellValue: { color: C.text, fontWeight: '800', fontSize: 15 },
  error: { color: '#FF7A7A', marginTop: 10, lineHeight: 20 },
});
