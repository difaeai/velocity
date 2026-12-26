/**
 * The research desk, on the phone.
 *
 * Three jobs, in the order somebody actually uses them:
 *
 * 1. **What is going viral.** The desk goes and watches the most-watched short
 *    videos in this market itself, takes each one apart — the first three
 *    seconds, every beat, the words on screen, the cut — and what it learns sets
 *    how long your own reels run and how their captions look. Every figure in
 *    that box is measured on the backend from the videos it actually watched.
 *    Paste a link and it studies that one instead.
 * 2. **Your market**, as the launch read found it: who buys, who you are up
 *    against, and what is open.
 * 3. **Test a campaign for nothing**: the same brief a real campaign takes,
 *    planned the same way and shown to a simulated audience, with nothing sent
 *    to any network and nothing spent.
 *
 * It reads the same documents as the work desk and calls the same callables, so
 * a study run here is the study the content team reads tomorrow morning.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { call, getDoc, queryDocs } from '../api';
import Glass from '../components/Glass';
import { ChartUpIcon, DocIcon, EyeIcon, SearchIcon, SparkleIcon } from '../components/Icons';
import {
  Btn,
  Empty,
  ErrorNote,
  Field,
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

type Beat = { at?: string; what?: string; onScreen?: string };

type Study = {
  atMs?: number;
  videoId?: string;
  url?: string;
  title?: string;
  channel?: string;
  views?: number;
  seconds?: number;
  read?: {
    hook?: string;
    beats?: Beat[];
    pacing?: string;
    look?: string;
    sound?: string;
    whyItWorks?: string[];
    ourVersion?: string;
    dontCopy?: string[];
  };
};

type Style = {
  studied: number;
  seconds: number | null;
  beats: number | null;
  withOnScreenText: number;
  captionStyle: string | null;
  hooks: { hook: string; views: number; url: string }[];
  pacing: string[];
  studies: Study[];
  note: string;
};

type Market = {
  atMs?: number;
  summary?: string;
  positioning?: string;
  opportunities?: string[];
  competitors?: { name?: string; knownFor?: string }[];
  segments?: { who?: string; wants?: string }[];
};

type Test = {
  docId: string;
  atMs?: number;
  brief?: string;
  currency?: string;
  plan?: { name?: string; audience?: { cities?: string[] } };
  pretest?: { verdict?: string; score?: number; objections?: string[] } | null;
  forecast?: { spend?: number; results?: number[]; label?: string } | null;
};

const CAPTION_WORD: Record<string, string> = {
  kinetic: 'word by word, the whole way through',
  spotlight: 'one big line at a time',
  subtitle: 'as subtitles along the bottom',
  boxed: 'in a solid box',
};

const VERDICT_WORD: Record<string, string> = {
  go: 'Worth running',
  adjust: 'Change it first',
  not_yet: 'Not yet',
};

const views = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M views` : n >= 1_000 ? `${Math.round(n / 1_000)}K views` : `${n} views`;

export default function ResearchDesk() {
  const { account, me } = useDb();
  const base = account?.wid ? `workspaces/${account.wid}` : '';
  const can = Boolean(account && (account.wid || me.houseAdmin));

  const [style, setStyle] = useKept<Style | null>('research.style', null);
  const [market, setMarket, hadMarket] = useKept<Market | null>('research.market', null);
  const [tests, setTests] = useKept<Test[]>('research.tests', []);
  const [first, setFirst] = useState(!hadMarket);
  const [error, setError] = useState('');
  const [watching, setWatching] = useState(false);
  const [link, setLink] = useState('');
  const [openStudy, setOpenStudy] = useState<Study | null>(null);

  const [brief, setBrief] = useState('');
  const [budget, setBudget] = useState('');
  const [testing, setTesting] = useState(false);
  const [toast, say] = useToast();

  const load = useCallback(async () => {
    if (!account) return;
    const under = (rest: string) => (base ? `${base}/${rest}` : rest);
    try {
      const [learned, read, runs] = await Promise.all([
        call<Style>('researchViralStyle', {}, account).catch(() => null),
        getDoc<Market>(under('socialLaunch/market'), account).catch(() => null),
        queryDocs<Test>(under('researchTests'), null, account, { orderBy: 'atMs', limit: 5 }).catch(() => []),
      ]);
      setStyle(learned);
      setMarket(read);
      setTests(runs);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read your research.');
    } finally {
      setFirst(false);
    }
  }, [account, base]);

  useEffect(() => {
    void load();
  }, [load]);

  async function watch() {
    if (!account) return;
    setWatching(true);
    try {
      const paste = link
        .split(/[\s,]+/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 3);
      const res = await call<Style>('researchStudyViral', paste.length ? { links: paste } : {}, account);
      setStyle(res);
      setLink('');
      say(res.note || 'Done.');
    } catch (e) {
      say(e instanceof Error ? e.message : 'Nothing could be watched this time.');
    } finally {
      setWatching(false);
    }
  }

  async function runTest() {
    if (!account) return;
    setTesting(true);
    try {
      await call('researchDummyCampaign', { brief: brief.trim(), ...(Number(budget) ? { dailyBudget: Number(budget) } : {}) }, account);
      setBrief('');
      setBudget('');
      await load();
      say('Tested. Nothing was spent.');
    } catch (e) {
      say(e instanceof Error ? e.message : 'The test did not run.');
    } finally {
      setTesting(false);
    }
  }

  if (!can) {
    return (
      <Page>
        <Empty
          icon={<SearchIcon size={30} color={C.lime} />}
          title="Research opens with your workspace"
          line="Finish setting up your business in Vexa and the desk starts reading your market."
        />
      </Page>
    );
  }

  return (
    <Page>
      <Lede text="Your desk reads the market, watches what is going viral and takes it apart, and tests a campaign on a simulated audience before a rupee is spent." />

      {first ? (
        <SkeletonList rows={3} />
      ) : error ? (
        <ErrorNote onRetry={() => void load()} line={error} />
      ) : (
        <>
          <SectionTitle
            text="WHAT IS GOING VIRAL"
            right={style?.studied ? <Tag text={`${style.studied} watched`} tone="lime" /> : undefined}
          />
          {style?.studied ? (
            <Glass style={st.card}>
              {style.seconds ? (
                <Text style={st.body}>
                  They run about <Text style={st.strong}>{style.seconds} seconds</Text>
                  {style.beats ? (
                    <Text>
                      , cut into about <Text style={st.strong}>{style.beats} beats</Text>
                    </Text>
                  ) : null}
                  . Your reels are cut to that.
                </Text>
              ) : null}
              <Text style={st.meta}>
                {style.withOnScreenText} of {style.studied} keep words on the screen most of the way through
                {style.captionStyle ? `, so yours are captioned ${CAPTION_WORD[style.captionStyle] ?? style.captionStyle}.` : '.'}
              </Text>
              {style.hooks.length ? (
                <>
                  <Text style={st.sub}>The openings that travelled</Text>
                  {style.hooks.slice(0, 5).map((h) => (
                    <Text key={h.url} style={st.meta}>
                      “{h.hook}” · {views(h.views)}
                    </Text>
                  ))}
                </>
              ) : null}
            </Glass>
          ) : (
            <Glass style={st.card}>
              <Text style={st.meta}>
                Nothing watched yet. Vexa goes and finds the most-watched short videos in your market, watches each one
                end to end and copies how they are built — never what is in them.
              </Text>
            </Glass>
          )}

          <Btn
            icon={<EyeIcon size={18} color={C.lime} />}
            label={watching ? 'Watching…' : style?.studied ? 'Watch three more' : 'Go and watch what is working'}
            onPress={() => void watch()}
            disabled={watching}
            full
          />
          <Field
            label="Or paste a link to study instead"
            value={link}
            onChangeText={setLink}
            placeholder="A YouTube link"
          />

          {style?.studies?.length ? (
            <>
              <SectionTitle text="WHAT IT WATCHED" />
              {style.studies.map((v, i) => (
                <Stagger key={v.videoId ?? String(i)} index={i}>
                  <Glass style={st.card} onPress={() => setOpenStudy(v)}>
                    <Text style={st.name} numberOfLines={2}>
                      {v.title || v.url}
                    </Text>
                    <Text style={st.meta}>
                      {v.channel ? `${v.channel} · ` : ''}
                      {v.views ? `${views(v.views)} · ` : ''}
                      {v.seconds}s · {v.read?.beats?.length ?? 0} beats
                    </Text>
                    {v.read?.hook ? (
                      <Text style={st.body} numberOfLines={2}>
                        {v.read.hook}
                      </Text>
                    ) : null}
                  </Glass>
                </Stagger>
              ))}
            </>
          ) : null}

          {market?.summary ? (
            <>
              <SectionTitle text="YOUR MARKET" />
              <Glass style={st.card}>
                <Text style={st.body}>{market.summary}</Text>
                {market.positioning ? <Text style={st.meta}>{market.positioning}</Text> : null}
                {market.opportunities?.length ? (
                  <>
                    <Text style={st.sub}>What is open</Text>
                    {market.opportunities.slice(0, 4).map((o) => (
                      <Text key={o} style={st.meta}>
                        • {o}
                      </Text>
                    ))}
                  </>
                ) : null}
                {market.competitors?.length ? (
                  <>
                    <Text style={st.sub}>Up against</Text>
                    {market.competitors.slice(0, 4).map((c) => (
                      <Text key={c.name} style={st.meta}>
                        {c.name}
                        {c.knownFor ? ` — ${c.knownFor}` : ''}
                      </Text>
                    ))}
                  </>
                ) : null}
              </Glass>
            </>
          ) : null}

          <SectionTitle text="TEST A CAMPAIGN FOR NOTHING" />
          <Glass style={st.card}>
            <Text style={st.meta}>
              Say what you want to promote and to whom. It is planned the way a real campaign would be, shown to ten
              simulated people from that audience and priced. Nothing goes to any network and nothing is spent.
            </Text>
          </Glass>
          <Field
            label="What are you promoting?"
            value={brief}
            onChangeText={setBrief}
            placeholder="Say it the way you would say it to a person"
            multiline
          />
          <Field label="Daily budget (optional)" value={budget} onChangeText={setBudget} keyboard="number-pad" />
          <Btn
            icon={<SparkleIcon size={18} />}
            label={testing ? 'Testing — about a minute…' : 'Test it'}
            onPress={() => void runTest()}
            disabled={testing || !brief.trim()}
            full
          />

          {tests.length ? (
            <>
              <SectionTitle text="TESTS SO FAR" right={<Tag text={`${tests.length}`} />} />
              {tests.map((t, i) => (
                <Stagger key={t.docId} index={i}>
                  <Glass style={st.card}>
                    <View style={st.head}>
                      <DocIcon size={18} />
                      <Text style={st.name} numberOfLines={1}>
                        {t.plan?.name ?? t.brief ?? 'A test'}
                      </Text>
                      {t.pretest?.verdict ? (
                        <Tag
                          text={VERDICT_WORD[t.pretest.verdict] ?? t.pretest.verdict}
                          tone={t.pretest.verdict === 'go' ? 'green' : t.pretest.verdict === 'adjust' ? 'warn' : 'bad'}
                        />
                      ) : null}
                    </View>
                    {t.forecast?.results?.length === 2 ? (
                      <Text style={st.meta}>
                        About {t.forecast.results[0].toLocaleString('en-PK')}–
                        {t.forecast.results[1].toLocaleString('en-PK')} {t.forecast.label ?? 'results'} for{' '}
                        {(t.forecast.spend ?? 0).toLocaleString('en-PK')} {t.currency ?? ''}
                      </Text>
                    ) : null}
                    {t.pretest?.objections?.length ? (
                      <Text style={st.meta}>They said: {t.pretest.objections.slice(0, 2).join(' · ')}</Text>
                    ) : null}
                  </Glass>
                </Stagger>
              ))}
            </>
          ) : null}
        </>
      )}

      {openStudy ? (
        <Sheet open onClose={() => setOpenStudy(null)} title={openStudy.title || 'What it watched'}>
          <Text style={st.meta}>
            {openStudy.channel ? `${openStudy.channel} · ` : ''}
            {openStudy.views ? `${views(openStudy.views)} · ` : ''}
            {openStudy.seconds}s
          </Text>
          {openStudy.read?.hook ? (
            <>
              <SectionTitle text="ITS FIRST THREE SECONDS" />
              <Text style={st.body}>{openStudy.read.hook}</Text>
            </>
          ) : null}
          {openStudy.read?.beats?.length ? (
            <>
              <SectionTitle text="BEAT BY BEAT" />
              {openStudy.read.beats.map((b, i) => (
                <Text key={i} style={st.meta}>
                  <Text style={st.strong}>{b.at}</Text> {b.what}
                  {b.onScreen ? ` — on screen: “${b.onScreen}”` : ''}
                </Text>
              ))}
            </>
          ) : null}
          {(
            [
              ['HOW IT CUTS', openStudy.read?.pacing],
              ['HOW IT LOOKS', openStudy.read?.look],
              ['HOW IT SOUNDS', openStudy.read?.sound],
              ['WHY PEOPLE WATCH IT OUT', openStudy.read?.whyItWorks?.join('; ')],
              ['OUR VERSION OF IT', openStudy.read?.ourVersion],
            ] as const
          )
            .filter(([, v]) => v)
            .map(([label, v]) => (
              <View key={label}>
                <SectionTitle text={label} />
                <Text style={st.body}>{v}</Text>
              </View>
            ))}
          {openStudy.read?.dontCopy?.length ? (
            <Text style={st.warn}>Never reuse: {openStudy.read.dontCopy.join('; ')}</Text>
          ) : null}
        </Sheet>
      ) : null}
      {toast}
    </Page>
  );
}

const st = StyleSheet.create({
  card: { padding: 13, borderRadius: R.lg, marginBottom: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { color: C.text, fontWeight: '700', flex: 1, lineHeight: 20 },
  body: { color: C.text, lineHeight: 22, marginTop: 4 },
  strong: { fontWeight: '800', color: C.lime },
  meta: { color: C.textDim, fontSize: 12.5, marginTop: 4, lineHeight: 19 },
  sub: { color: C.text, fontSize: 12.5, fontWeight: '700', marginTop: 10 },
  warn: { color: '#FFC24B', fontSize: 12.5, marginTop: 12, lineHeight: 19 },
});
