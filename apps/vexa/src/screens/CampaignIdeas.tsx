/**
 * Campaign ideas on the phone — ten ads a live campaign should be running and
 * is not.
 *
 * The same `adsCampaignIdeas` the work desk calls and the same documents read
 * back, so a set worked out here is the set shown there. The campaigns
 * themselves are read straight out of `socialAds`, which is what the console
 * reads too.
 *
 * What is on the card is the honest part: the figures are the account's own
 * arithmetic at that campaign's own daily budget, and "the competition is not
 * running this" is only ever said about competitor ads actually on file — with
 * none, the row says so instead of claiming it.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { call, getDoc, queryDocs, type Account } from '../api';
import Glass from '../components/Glass';
import { BulbIcon, MegaphoneIcon, TargetIcon } from '../components/Icons';
import { Btn, Chips, Empty, Lede, Page, SectionTitle, SkeletonList, Stagger, Tag } from '../components/kit';
import { useKept } from '../kept';
import { useDb } from '../store';
import { C, R } from '../theme';

type Campaign = {
  docId: string;
  id?: string;
  name?: string;
  status?: string;
  effectiveStatus?: string;
  network?: 'youtube' | 'tiktok' | 'x';
  dailyBudget?: number | null;
};

type Idea = {
  n: number;
  title: string;
  hook: string;
  angle: string;
  format: 'image' | 'video' | 'carousel';
  audience: string;
  why: string;
  benefit: string;
  brief: string;
  competitors: { running: number; examples: string[]; seen: number };
  numbers: {
    currency: string;
    dailyBudget: number;
    reachPerDay: number;
    resultsPerDay: number;
    costPerResult: number;
    campaignCostPerResult: number | null;
    resultLabel: string;
    basis: 'own' | 'pakistan';
  };
};

type IdeasDoc = {
  atMs: number;
  campaignId: string;
  campaignName: string;
  seenCompetitorAds: number;
  ideas: Idea[];
};

const FORMAT_WORD: Record<Idea['format'], string> = {
  image: 'One picture',
  video: 'A reel',
  carousel: 'A carousel',
};

/** Money the way every other Vexa screen writes it. */
function money(amount: number, currency: string): string {
  const n = amount.toLocaleString('en-PK', { maximumFractionDigits: Math.abs(amount) < 100 ? 2 : 0 });
  return currency === 'PKR' ? `Rs ${n}` : currency === 'USD' ? `$${n}` : `${n} ${currency}`;
}

export default function CampaignIdeas() {
  const { account, me } = useDb();
  const base = account?.wid ? `workspaces/${account.wid}` : '';
  const can = Boolean(account && (account.wid || me.houseAdmin));

  const [campaigns, setCampaigns, hadCampaigns] = useKept<Campaign[]>('ideas.campaigns', []);
  const [picked, setPicked] = useState('');
  const [doc, setDoc] = useKept<IdeasDoc | null>('ideas.doc', null);
  const [first, setFirst] = useState(!hadCampaigns);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!can || !account) return;
    const under = (rest: string) => (base ? `${base}/${rest}` : rest);
    try {
      const rows = await queryDocs<Campaign>(under('socialAds'), null, account, { limit: 30 });
      // Running first: a paused campaign is rarely the one being thought about.
      const live = (c: Campaign) => (c.status === 'ACTIVE' ? 0 : c.status === 'PAUSED' ? 1 : 2);
      setCampaigns([...rows].sort((a, b) => live(a) - live(b)));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read your campaigns.');
    } finally {
      setFirst(false);
    }
  }, [account, base, can]);

  useEffect(() => {
    void load();
  }, [load]);

  const nameOf = (c: Campaign) => c.name ?? c.docId;
  const chosen = campaigns.find((c) => c.docId === picked) ?? campaigns[0];

  async function think(refresh: boolean) {
    if (!account || !chosen || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await call<{ ok: boolean; ideas: IdeasDoc }>(
        'adsCampaignIdeas',
        { campaignId: chosen.docId, ...(refresh ? { refresh: true } : {}) },
        account,
      );
      setDoc(res.ideas);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The ideas could not be worked out.');
    } finally {
      setBusy(false);
    }
  }

  /** Open a campaign's kept set without spending a model call on it. */
  const show = useCallback(
    async (c: Campaign) => {
      setPicked(c.docId);
      setDoc(null);
      setError('');
      if (!account) return;
      const under = (rest: string) => (base ? `${base}/${rest}` : rest);
      const kept = await getDoc<IdeasDoc>(under(`adCampaignIdeas/${c.docId}`), account).catch(() => null);
      if (kept?.ideas?.length) setDoc(kept);
    },
    [account, base],
  );

  if (!can) {
    return (
      <Page>
        <Empty
          icon={<BulbIcon size={30} />}
          title="Campaign ideas need your workspace"
          line="Finish setting up your business in Vexa and your campaigns open here."
        />
      </Page>
    );
  }

  return (
    <Page>
      <Lede text="Ten ads a campaign should be running and is not. Vexa reads the campaign's own hook, who it talks to and last week's figures, checks the competitor ads you have collected, then says what it is not saying — and what each idea could buy at that campaign's own daily budget." />

      {first ? (
        <SkeletonList rows={2} />
      ) : campaigns.length === 0 ? (
        <Empty
          icon={<MegaphoneIcon size={26} />}
          title="No campaigns yet"
          line="Ideas are worked out against a campaign that is already running, so there has to be one first. Your Ads Expert builds it."
        />
      ) : (
        <>
          <SectionTitle text="WHICH CAMPAIGN" right={<Tag text={`${campaigns.length}`} tone="lime" />} />
          <Chips
            items={campaigns.map(nameOf)}
            on={chosen ? [nameOf(chosen)] : []}
            onToggle={(name) => {
              const hit = campaigns.find((c) => nameOf(c) === name);
              if (hit) void show(hit);
            }}
          />

          <Btn
            label={busy ? 'Reading the campaign…' : doc ? 'Think of ten more' : 'Give me ten ideas'}
            icon={<TargetIcon size={17} color="#0A1206" />}
            busy={busy}
            disabled={!chosen}
            onPress={() => void think(Boolean(doc))}
            full
            style={{ marginTop: 14 }}
          />
          {busy ? <Lede text="It reads the campaign, the rest of the account and your competitor ads. About a minute — leave the screen open." /> : null}
          {error ? <Text style={st.err}>{error}</Text> : null}

          {doc ? (
            <>
              <SectionTitle
                text="IDEAS"
                right={<Tag text={`${doc.ideas.length}`} tone="lime" />}
              />
              <Lede
                text={
                  doc.seenCompetitorAds
                    ? `For ${doc.campaignName}, checked against ${doc.seenCompetitorAds} competitor ad${
                        doc.seenCompetitorAds === 1 ? '' : 's'
                      } on file.`
                    : `For ${doc.campaignName}. No competitor ads are on file, so nothing is claimed about the competition — add a rival's live ads in the work desk and ask again.`
                }
              />
              {doc.ideas.map((idea, i) => (
                <Stagger key={idea.n} index={i} style={{ marginBottom: 10 }}>
                  <Glass style={{ alignSelf: 'stretch' }} radius={R.lg}>
                    <View style={st.card}>
                      <View style={st.head}>
                        <Text style={st.n}>{idea.n}</Text>
                        <Text style={st.title}>{idea.title}</Text>
                        <Tag text={FORMAT_WORD[idea.format]} />
                      </View>
                      <Text style={st.hook}>“{idea.hook}”</Text>
                      {idea.audience ? <Text style={st.meta}>Who sees it: {idea.audience}</Text> : null}
                      {idea.why ? <Text style={st.body}>{idea.why}</Text> : null}
                      {idea.benefit ? <Text style={st.body}>{idea.benefit}</Text> : null}

                      <View style={st.numbers}>
                        <Num label="A day buys" value={`${idea.numbers.reachPerDay.toLocaleString('en-PK')} people`} />
                        <Num
                          label={idea.numbers.resultLabel}
                          value={`~${idea.numbers.resultsPerDay.toLocaleString('en-PK')} a day`}
                        />
                        <Num label="Each one" value={money(idea.numbers.costPerResult, idea.numbers.currency)} />
                      </View>
                      <Text style={st.fine}>
                        At {money(idea.numbers.dailyBudget, idea.numbers.currency)} a day, by{' '}
                        {idea.numbers.basis === 'own' ? 'this account’s own figures' : 'what Pakistan typically pays'}
                        {idea.numbers.campaignCostPerResult
                          ? ` · this campaign pays ${money(idea.numbers.campaignCostPerResult, idea.numbers.currency)} today`
                          : ''}
                        .
                      </Text>
                      <Text style={[st.fine, idea.competitors.running ? { color: '#FFC24B' } : null]}>
                        {idea.competitors.seen === 0
                          ? 'No competitor ads on file — nothing claimed either way.'
                          : idea.competitors.running
                            ? `${idea.competitors.examples.join(', ') || 'A competitor'} already runs this angle.`
                            : `None of the ${idea.competitors.seen} competitor ads on file run this angle.`}
                      </Text>
                      <MakeIt idea={idea} campaignName={doc.campaignName} network={chosen?.network} account={account} />
                    </View>
                  </Glass>
                </Stagger>
              ))}
              <Lede text="Nothing is spent when you make one: it comes back as a draft with its creative, waiting for your approval." />
            </>
          ) : null}
        </>
      )}
    </Page>
  );
}

/**
 * One idea, made. It calls the same `adminDraftAd` the work desk's own button
 * calls, so what comes back is a real draft with its creative drawn — on no
 * network, spending nothing, waiting for an approval.
 *
 * X campaigns are the one exception: they are submitted through a flow that
 * only exists on the web, so the row says so rather than drafting a Meta ad
 * under an X campaign's name.
 */
function MakeIt({
  idea,
  campaignName,
  network,
  account,
}: {
  idea: Idea;
  campaignName: string;
  network?: Campaign['network'];
  account: Account | null;
}) {
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState('');

  if (network === 'x') {
    return <Text style={st.fine}>An X campaign is submitted on the work desk, so this one has to be made there.</Text>;
  }
  if (made) return <Text style={st.fine}>{made}</Text>;

  return (
    <Btn
      kind="ghost"
      small
      busy={busy}
      disabled={busy || !account}
      label={busy ? 'Making it…' : 'Make this ad'}
      onPress={() => {
        if (!account) return;
        setBusy(true);
        void call<{ ok: boolean; draftId: string }>(
          'adminDraftAd',
          {
            brief: `${idea.brief}\n\nThis is idea ${idea.n} for the campaign \u201c${campaignName}\u201d. Hook: "${idea.hook}". Angle: ${
              idea.angle || 'as written'
            }. Who it is for: ${idea.audience || 'the campaign\u2019s own audience'}. Make it a ${idea.format}.`,
            ...(network ? { network } : {}),
          },
          account,
        )
          .then(() => setMade('Made. It is waiting for your approval with the other drafts.'))
          .catch((e: unknown) => setMade(e instanceof Error ? e.message : 'That could not be made.'))
          .finally(() => setBusy(false));
      }}
      style={{ marginTop: 10 }}
    />
  );
}

function Num({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={st.numLabel}>{label}</Text>
      <Text style={st.numValue}>{value}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  card: { padding: 14, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  n: { color: C.textFaint, fontSize: 12, fontWeight: '800' },
  title: { color: C.text, fontSize: 14.5, fontWeight: '800', flex: 1 },
  hook: { color: C.text, fontSize: 15, fontWeight: '700' },
  meta: { color: C.textDim, fontSize: 12 },
  body: { color: C.textDim, fontSize: 12.5, lineHeight: 18 },
  numbers: { flexDirection: 'row', gap: 10, marginTop: 4 },
  numLabel: { color: C.textFaint, fontSize: 10, fontWeight: '700' },
  numValue: { color: C.text, fontSize: 12.5, fontWeight: '800', marginTop: 2 },
  fine: { color: C.textFaint, fontSize: 11, lineHeight: 15 },
  err: { color: '#FF7A7A', fontSize: 12.5, fontWeight: '700', marginTop: 12 },
});
