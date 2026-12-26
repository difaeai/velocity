/**
 * Vexa Booster on the phone — the person you need, and the shortest way in.
 *
 * The same `boosterSearch` the work desk calls, the same documents read back,
 * so a search run here is in the history there and the other way round.
 *
 * The one thing the phone does not do is the import. A LinkedIn
 * `Connections.csv` arrives by email, as a file, and reading a file would mean
 * a document picker and a filesystem module — two native dependencies, a new
 * native build, and a store resubmission, for something that is done once.
 * So the card hands that one step to the work desk and says so plainly.
 *
 * shortcut: no CSV import on the phone, by the reasoning above. Upgrade when
 * the app is being rebuilt natively for another reason anyway.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, Text, View } from 'react-native';
import { call, getDoc, queryDocs } from '../api';
import { BoosterIcon, LinkIcon, UsersIcon } from '../components/Icons';
import { Btn, Chips, Empty, Field, Lede, Page, SectionTitle, SkeletonList, Stagger, Tag } from '../components/kit';
import { useKept } from '../kept';
import { useDb } from '../store';
import { C } from '../theme';
import { openVexa } from '../web';

type Route = 'linkedin' | 'instagram' | 'facebook' | 'x' | 'whatsapp' | 'email' | 'web';
type Person = { name: string; company: string; title: string; url: string; route: Route; how: string };
type Hit = {
  person: Person;
  warmth: 'yours' | 'web';
  why: string;
  opener: string;
  through: { name: string; company: string; title: string; url: string; route: Route } | null;
};
type Search = { ask: string; networkSize: number; hits: Hit[]; atMs: number };
type Network = { people: number; importedAtMs: number | null };

/** What the button on a row says, by where the row leads. */
const DOOR: Record<Route, string> = {
  linkedin: 'Open LinkedIn profile',
  instagram: 'Open Instagram profile',
  facebook: 'Open Facebook profile',
  x: 'Open X profile',
  whatsapp: 'Open WhatsApp',
  email: 'Write the email',
  web: 'Open the page',
};

const EXAMPLES = [
  'Get me an internship at Google',
  'Find me a supplier for packaging in Lahore',
  'Who can introduce me to a bank for a business account',
];

export default function Booster() {
  const { account, me } = useDb();
  // The same rule the rest of the app reads a workspace document by: the house
  // owner's rows sit at the root, a customer's under their workspace.
  const base = account?.wid ? `workspaces/${account.wid}` : '';
  const can = Boolean(account && (account.wid || me.houseAdmin));
  const path = (rest: string) => (base ? `${base}/${rest}` : rest);

  const [ask, setAsk] = useState('');
  const [past, setPast, hadPast] = useKept<Array<Search & { docId: string }>>('booster.past', []);
  const [shown, setShown] = useState<Search | null>(null);
  const [network, setNetwork] = useKept<Network | null>('booster.network', null);
  const [first, setFirst] = useState(!hadPast);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!can || !account) return;
    const under = (rest: string) => (base ? `${base}/${rest}` : rest);
    try {
      const [rows, state] = await Promise.all([
        queryDocs<Search>(under('boosterSearches'), null, account, { orderBy: 'atMs', limit: 10 }),
        getDoc<Network>(under('boosterNetwork/state'), account).catch(() => null),
      ]);
      setPast(rows);
      setNetwork(state);
      setShown((already) => already ?? rows[0] ?? null);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read your searches.');
    } finally {
      setFirst(false);
    }
  }, [account, base, can]);

  useEffect(() => {
    void load();
  }, [load]);

  async function work(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reach Vexa. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function search() {
    if (!account || !ask.trim()) return;
    const done = await call<{ ok: boolean; id: string }>('boosterSearch', { ask: ask.trim() }, account);
    const row = await getDoc<Search>(path(`boosterSearches/${done.id}`), account);
    if (row) setShown(row);
    setAsk('');
    await load();
  }

  function forget() {
    Alert.alert('Delete your connections?', 'Vexa will keep nothing from your LinkedIn export. Searches will fall back to the web only.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          void work(async () => {
            if (!account) return;
            await call('boosterForgetNetwork', {}, account);
            await load();
          }),
      },
    ]);
  }

  if (!can) {
    return (
      <Page>
        <Empty
          icon={<BoosterIcon size={30} />}
          title="Booster needs your workspace"
          line="Finish setting up your business in Vexa and Booster will open here."
        />
      </Page>
    );
  }

  return (
    <Page>
      <Lede text="Say what you want. Booster looks through your own connections first, then searches the web for the people whose job is the thing you are asking for — and writes the first message for each one." />

      <Field
        label="What do you want?"
        value={ask}
        onChangeText={(v) => setAsk(v.slice(0, 600))}
        locked={busy}
        multiline
        lines={3}
        placeholder="Get me an internship at Google"
      />
      <Btn
        label={busy ? 'Connecting the dots…' : 'Find the way in'}
        busy={busy}
        disabled={!ask.trim()}
        onPress={() => void work(search)}
      />
      {busy ? <Lede text="This takes a few minutes. Leave the screen open." /> : null}
      <Chips items={EXAMPLES} on={[]} onToggle={(v) => setAsk(v)} />

      <SectionTitle text="Your network" />
      <Lede text="Booster already searches everyone your desk has messaged, everyone your connected mailbox corresponds with (who and when only, never the contents of an email), and the people who keep commenting on your posts. It ranks by how well you actually know someone, so the warmest door comes first." />
      <Lede
        text={
          network?.people
            ? `Your LinkedIn export adds ${network.people} more ${network.people === 1 ? 'connection' : 'connections'}.`
            : 'Your LinkedIn export would add the rest. LinkedIn gives nobody else access to your connection list, so you hand it over yourself — and the file has to be dropped on a computer, not a phone.'
        }
      />
      <Btn
        kind="ghost"
        icon={<UsersIcon size={17} />}
        label={network?.people ? 'Replace them in the work desk' : 'Add your connections in the work desk'}
        onPress={() => openVexa('/dashboard/social/booster')}
      />
      {network?.people ? <Btn kind="danger" small label="Delete my connections" disabled={busy} onPress={forget} /> : null}

      {error ? (
        <>
          <Text accessibilityRole="alert" style={{ color: C.text, marginTop: 10 }}>
            {error}
          </Text>
          <Btn kind="ghost" label="Try again" disabled={busy} onPress={() => void load()} />
        </>
      ) : null}

      {first && !error ? <SkeletonList rows={3} /> : null}

      {shown ? (
        <>
          <SectionTitle text={shown.ask} />
          {(shown.hits ?? []).length === 0 ? (
            <Empty
              icon={<BoosterIcon size={30} />}
              title="Nobody worth sending you to"
              line={
                shown.networkSize
                  ? 'Neither your connections nor the web turned up a real person for this one. Say it another way — name the company, the city or the job.'
                  : 'With none of your connections loaded there was only the web to search, and it turned up nobody real. Add your connections and ask again.'
              }
            />
          ) : (
            (shown.hits ?? []).map((h, i) => <HitCard key={`${h.person.url}-${i}`} hit={h} index={i} />)
          )}
        </>
      ) : null}

      {past.length > 1 ? (
        <>
          <SectionTitle text="Earlier searches" />
          {past
            .filter((p) => p.ask !== shown?.ask)
            .map((p) => (
              <Btn key={p.docId} small kind="ghost" label={p.ask} disabled={busy} onPress={() => setShown(p)} />
            ))}
        </>
      ) : null}
    </Page>
  );
}

function HitCard({ hit, index }: { hit: Hit; index: number }) {
  const { person, through } = hit;
  const where = [person.title, person.company].filter(Boolean).join(' · ');
  return (
    <Stagger index={index} style={{ gap: 7, marginVertical: 9 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ color: C.text, fontSize: 16, fontWeight: '800' }}>{person.name}</Text>
        <Tag text={hit.warmth === 'yours' ? 'In your network' : 'Found on the web'} tone={hit.warmth === 'yours' ? 'lime' : 'dim'} />
      </View>
      {where ? <Text style={{ color: C.textDim }}>{where}</Text> : null}
      {hit.why ? <Text style={{ color: C.textDim }}>{hit.why}</Text> : null}
      {through ? (
        <Text style={{ color: C.green }}>
          You do not know them. The nearest person you do know: {through.name}
          {through.company ? ` at ${through.company}` : ''} — ask them first.
        </Text>
      ) : null}
      {hit.opener ? (
        <Text selectable style={{ color: C.text, lineHeight: 20 }}>
          {hit.opener}
        </Text>
      ) : null}
      {person.url ? (
        <Btn
          small
          kind="ghost"
          icon={<LinkIcon size={16} />}
          label={DOOR[person.route] ?? 'Open the page'}
          onPress={() => void Linking.openURL(person.url).catch(() => Alert.alert('Could not open that link'))}
        />
      ) : null}
      {through?.url ? (
        <Btn
          small
          kind="ghost"
          label={`Message ${through.name} first`}
          onPress={() => void Linking.openURL(through.url).catch(() => Alert.alert('Could not open that link'))}
        />
      ) : null}
    </Stagger>
  );
}
