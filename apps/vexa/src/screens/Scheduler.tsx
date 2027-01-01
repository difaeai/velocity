/**
 * The content scheduler: a month in front of you, and one button that posts.
 *
 * The calendar existed, on the web console (`app/(app)/dashboard/social/calendar`),
 * which is no use to somebody holding a phone — the question "what is going out
 * this week, and where?" is exactly a phone question. So it is a screen here
 * now, split the way the question is actually asked: a calendar on one side,
 * and what can go out right now on the other.
 *
 * It reads the same `socialPosts` the Content desk reads — the same cache key,
 * so opening one after the other costs no round trip — and calls the same two
 * callables the console calls:
 *   `adminReviewSocialPost`  approve a piece, optionally straight out, with the
 *                            networks you picked
 *   `adminPublishSocialPost` send an already-approved piece now
 *
 * What it cannot do is move a piece to a different day: the backend fixes a
 * piece's day when the team plans it, and `adminReviewSocialPost` takes no new
 * time. Rather than draw a date picker that silently does nothing, the calendar
 * says which day each piece belongs to and leaves moving it to the desk.
 * shortcut: add `publishAtMs` to that callable's schema and this screen grows a
 * "move to another day" button; it needs a functions deploy, so it waits.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { call, queryDocs } from '../api';
import Glass from '../components/Glass';
import { CalendarIcon, CheckCircleIcon, ClockIcon, SendIcon } from '../components/Icons';
import Tip from '../components/Tip';
import {
  Btn,
  Chips,
  Empty,
  ErrorNote,
  Lede,
  Page,
  PlatformMark,
  SectionTitle,
  Segment,
  SkeletonList,
  Stagger,
  Tag,
  useToast,
} from '../components/kit';
import { useKept } from '../kept';
import { PLATFORMS as APP_PLATFORMS, useDb, type Platform as AppPlatform } from '../store';
import { C, R } from '../theme';

/** The same row the Content desk reads, so the two share one cache. */
type Post = {
  docId: string;
  date?: string;
  format?: string;
  angle?: string;
  status?: string;
  caption?: string;
  targets?: string[];
  scheduled?: boolean;
  publishAtMs?: number | null;
};

/**
 * Which networks take which format, and which the team may post to on its own.
 * Mirrors `PLATFORM_FORMATS` and `postsOnItsOwn` in
 * `backend/functions/src/social/types.ts` — offering a network that would be
 * dropped on the way out is worse than not offering it. Keep the two in step.
 */
const TAKES: Record<string, string[]> = {
  facebook: ['reel', 'video', 'carousel', 'post', 'story'],
  instagram: ['reel', 'carousel', 'post', 'story'],
  youtube: ['reel', 'video'],
  threads: ['reel', 'post', 'carousel'],
  linkedin: ['reel', 'post'],
  pinterest: ['reel', 'video', 'post'],
  // TikTok needs that person's own yes on each post, and X charges per post
  // through the API, so neither is posted to automatically. Both are done from
  // the piece's own screen on the desk.
};

const FORMAT_WORD: Record<string, string> = {
  reel: 'Reel',
  video: 'Video',
  carousel: 'Carousel',
  post: 'Post',
  story: 'Story',
  image: 'Picture',
};

const WAITING = 'awaiting_approval';
/** Statuses that are still going somewhere, as opposed to done or abandoned. */
const OUTBOUND = ['approved', 'ready', 'scheduled', 'publishing', 'failed'];

const STATUS_WORD: Record<string, string> = {
  awaiting_approval: 'Waiting for you',
  approved: 'Approved',
  ready: 'Approved',
  scheduled: 'Scheduled',
  publishing: 'Going out',
  published: 'Posted',
  failed: 'Did not go out',
  draft: 'Being written',
  planning: 'Being planned',
  changes_requested: 'Being changed',
};

const TONE: Record<string, 'lime' | 'green' | 'dim' | 'warn' | 'bad'> = {
  awaiting_approval: 'warn',
  scheduled: 'lime',
  published: 'green',
  failed: 'bad',
};

/** YYYY-MM-DD, n days from today, in this phone's own day. */
function dayKey(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const DAYS_SHOWN = 28;
const SPAN = Array.from({ length: DAYS_SHOWN }, (_, i) => dayKey(i));

const prettyDate = (iso: string) => {
  if (iso === SPAN[0]) return 'Today';
  if (iso === SPAN[1]) return 'Tomorrow';
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
};

const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/* ───────────────────────────── one day in the grid ───────────────────────────── */

function DayCell({ iso, posts, on, onPress }: { iso: string; posts: Post[]; on: boolean; onPress: () => void }) {
  const d = new Date(`${iso}T00:00:00`);
  const waiting = posts.some((p) => p.status === WAITING);
  const done = posts.length > 0 && posts.every((p) => p.status === 'published');

  return (
    <Pressable onPress={onPress} style={({ pressed }) => [st.cell, on && st.cellOn, pressed && { opacity: 0.7 }]}>
      <Text style={[st.cellDow, on && { color: C.lime }]}>{d.toLocaleDateString('en-GB', { weekday: 'narrow' })}</Text>
      <Text style={[st.cellNum, on && { color: C.lime }]}>{d.getDate()}</Text>
      <View style={st.dots}>
        {posts.slice(0, 3).map((p) => (
          <View
            key={p.docId}
            style={[
              st.dot,
              { backgroundColor: p.status === WAITING ? '#FFC24B' : p.status === 'published' ? C.green : C.lime },
            ]}
          />
        ))}
        {posts.length === 0 ? <View style={[st.dot, st.dotEmpty]} /> : null}
      </View>
      {waiting && !done ? <View style={st.cellFlag} /> : null}
    </Pressable>
  );
}

/* ───────────────────────────── one piece ───────────────────────────── */

function Piece({
  post,
  connected,
  busy,
  onApprove,
  onPostNow,
  onTargets,
}: {
  post: Post;
  /** The platforms this workspace has actually connected. */
  connected: string[];
  busy: string;
  onApprove: (targets: string[]) => void;
  onPostNow: (targets: string[]) => void;
  onTargets: (targets: string[]) => void;
}) {
  const format = post.format ?? 'post';
  // Only networks that are connected AND can take this format are offered.
  const offered = connected.filter((p) => (TAKES[p] ?? []).includes(format));
  const picked = (post.targets ?? []).filter((t) => offered.includes(t));
  const live = post.status === 'published';
  const mine = busy === post.docId;

  const toggle = (name: string) => {
    const key = offered.find((p) => label(p) === name);
    if (!key) return;
    onTargets(picked.includes(key) ? picked.filter((p) => p !== key) : [...picked, key]);
  };

  return (
    <Glass style={st.piece} radius={R.lg} lit={post.status === WAITING}>
      <View style={st.pieceInner}>
        <View style={st.pieceHead}>
          <Tag text={FORMAT_WORD[format] ?? format} />
          <Text style={st.pieceWhen}>
            {post.publishAtMs ? clock(post.publishAtMs) : post.date ? prettyDate(post.date) : 'No day set'}
          </Text>
          <View style={{ flex: 1 }} />
          <Tag text={STATUS_WORD[post.status ?? ''] ?? post.status ?? ''} tone={TONE[post.status ?? ''] ?? 'dim'} />
        </View>

        <Text style={st.pieceTitle} numberOfLines={2}>
          {post.angle || post.caption || 'Untitled piece'}
        </Text>

        <Text style={st.pieceLabel}>WHERE IT GOES</Text>
        {offered.length === 0 ? (
          <Text style={st.pieceNone}>
            No connected network takes a {FORMAT_WORD[format]?.toLowerCase() ?? format}. Connect one that does, or let
            the desk change the format.
          </Text>
        ) : (
          <>
            <Chips
              items={offered.map(label)}
              on={picked.map(label)}
              onToggle={toggle}
              icons={Object.fromEntries(
                offered.map((p) => [label(p), <PlatformMark key={p} k={p as AppPlatform} size={14} />]),
              )}
            />
            {picked.length === 0 ? <Text style={st.pieceNone}>Pick at least one network.</Text> : null}
          </>
        )}

        {live ? null : (
          <View style={st.pieceActions}>
            {post.status === WAITING ? (
              <Btn
                small
                kind="ghost"
                label="Approve for its day"
                disabled={mine || !picked.length}
                onPress={() => onApprove(picked)}
              />
            ) : null}
            <Btn
              small
              icon={<SendIcon size={15} color="#0A1206" />}
              label={mine ? 'Posting…' : 'Post now'}
              busy={mine}
              disabled={mine || !picked.length}
              onPress={() => onPostNow(picked)}
            />
          </View>
        )}
      </View>
    </Glass>
  );
}

/** A platform's name as a person says it. Chips work in labels, not keys. */
function label(platform: string): string {
  return platform === 'x' ? 'X' : platform === 'tiktok' ? 'TikTok' : platform === 'youtube' ? 'YouTube' : platform === 'linkedin' ? 'LinkedIn' : platform[0].toUpperCase() + platform.slice(1);
}

/* ───────────────────────────── the screen ───────────────────────────── */

export default function Scheduler({ onOpen }: { onOpen: (title: string) => void }) {
  const { account, me } = useDb();
  const base = account?.wid ? `workspaces/${account.wid}` : '';
  const can = Boolean(account && (account.wid || me.houseAdmin));

  const [half, setHalf] = useState<'calendar' | 'now'>('calendar');
  // The Content desk's own key: whichever screen you open first fills both.
  const [posts, setPosts, hadPosts] = useKept<Post[]>('content.posts', []);
  const [accounts, setAccounts] = useKept<string[] | null>('scheduler.connected', null);
  const [day, setDay] = useState(SPAN[0]);
  const [first, setFirst] = useState(!hadPosts);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [toast, say] = useToast();

  const load = useCallback(async () => {
    if (!account) return;
    try {
      const [rows, live] = await Promise.all([
        queryDocs<Post>(base ? `${base}/socialPosts` : 'socialPosts', null, account, { orderBy: 'date', limit: 60 }),
        call<{ platforms: Array<{ platform: string; active: { status: string } | null }> }>(
          'vexaListSocialProfiles',
          {},
          account,
        ).catch(() => null),
      ]);
      setPosts(rows);
      if (live) setAccounts(live.platforms.filter((p) => p.active?.status === 'connected').map((p) => p.platform));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read your schedule.');
    } finally {
      setFirst(false);
    }
  }, [account, base, setPosts, setAccounts]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Day → what is on it. Built once per change rather than per cell. */
  const byDay = useMemo(() => {
    const map = new Map<string, Post[]>();
    for (const p of posts) {
      if (!p.date) continue;
      map.set(p.date, [...(map.get(p.date) ?? []), p]);
    }
    return map;
  }, [posts]);

  /** What could go out right now: waiting on you, or approved and not yet gone. */
  const outbound = useMemo(
    () => posts.filter((p) => p.status === WAITING || OUTBOUND.includes(p.status ?? '')),
    [posts],
  );

  // Nothing is connected until the list says so; an empty answer is an answer.
  const connected = accounts ?? [];

  /** Remember a platform choice locally so the chips answer at once; the
   *  server is told when the piece is approved or posted. */
  const setTargets = (post: Post, targets: string[]) =>
    setPosts((all) => all.map((p) => (p.docId === post.docId ? { ...p, targets } : p)));

  async function act(post: Post, targets: string[], now: boolean) {
    if (!account) return;
    setBusy(post.docId);
    setError('');
    try {
      if (post.status === WAITING) {
        const res = await call<{ published?: number; dueAtMs?: number }>(
          'adminReviewSocialPost',
          { postId: post.docId, approve: true, targets, ...(now ? { publishNow: true } : {}) },
          account,
        );
        say(
          res.published
            ? `Posted to ${res.published} place${res.published === 1 ? '' : 's'}.`
            : res.dueAtMs
              ? `Approved — it goes out on ${new Date(res.dueAtMs).toLocaleDateString('en-GB')}.`
              : 'Approved. It goes out at your posting time.',
        );
      } else {
        const res = await call<{ published?: number; failed?: number }>(
          'adminPublishSocialPost',
          { postId: post.docId, platforms: targets },
          account,
        );
        say(
          res.published
            ? `Posted to ${res.published} place${res.published === 1 ? '' : 's'}.`
            : 'None of the networks took it. Open it on the desk to see why.',
        );
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not go through.');
    } finally {
      setBusy('');
    }
  }

  if (!can) {
    return (
      <Page>
        <Empty
          icon={<CalendarIcon size={30} color={C.lime} />}
          title="Your schedule opens with your workspace"
          line="Finish setting up your business in Vexa and everything your team has planned shows up here."
        />
      </Page>
    );
  }

  const onThisDay = byDay.get(day) ?? [];

  return (
    <Page>
      <Tip
        id="scheduler.half"
        point="down"
        text="Two halves: the calendar shows what is booked, Post now sends something out this minute."
      />

      <Segment
        items={[
          { key: 'calendar', label: 'Calendar' },
          { key: 'now', label: `Post now${outbound.length ? ` · ${outbound.length}` : ''}` },
        ]}
        value={half}
        onChange={setHalf}
      />

      {error ? <ErrorNote onRetry={() => void load()} line={error} /> : null}
      {first ? <SkeletonList rows={3} /> : null}

      {!first && connected.length === 0 ? (
        <Empty
          icon={<CheckCircleIcon size={26} />}
          title="No network connected yet"
          line="A schedule needs somewhere to post to. Connect Instagram, Facebook or another account and every piece below gets its buttons."
          cta="Connected Accounts"
          onCta={() => onOpen('Connected Accounts')}
        />
      ) : null}

      {!first && half === 'calendar' ? (
        <>
          <Lede text="The next four weeks, as your team has them planned. A dot is a piece: amber is waiting for you, lime is booked, green has gone out." />

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.strip}>
            {SPAN.map((iso) => (
              <DayCell key={iso} iso={iso} posts={byDay.get(iso) ?? []} on={iso === day} onPress={() => setDay(iso)} />
            ))}
          </ScrollView>

          <SectionTitle
            text={prettyDate(day).toUpperCase()}
            right={<Tag text={`${onThisDay.length}`} tone={onThisDay.length ? 'lime' : 'dim'} />}
          />

          {onThisDay.length === 0 ? (
            <Empty
              icon={<ClockIcon size={26} />}
              title="Nothing booked for this day"
              line="Ask Vexa for a piece and her team plans it onto a day, or open the Content Team to see what is already written."
              cta="Content Team"
              onCta={() => onOpen('Content Team')}
            />
          ) : (
            onThisDay.map((p, i) => (
              <Stagger key={p.docId} index={i}>
                <Piece
                  post={p}
                  connected={connected}
                  busy={busy}
                  onTargets={(t) => setTargets(p, t)}
                  onApprove={(t) => void act(p, t, false)}
                  onPostNow={(t) => void act(p, t, true)}
                />
              </Stagger>
            ))
          )}
        </>
      ) : null}

      {!first && half === 'now' ? (
        <>
          <Lede text="Everything that can still go out: what is waiting for your yes, and what you have approved but not sent. Pick the networks, then post." />

          {outbound.length === 0 ? (
            <Empty
              icon={<SendIcon size={26} />}
              title="Nothing waiting to go out"
              line="Every piece your team has written is either posted or still being worked on."
              cta="Content Team"
              onCta={() => onOpen('Content Team')}
            />
          ) : (
            outbound.map((p, i) => (
              <Stagger key={p.docId} index={i}>
                <Piece
                  post={p}
                  connected={connected}
                  busy={busy}
                  onTargets={(t) => setTargets(p, t)}
                  onApprove={(t) => void act(p, t, false)}
                  onPostNow={(t) => void act(p, t, true)}
                />
              </Stagger>
            ))
          )}
        </>
      ) : null}

      {toast}
    </Page>
  );
}

const st = StyleSheet.create({
  strip: { gap: 8, paddingVertical: 10, paddingRight: 8 },
  cell: {
    width: 50,
    paddingVertical: 9,
    borderRadius: R.md,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: 'rgba(255,255,255,0.04)',
    alignItems: 'center',
    gap: 3,
  },
  cellOn: { borderColor: C.lime, backgroundColor: 'rgba(195,255,55,0.12)' },
  cellDow: { color: C.textFaint, fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  cellNum: { color: C.text, fontSize: 16, fontWeight: '800' },
  dots: { flexDirection: 'row', gap: 3, height: 7, alignItems: 'center' },
  dot: { width: 5, height: 5, borderRadius: 3 },
  dotEmpty: { backgroundColor: 'rgba(255,255,255,0.12)' },
  cellFlag: { position: 'absolute', top: 5, right: 5, width: 6, height: 6, borderRadius: 3, backgroundColor: '#FFC24B' },

  piece: { alignSelf: 'stretch', marginBottom: 10 },
  pieceInner: { padding: 14, gap: 9 },
  pieceHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pieceWhen: { color: C.textDim, fontSize: 11.5, fontWeight: '700' },
  pieceTitle: { color: C.text, fontSize: 14, fontWeight: '700', lineHeight: 19 },
  pieceLabel: { color: C.textFaint, fontSize: 10, fontWeight: '800', letterSpacing: 1.2, marginTop: 2 },
  pieceNone: { color: C.textDim, fontSize: 11.5, lineHeight: 16 },
  pieceActions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 2 },
});
