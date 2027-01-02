/**
 * The content desk, on the phone.
 *
 * Until now this screen opened a browser, which meant signing in again on a
 * phone to do the one thing a phone is good for: looking at a piece of work and
 * saying yes or no to it. So it is a screen now.
 *
 * It reads the same `socialPosts` the work desk reads and calls the same
 * callables it calls — approve, ask for changes, post now, throw away. Nothing
 * here is a copy of the data: a piece approved here is approved there.
 *
 * What it deliberately does not do is everything the console does. Writing a
 * month's strategy, drawing a picture over again, editing a caption word by
 * word on a 6-inch screen — those stay on the desk. Waiting work, read and
 * decided, is the phone's job.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { call, queryDocs, type Account } from '../api';
import Glass from '../components/Glass';
import { ContentIcon, PlayIcon, SparkleIcon } from '../components/Icons';
import {
  Btn,
  Confirm,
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
import Tip from '../components/Tip';
import { useKept } from '../kept';
import { useDb } from '../store';
import { C, R } from '../theme';

type Media = { kind?: string; url?: string | null; provider?: string; slide?: number };

type Post = {
  docId: string;
  date?: string;
  format?: string;
  angle?: string;
  status?: string;
  caption?: string;
  /** A network's own words, where it has some: those go out there, not `caption`. */
  captions?: Record<string, string> | null;
  hashtags?: string[];
  targets?: string[];
  scheduled?: boolean;
  media?: Media[];
  script?: { hook?: string; voiceover?: string; cta?: string } | null;
};

/** The statuses the phone shows, and what each one is called out loud. */
const WAITING = 'awaiting_approval';
const STATUS_WORD: Record<string, string> = {
  awaiting_approval: 'Waiting for you',
  approved: 'Approved',
  scheduled: 'Scheduled',
  publishing: 'Going out',
  published: 'Posted',
  failed: 'Did not go out',
  draft: 'Being written',
  changes_requested: 'Being changed',
};

const FORMAT_WORD: Record<string, string> = {
  reel: 'Reel',
  video: 'Video',
  carousel: 'Carousel',
  image: 'Picture',
  story: 'Story',
  text: 'Post',
};

export default function ContentDesk() {
  const { account, me } = useDb();
  const base = account?.wid ? `workspaces/${account.wid}` : '';
  const can = Boolean(account && (account.wid || me.houseAdmin));

  const [posts, setPosts, hadPosts] = useKept<Post[]>('content.posts', []);
  const [first, setFirst] = useState(!hadPosts);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Post | null>(null);
  const [toast, say] = useToast();

  const load = useCallback(async () => {
    if (!account) return;
    try {
      const rows = await queryDocs<Post>(base ? `${base}/socialPosts` : 'socialPosts', null, account, {
        orderBy: 'date',
        limit: 40,
      });
      // Waiting work first, whatever its day: that is the only thing on this
      // screen somebody has to do something about.
      const rank = (p: Post) => (p.status === WAITING ? 0 : p.status === 'published' ? 2 : 1);
      setPosts([...rows].sort((a, b) => rank(a) - rank(b) || (b.date ?? '').localeCompare(a.date ?? '')));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read your content.');
    } finally {
      setFirst(false);
    }
  }, [account, base]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!can) {
    return (
      <Page>
        <Empty
          icon={<ContentIcon size={30} color={C.lime} />}
          title="Your content opens with your workspace"
          line="Finish setting up your business in Vexa and everything your team writes shows up here."
        />
      </Page>
    );
  }

  const waiting = posts.filter((p) => p.status === WAITING);
  const rest = posts.filter((p) => p.status !== WAITING);

  return (
    <Page>
      <Tip
        id="content.waiting"
        point="down"
        text="Tap any card to read it. Nothing goes out until you approve it — or ask for a change in a sentence."
      />
      <Lede text="Everything your team has written. What is waiting for you is at the top — read it, then approve it, ask for a change, or post it right now." />

      {first ? (
        <SkeletonList rows={3} />
      ) : error ? (
        <ErrorNote onRetry={() => void load()} line={error} />
      ) : posts.length === 0 ? (
        <Empty
          icon={<SparkleIcon size={28} />}
          title="Nothing written yet"
          line="Your team writes on its own each day once your business and your accounts are set up."
        />
      ) : (
        <>
          {waiting.length > 0 && (
            <>
              <SectionTitle text="WAITING FOR YOU" right={<Tag text={`${waiting.length}`} tone="lime" />} />
              {waiting.map((p, i) => (
                <PostCard key={p.docId} post={p} index={i} onOpen={() => setOpen(p)} />
              ))}
            </>
          )}
          {rest.length > 0 && (
            <>
              <SectionTitle text="EVERYTHING ELSE" right={<Tag text={`${rest.length}`} />} />
              {rest.map((p, i) => (
                <PostCard key={p.docId} post={p} index={i} onOpen={() => setOpen(p)} />
              ))}
            </>
          )}
        </>
      )}

      {open && account ? (
        <PostSheet
          post={open}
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

function PostCard({ post, index, onOpen }: { post: Post; index: number; onOpen: () => void }) {
  const cover = (post.media ?? []).find((m) => m.url);
  const hook = post.script?.hook || post.caption || post.angle || 'Untitled';
  return (
    <Stagger index={index}>
      <Glass style={s.card} onPress={onOpen}>
        <View style={s.row}>
          {cover?.url ? (
            <View style={s.thumbWrap}>
              <Image source={{ uri: cover.url }} style={s.thumb} resizeMode="cover" />
              {cover.kind === 'video' ? (
                <View style={s.play}>
                  <PlayIcon size={16} />
                </View>
              ) : null}
            </View>
          ) : (
            <View style={[s.thumbWrap, s.noThumb]}>
              <ContentIcon size={20} color={C.textDim} />
            </View>
          )}
          <View style={s.grow}>
            <Text style={s.hook} numberOfLines={2}>
              {hook}
            </Text>
            <Text style={s.meta}>
              {FORMAT_WORD[post.format ?? ''] ?? 'Post'}
              {post.date ? ` · ${post.date}` : ''}
              {post.targets?.length ? ` · ${post.targets.join(', ')}` : ''}
            </Text>
          </View>
          <Tag
            text={STATUS_WORD[post.status ?? ''] ?? post.status ?? ''}
            tone={post.status === WAITING ? 'lime' : post.status === 'failed' ? 'warn' : 'dim'}
          />
        </View>
      </Glass>
    </Stagger>
  );
}

/** One piece, in full, with the three decisions that can be made about it. */
function PostSheet({
  post,
  account,
  onClose,
  onDone,
}: {
  post: Post;
  account: Account;
  onClose: () => void;
  onDone: (line: string) => void;
}) {
  const [busy, setBusy] = useState('');
  const [asking, setAsking] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [kill, setKill] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [error, setError] = useState('');
  const cover = (post.media ?? []).find((m) => m.url);

  async function run(what: string, go: () => Promise<string>) {
    setBusy(what);
    setError('');
    try {
      onDone(await go());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not go through.');
    } finally {
      setBusy('');
    }
  }

  const approve = (now: boolean) =>
    run(now ? 'now' : 'approve', async () => {
      const res = await call<{ ok: boolean; status?: string; dueAtMs?: number; published?: number }>(
        'adminReviewSocialPost',
        { postId: post.docId, approve: true, ...(now ? { publishNow: true } : {}) },
        account,
      );
      if (res.published) return `Posted to ${res.published} place${res.published === 1 ? '' : 's'}.`;
      if (res.dueAtMs) return `Approved — it goes out on ${new Date(res.dueAtMs).toLocaleDateString('en-GB')}.`;
      return 'Approved. It goes out at your posting time.';
    });

  const change = () =>
    run('change', async () => {
      await call(
        'adminRequestSocialChanges',
        // The whole piece: on a phone nobody picks which stage to redo, and the
        // backend only reruns what the words actually touch.
        { postId: post.docId, feedback: feedback.trim(), scope: ['script', 'caption'] },
        account,
      );
      return 'Sent back with your note. Your team is rewriting it.';
    });

  return (
    <>
      <Sheet open onClose={onClose} title={FORMAT_WORD[post.format ?? ''] ?? 'Post'}>
        {cover?.url ? <Image source={{ uri: cover.url }} style={s.big} resizeMode="cover" /> : null}

        {post.script?.hook ? (
          <>
            <SectionTitle text="THE FIRST THREE SECONDS" />
            <Text style={s.body}>{post.script.hook}</Text>
          </>
        ) : null}
        {post.script?.voiceover ? (
          <>
            <SectionTitle text="WHAT IT SAYS" />
            <Text style={s.body}>{post.script.voiceover}</Text>
          </>
        ) : null}
        {post.caption ? (
          <>
            <SectionTitle text="THE CAPTION" />
            <Text style={s.body}>{post.caption}</Text>
            {post.hashtags?.length ? <Text style={s.meta}>{post.hashtags.map((h) => `#${h}`).join(' ')}</Text> : null}
          </>
        ) : null}
        {Object.entries(post.captions ?? {})
          .filter(([, words]) => words && words !== post.caption)
          .map(([network, words]) => (
            <View key={network}>
              <SectionTitle text={`ON ${network.toUpperCase()}`} />
              <Text style={s.body}>{words}</Text>
            </View>
          ))}

        {error ? <Text style={s.error}>{error}</Text> : null}
        <Btn
          kind="ghost"
          label="Report unsafe content"
          onPress={() => setReporting(true)}
          disabled={Boolean(busy)}
          full
        />

        {post.status === WAITING ? (
          asking ? (
            <>
              <Field
                label="What should change?"
                value={feedback}
                onChangeText={setFeedback}
                placeholder="Say it the way you would say it to a person"
                multiline
              />
              <Btn
                label={busy === 'change' ? 'Sending it back…' : 'Send it back'}
                onPress={() => void change()}
                disabled={!feedback.trim() || Boolean(busy)}
                full
              />
              <Btn kind="ghost" label="Never mind" onPress={() => setAsking(false)} full />
            </>
          ) : (
            <>
              <Btn label={busy === 'approve' ? 'Approving…' : 'Approve it'} onPress={() => void approve(false)} disabled={Boolean(busy)} full />
              <Btn
                kind="ghost"
                label={busy === 'now' ? 'Posting…' : 'Post it now'}
                onPress={() => void approve(true)}
                disabled={Boolean(busy)}
                full
              />
              <Btn kind="ghost" label="Ask for a change" onPress={() => setAsking(true)} disabled={Boolean(busy)} full />
              <Btn kind="ghost" label="Throw it away" onPress={() => setKill(true)} disabled={Boolean(busy)} full />
            </>
          )
        ) : (
          <Text style={s.meta}>{STATUS_WORD[post.status ?? ''] ?? post.status}</Text>
        )}
      </Sheet>

      {kill ? (
        <Confirm
          open
          title="Throw this piece away?"
          line="It is deleted for good. Your team writes the day's piece again on its own."
          cta="Throw it away"
          danger
          onCancel={() => setKill(false)}
          onConfirm={() => {
            setKill(false);
            void run('kill', async () => {
              await call('adminDeleteSocialPost', { postId: post.docId }, account);
              return 'Thrown away.';
            });
          }}
        />
      ) : null}
      {reporting ? (
        <Confirm
          open
          title="Report this content?"
          line="Your report goes to Vexa for human review. Unpublished content will be held from future posting."
          cta={busy === 'report' ? 'Sending…' : 'Send report'}
          onCancel={() => setReporting(false)}
          onConfirm={() => {
            setReporting(false);
            void run('report', async () => {
              const result = await call<{ message: string }>(
                'socialReportPost',
                { postId: post.docId, reason: 'other', detail: 'User reported this generated content as unsafe.' },
                account,
              );
              return result.message;
            });
          }}
        />
      ) : null}
    </>
  );
}

const s = StyleSheet.create({
  card: { padding: 12, borderRadius: R.lg, marginBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1 },
  thumbWrap: { width: 54, height: 54, borderRadius: 12, overflow: 'hidden' },
  noThumb: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.06)' },
  thumb: { width: '100%', height: '100%' },
  play: { position: 'absolute', right: 4, bottom: 4 },
  hook: { color: C.text, fontWeight: '700', lineHeight: 20 },
  meta: { color: C.textDim, fontSize: 12.5, marginTop: 4, lineHeight: 18 },
  body: { color: C.text, lineHeight: 22, marginBottom: 4 },
  big: { width: '100%', height: 200, borderRadius: R.lg, marginBottom: 12 },
  error: { color: '#FF7A7A', marginTop: 10, lineHeight: 20 },
});
