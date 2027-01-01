/**
 * Talking to Vexa.
 *
 * The screen the whole app is named after, so it is laid out as a conversation
 * rather than a form: her answers in glass on the left under her face, yours in
 * lime on the right, the newest at the bottom, and the box pinned above the
 * keyboard instead of scrolling away behind it.
 *
 * What the home screen's goal box hands over is **sent**, not merely typed into
 * the box — a person who wrote their goal and pressed the arrow has already
 * asked once, and asking them to press send again read as the app ignoring
 * them.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { call } from '../api';
import { useEnter } from '../anim';
import Avatar from '../components/Avatar';
import Glass from '../components/Glass';
import { ChevronRight, SendIcon, SparkleIcon } from '../components/Icons';
import { Btn, Empty, LoadingBar, Sheet, Tag, TypingDots } from '../components/kit';
import Report, { type ReportTarget } from '../components/Report';
import { refuseContent } from '../safety';
import { useDb } from '../store';
import { C, R } from '../theme';
import { openVexa } from '../web';

type Session = { id: string; title: string };
type Turn = { id: string; question: string; answer: string; sequence: number; did?: string[]; work?: string };
type History<T> = { rows: T[]; next: string | null };
const newId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);

/** Something she was asked, on the right. */
function Yours({ text }: { text: string }) {
  const enter = useEnter(0, { y: 8, duration: 260 });
  return (
    <Animated.View style={[st.rowRight, enter]}>
      <View style={st.mine}>
        <Text selectable style={st.mineText}>
          {text}
        </Text>
      </View>
    </Animated.View>
  );
}

/** Her answer, on the left, under her face. */
function Hers({ children, first }: { children: React.ReactNode; first: boolean }) {
  const enter = useEnter(60, { y: 8, duration: 300 });
  return (
    <Animated.View style={[st.rowLeft, enter]}>
      <View style={st.face}>{first ? <Avatar size={28} /> : null}</View>
      <Glass style={st.hers} radius={R.md}>
        <View style={st.hersInner}>{children}</View>
      </Glass>
    </Animated.View>
  );
}

export default function AskVexa({ goal }: { goal?: string }) {
  const { account, me } = useDb();
  const canDraft = me.houseAdmin || me.plan === 'all' || me.plan === 'content';
  const [sessions, setSessions] = useState<Session[]>([]);
  const [more, setMore] = useState<string | null>(null);
  const [selected, select] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [older, setOlder] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [chats, setChats] = useState(false);
  /** What is being answered right now, so it shows as a bubble before it comes back. */
  const [asking, setAsking] = useState('');
  /** An X campaign is submitted on the web; the chat offers it rather than jumping there. */
  const [xBrief, setXBrief] = useState('');
  /** What Vexa refused to write, shown where her answer would have been. */
  const [refused, setRefused] = useState<{ asked: string; told: string } | null>(null);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const pending = useRef<{ sessionId: string; requestId: string; text: string } | null>(null);
  const lock = useRef(false);
  const feed = useRef<ScrollView>(null);

  const toEnd = () => requestAnimationFrame(() => feed.current?.scrollToEnd({ animated: true }));

  async function work(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Could not reach Vexa. Try again.'); }
    finally { lock.current = false; setBusy(false); }
  }

  async function list(after?: string) {
    if (!account) return;
    const page = await call<History<Session>>('vexaChatHistory', { after }, account);
    setSessions((previous) => after ? [...previous, ...page.rows] : page.rows);
    setMore(page.next);
  }

  async function show(sessionId: string, after?: string) {
    if (!account) return;
    const page = await call<History<Turn>>('vexaChatHistory', { sessionId, after }, account);
    setTurns((previous) => [...page.rows.reverse(), ...(after ? previous : [])]);
    select(sessionId); setOlder(page.next);
    if (!after) { setDraft(''); pending.current = null; toEnd(); }
  }

  /**
   * One message, start to finish. `text` is passed in rather than read from the
   * box so the goal handed over by the home screen takes the same path.
   */
  async function send(text: string) {
    if (!account || !text.trim()) return;
    const asked = text.trim();
    // The same rules the server runs, so the refusal is instant and nothing
    // refusable ever leaves the phone. `safety.ts` says why there are two copies.
    const no = refuseContent(asked);
    if (no) {
      setDraft('');
      setRefused({ asked, told: no.told });
      toEnd();
      return;
    }
    setRefused(null);
    if ((me.houseAdmin || me.plan === 'all' || me.plan === 'ads') &&
        /\b(?:x|twitter)\b/i.test(asked) && /\b(?:ads?|campaigns?|boost\w*|promot\w*|ishtihar)\b/i.test(asked)) {
      // X is the one campaign this app cannot finish: the submission runs on
      // the web. Saying so beats a browser opening by itself.
      setXBrief(asked.slice(0, 2000));
      return;
    }
    const sessionId = selected || newId();
    select(sessionId);
    const prior = pending.current;
    const request = prior?.text === asked && prior.sessionId === sessionId ? prior : { text: asked, sessionId, requestId: newId() };
    pending.current = request;
    setDraft(''); setAsking(asked); toEnd();
    try {
      const answer = await call<Omit<Turn, 'id'>>('vexaChatSend', request, account);
      setTurns((old) => [...old.filter((t) => t.id !== request.requestId), { ...answer, id: request.requestId }]);
      pending.current = null;
      toEnd();
      await list();
    } finally {
      setAsking('');
    }
  }

  useEffect(() => { void work(() => list()); }, [account]);

  /**
   * The goal from home is sent once, after the chat list is in — the same
   * sentence coming back on a re-render must not ask her twice.
   */
  const handed = useRef('');
  useEffect(() => {
    if (!goal || !goal.trim() || handed.current === goal || !account) return;
    handed.current = goal;
    void work(() => send(goal));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goal, account]);

  const nothingYet = !turns.length && !asking && !busy;

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <View style={st.bar}>
        <Avatar size={30} />
        <View style={{ flex: 1 }}>
          <Text style={st.who}>Vexa</Text>
          <Text style={st.what} numberOfLines={1}>
            {asking ? 'Thinking it through…' : sessions.find((s) => s.id === selected)?.title ?? 'New chat'}
          </Text>
        </View>
        <Pressable hitSlop={8} onPress={() => setChats(true)} style={st.chatsBtn}>
          <Text style={st.chatsText}>Chats</Text>
          <ChevronRight size={15} />
        </Pressable>
      </View>

      <ScrollView
        ref={feed}
        style={{ flex: 1 }}
        contentContainerStyle={st.feed}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        onContentSizeChange={() => feed.current?.scrollToEnd({ animated: false })}
      >
        {older ? (
          <Btn disabled={busy} kind="ghost" small label="Earlier messages" onPress={() => void work(() => show(selected, older))} />
        ) : null}

        {nothingYet ? (
          <Empty
            icon={<SparkleIcon size={22} />}
            title="Tell Vexa what you want"
            line="Ask her to write a week of posts, plan a campaign, find customers, or read what your numbers are doing. She works from your own desk."
          />
        ) : null}

        {turns.map((t) => (
          <View key={t.id} style={{ gap: 8 }}>
            <Yours text={t.question} />
            {t.did ? (
              <Hers first>
                <Tag text="DONE IN CHROME" tone="lime" />
                {t.did.map((line, i) => (
                  <Text key={i} selectable style={st.didLine}>
                    {line}
                  </Text>
                ))}
              </Hers>
            ) : null}
            <Hers first={!t.did}>
              <Text selectable style={st.hersText}>
                {t.answer}
              </Text>
              {t.work ? (
                <Text style={st.work}>Content calendar · {t.work}</Text>
              ) : canDraft ? (
                <Btn
                  disabled={busy}
                  small
                  kind="ghost"
                  label="Put this in the calendar for review"
                  onPress={() => void work(async () => {
                    if (!account) return;
                    const task = await call<{ status: string }>('vexaDraftFromChat', { sessionId: selected, turnId: t.id }, account);
                    setTurns((old) => old.map((row) => row.id === t.id ? { ...row, work: task.status } : row));
                  })}
                />
              ) : null}
              <Pressable hitSlop={6} onPress={() => setReport({ where: 'chat', ref: t.id, quote: t.answer })}>
                <Text style={st.report}>Report this answer</Text>
              </Pressable>
            </Hers>
          </View>
        ))}

        {refused ? (
          <View style={{ gap: 8 }}>
            <Yours text={refused.asked} />
            <Hers first>
              <Tag text="NOT WRITTEN" tone="bad" />
              <Text selectable style={st.hersText}>
                {refused.told}
              </Text>
            </Hers>
          </View>
        ) : null}

        {asking ? (
          <View style={{ gap: 8 }}>
            <Yours text={asking} />
            <Hers first>
              <TypingDots />
            </Hers>
          </View>
        ) : null}

        {xBrief ? (
          <Hers first>
            <Text style={st.hersText}>
              An X campaign is submitted on the work desk — that part is not in the app. Everything else Vexa does is
              right here.
            </Text>
            <Btn kind="ghost" small label="Take this brief to the work desk" onPress={() => { openVexa('/dashboard/social/ads?xBrief=' + encodeURIComponent(xBrief) + '#x-campaign'); setXBrief(''); }} />
            <Btn kind="ghost" small label="Never mind" onPress={() => setXBrief('')} />
          </Hers>
        ) : null}

        {error ? (
          <Hers first>
            <Text accessibilityRole="alert" style={st.err}>
              {error}
            </Text>
            <Btn kind="ghost" small label="Try again" disabled={busy} onPress={() => void work(() => list())} />
          </Hers>
        ) : null}
      </ScrollView>

      <LoadingBar active={busy && !asking} />

      <View style={st.composer}>
        <Glass style={{ flex: 1 }} radius={R.lg}>
          <TextInput
            style={st.input}
            placeholder="Ask Vexa, or tell her what to write…"
            placeholderTextColor={C.textFaint}
            multiline
            value={draft}
            editable={!asking}
            onChangeText={(v) => setDraft(v.slice(0, 4000))}
          />
        </Glass>
        <Pressable
          testID="chat-send"
          disabled={!draft.trim() || !!asking}
          onPress={() => void work(() => send(draft))}
          style={({ pressed }) => [st.send, (!draft.trim() || !!asking) && st.sendOff, pressed && { opacity: 0.85 }]}
        >
          <SendIcon size={21} />
        </Pressable>
      </View>

      <Report target={report} onClose={() => setReport(null)} />

      <Sheet open={chats} onClose={() => setChats(false)} title="Your chats">
        <Btn
          label="Start a new chat"
          onPress={() => {
            select(''); setTurns([]); setOlder(null); setDraft(''); setError(''); setAsking(''); setRefused(null);
            pending.current = null; handed.current = goal ?? ''; setChats(false);
          }}
        />
        {sessions.map((s) => (
          <Btn
            key={s.id}
            disabled={busy}
            small
            kind="ghost"
            label={s.title}
            onPress={() => { setChats(false); void work(() => show(s.id)); }}
          />
        ))}
        {more ? <Btn disabled={busy} kind="ghost" small label="More chats" onPress={() => void work(() => list(more))} /> : null}
        {!sessions.length ? <Text style={st.what}>No chats yet — the first thing you ask starts one.</Text> : null}
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 10 },
  who: { color: C.text, fontSize: 14.5, fontWeight: '800' },
  what: { color: C.textDim, fontSize: 11.5, marginTop: 1 },
  chatsBtn: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  chatsText: { color: C.lime, fontSize: 12.5, fontWeight: '700' },

  feed: { paddingHorizontal: 14, paddingBottom: 10, gap: 14 },

  rowRight: { alignItems: 'flex-end' },
  mine: {
    maxWidth: '86%',
    backgroundColor: 'rgba(195,255,55,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(195,255,55,0.3)',
    borderRadius: R.md,
    borderBottomRightRadius: 6,
    paddingHorizontal: 13,
    paddingVertical: 10,
  },
  mineText: { color: C.text, fontSize: 13.5, lineHeight: 20 },

  rowLeft: { flexDirection: 'row', alignItems: 'flex-end', gap: 7 },
  face: { width: 28 },
  hers: { maxWidth: '86%', borderBottomLeftRadius: 6 },
  hersInner: { paddingHorizontal: 13, paddingVertical: 11, gap: 8, alignItems: 'flex-start' },
  hersText: { color: C.text, fontSize: 13.5, lineHeight: 20 },
  didLine: { color: C.textDim, fontSize: 12, lineHeight: 18 },
  work: { color: C.lime, fontSize: 11.5, fontWeight: '700' },
  err: { color: '#FF7A7A', fontSize: 12.5, lineHeight: 18, fontWeight: '700' },
  report: { color: C.textFaint, fontSize: 11, fontWeight: '700' },

  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 14, paddingTop: 6, paddingBottom: 10 },
  input: { color: C.text, fontSize: 13.5, lineHeight: 19, paddingHorizontal: 14, paddingVertical: 12, maxHeight: 132, minHeight: 46 },
  send: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: C.lime,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendOff: { opacity: 0.35 },
});
