import React, { useEffect, useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { call } from '../api';
import { Btn, Field, Page, SectionTitle } from '../components/kit';
import PayCard from '../components/PayCard';
import { useKept } from '../kept';
import { useDb } from '../store';
import { C } from '../theme';

type Result = { name: string; platform: string; state: string; link?: string; reach?: number; measuredAt?: number };
type Campaign = {
  uid: string;
  wid: string;
  campaign: string;
  at: number;
  url: string;
  brief: string;
  sandbox: boolean;
  cancelled: boolean;
  results: Record<string, Result>;
};
type Desk = { balance: number; testBalance: number; targets: number; admin: boolean; rows: Campaign[]; more: boolean };
type Creator = {
  creator_username?: string;
  privacy_level_options?: string[];
  comment_disabled?: boolean;
  duet_disabled?: boolean;
  stitch_disabled?: boolean;
};
type Preview = { url: string; caption: string; rationale: string; creator: Creator | null };
const label = { color: C.text, lineHeight: 21 };
const dim = { color: C.textDim, lineHeight: 19 };
const newId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
const locator = (r: Campaign) => ({ uid: r.uid, wid: r.wid, campaign: r.campaign });

export default function Viral({ onMeet }: { onMeet: (goal: string) => void }) {
  const { account } = useDb();
  const [desk, setDesk] = useKept<Desk | null>('viral.desk', null);
  const [url, setUrl] = useState('');
  const [brief, setBrief] = useState('');
  const [pay, setPay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState<{ variant: string; value: Preview } | null>(null);
  const [privacy, setPrivacy] = useState('');
  const [permission, setPermission] = useState({ allowComment: false, allowDuet: false, allowStitch: false });
  const [confirm, setConfirm] = useState('');
  const lock = useRef(false);
  const pending = useRef({ key: '', id: '' });
  async function work(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'The campaign service could not be reached. Try again.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function load(after?: Campaign) {
    if (!account) return;
    const fresh = await call<Desk>('vexaViralDesk', { after: after ? locator(after) : undefined }, account);
    setDesk((old) => (after && old ? { ...fresh, rows: [...old.rows, ...fresh.rows] } : fresh));
  }
  useEffect(() => {
    void work(load);
  }, [account?.uid]);
  const enough = Math.max(desk?.balance ?? 0, desk?.testBalance ?? 0) >= 50;
  const action = (name: string, fn: () => Promise<void>) => (
    <Btn small kind="ghost" disabled={busy} label={name} onPress={() => void work(fn)} />
  );
  return (
    <Page>
      <SectionTitle text="Reel campaign" />
      <Text style={label}>
        Give your team a public Instagram reel and a brand brief. The team creates an original version for each
        connected distribution profile that supports reels.
      </Text>
      <Text style={dim}>
        Each source reel costs $50 in credits. The distribution team reviews each version before publishing. Check
        reported reach below. Reach and sales depend on how viewers respond.
      </Text>
      {desk && (
        <>
          <Text style={label}>
            Campaign credits · ${desk.balance}
            {desk.testBalance ? ' · $' + desk.testBalance + ' in store test credits' : ''}
          </Text>
          <Text style={dim}>
            {desk.targets} connected distribution {desk.targets === 1 ? 'profile' : 'profiles'}
          </Text>
          <Btn label="Add $50 in campaign credits" disabled={busy || !desk.targets} onPress={() => setPay(true)} />
          {enough && (
            <>
              <Field
                label="Published Instagram reel"
                placeholder="https://www.instagram.com/reel/…"
                value={url}
                onChangeText={setUrl}
              />
              <Field
                label="Brand brief (optional for an accessible connected reel)"
                multiline
                value={brief}
                onChangeText={(s) => setBrief(s.slice(0, 1600))}
                placeholder="Describe the product, hook, audience and offer."
              />
              <Btn
                busy={busy}
                disabled={!desk.targets || !url.trim()}
                label={
                  desk.balance >= 50
                    ? 'Submit reel · spend $50 in credits'
                    : 'Generate store test previews · $50 test credits'
                }
                onPress={() =>
                  void work(async () => {
                    const signature = JSON.stringify([url.trim(), brief.trim()]);
                    if (pending.current.key !== signature) pending.current = { key: signature, id: newId() };
                    await call(
                      'vexaViralSubmit',
                      { url: url.trim(), brief: brief.trim(), requestId: pending.current.id },
                      account!,
                    );
                    setBrief('');
                    setUrl('');
                    pending.current = { key: '', id: '' };
                    await load();
                  })
                }
              />
            </>
          )}
          <SectionTitle text={desk.admin ? 'Distribution campaigns' : 'Your campaigns'} />
        </>
      )}
      {action('Refresh campaigns', () => load())}
      {desk?.rows.map((row) => (
        <View
          key={row.uid + row.campaign}
          style={{ marginVertical: 10, padding: 12, borderColor: C.border, borderWidth: 1, borderRadius: 14, gap: 7 }}
        >
          <Text selectable style={label}>
            {row.brief}
          </Text>
          {row.uid === account?.uid && (
            <Btn
              small
              kind="ghost"
              label="Discuss this reel with the team"
              onPress={() =>
                onMeet(
                  'Review my campaign for ' +
                    row.url +
                    '. Explain the creative strategy, reported reach and any sales evidence.',
                )
              }
            />
          )}
          {action('Open source reel', () => Linking.openURL(row.url))}
          {row.cancelled ? (
            <Text style={dim}>Cancelled · $50 returned to campaign credits</Text>
          ) : (
            <>
              {row.sandbox && <Text style={dim}>Store test campaign · preview only</Text>}
              {Object.entries(row.results).map(([variant, result]) => {
                const args = { ...locator(row), variant };
                const selected = review?.variant === variant ? review.value : null;
                return (
                  <View
                    key={variant}
                    style={{ borderTopWidth: 1, borderColor: C.borderSoft, paddingVertical: 8, gap: 5 }}
                  >
                    <Text style={label}>
                      {result.name} · {result.platform}
                    </Text>
                    <Text style={dim}>
                      {result.state}
                      {result.reach !== undefined ? ' · ' + result.reach + ' reached' : ''}
                      {result.measuredAt ? ' · ' + new Date(result.measuredAt).toLocaleDateString() : ''}
                    </Text>
                    {row.uid === account?.uid &&
                      ['ready', 'published', 'submitted', 'check network'].includes(result.state) &&
                      action('Watch your version', async () => {
                        const preview = await call<{ url: string }>(
                          'vexaViralPreview',
                          { campaign: row.campaign, variant },
                          account!,
                        );
                        await Linking.openURL(preview.url);
                      })}
                    {result.platform === 'tiktok' &&
                      result.state === 'submitted' &&
                      action('Check TikTok delivery', async () => {
                        await call('vexaViralInsights', args, account!);
                        await load();
                      })}
                    {result.link && action('Open network result', () => Linking.openURL(result.link!))}
                    {result.platform === 'instagram' &&
                      result.state === 'published' &&
                      action('Update reach', async () => {
                        await call('vexaViralInsights', args, account!);
                        await load();
                      })}
                    {desk.admin &&
                      result.state === 'failed' &&
                      action('Retry making this reel', async () => {
                        await call('vexaViralReview', { ...args, action: 'retry' }, account!);
                        await load();
                      })}
                    {desk.admin &&
                      ['check network', 'publishing'].includes(result.state) &&
                      action(
                        confirm === variant
                          ? 'Confirm I checked the profile and no post exists'
                          : 'Resolve unconfirmed delivery',
                        async () => {
                          if (confirm !== variant) {
                            setConfirm(variant);
                            return;
                          }
                          await call('vexaViralReview', { ...args, action: 'reset' }, account!);
                          setConfirm('');
                          await load();
                        },
                      )}
                    {desk.admin &&
                      result.state === 'ready' &&
                      action('Review version', async () => {
                        const value = await call<Preview>('vexaViralReview', { ...args, action: 'preview' }, account!);
                        setReview({ variant, value });
                        setPrivacy('');
                        setPermission({ allowComment: false, allowDuet: false, allowStitch: false });
                      })}
                    {selected && result.state === 'ready' && (
                      <>
                        {action('Watch the finished reel', () => Linking.openURL(selected.url))}
                        <Text style={dim}>{selected.rationale}</Text>
                        <Field
                          label="Publishing caption"
                          multiline
                          value={selected.caption}
                          onChangeText={(caption) =>
                            setReview({ variant, value: { ...selected, caption: caption.slice(0, 1800) } })
                          }
                        />
                        {selected.creator && (
                          <>
                            <Text style={label}>Paid partnership · TikTok visibility</Text>
                            {selected.creator.privacy_level_options
                              ?.filter((p) => p !== 'SELF_ONLY')
                              .map((p) => (
                                <Btn
                                  key={p}
                                  small
                                  kind={p === privacy ? 'primary' : 'ghost'}
                                  label={p}
                                  onPress={() => setPrivacy(p)}
                                />
                              ))}
                            {(['allowComment', 'allowDuet', 'allowStitch'] as const).map((flag, i) => (
                              <Btn
                                key={flag}
                                small
                                kind="ghost"
                                disabled={
                                  [
                                    selected.creator!.comment_disabled,
                                    selected.creator!.duet_disabled,
                                    selected.creator!.stitch_disabled,
                                  ][i]
                                }
                                label={['Comments', 'Duets', 'Stitches'][i] + (permission[flag] ? ' on' : ' off')}
                                onPress={() => setPermission((old) => ({ ...old, [flag]: !old[flag] }))}
                              />
                            ))}
                          </>
                        )}
                        {!row.sandbox && (
                          <Btn
                            disabled={busy || !selected.caption.trim() || (!!selected.creator && !privacy)}
                            label={'Approve and publish to ' + result.name}
                            onPress={() =>
                              void work(async () => {
                                await call(
                                  'vexaViralReview',
                                  {
                                    ...args,
                                    action: 'publish',
                                    caption: selected.caption,
                                    ...(selected.creator
                                      ? { tiktok: { privacy, ...permission, yourBrand: false, brandedContent: true } }
                                      : {}),
                                  },
                                  account!,
                                );
                                setReview(null);
                                await load();
                              })
                            }
                          />
                        )}
                      </>
                    )}
                  </View>
                );
              })}
              {row.uid === account?.uid &&
                Object.values(row.results).every((r) => ['queued', 'rendering', 'ready', 'failed'].includes(r.state)) &&
                action(
                  confirm === row.campaign ? 'Confirm cancellation and return credits' : 'Cancel before distribution',
                  async () => {
                    if (confirm !== row.campaign) {
                      setConfirm(row.campaign);
                      return;
                    }
                    await call('vexaViralCancel', { campaign: row.campaign }, account!);
                    setConfirm('');
                    await load();
                  },
                )}
            </>
          )}
        </View>
      ))}
      {desk?.more && action('Older campaigns', () => load(desk.rows[desk.rows.length - 1]))}
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: '#FFAAAA' }}>
          {error}
        </Text>
      )}
      {pay && (
        <PayCard
          open
          buying={{ kind: 'viral' }}
          amount={50}
          what="Go Viral campaign credits"
          onClose={() => setPay(false)}
          onPaid={() => {
            setPay(false);
            void work(() => load());
          }}
        />
      )}
    </Page>
  );
}
