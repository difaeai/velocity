import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { call } from '../api';
import { Btn, Field, Page, SectionTitle } from '../components/kit';
import { useDb } from '../store';
import { C } from '../theme';
import { openVexa } from '../web';

type Session = { id: string; title: string };
type Turn = { id: string; question: string; answer: string; sequence: number; did?: string[]; work?: string };
type History<T> = { rows: T[]; next: string | null };
const newId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);

export default function AskVexa({ goal }: { goal?: string }) {
  const { account, me } = useDb();
  const canDraft = me.houseAdmin || me.plan === 'all' || me.plan === 'content';
  const [sessions, setSessions] = useState<Session[]>([]);
  const [more, setMore] = useState<string | null>(null);
  const [selected, select] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [older, setOlder] = useState<string | null>(null);
  const [draft, setDraft] = useState(goal ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** An X campaign is submitted on the web; the chat offers it rather than jumping there. */
  const [xBrief, setXBrief] = useState('');
  const pending = useRef<{ sessionId: string; requestId: string; text: string } | null>(null);
  const lock = useRef(false);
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
  useEffect(() => { void work(() => list()); }, [account]);
  async function show(sessionId: string, after?: string) {
    if (!account) return;
    const page = await call<History<Turn>>('vexaChatHistory', { sessionId, after }, account);
    setTurns((previous) => [...page.rows.reverse(), ...(after ? previous : [])]);
    select(sessionId); setOlder(page.next);
    if (!after) { setDraft(''); pending.current = null; }
  }
  async function send() {
    if (!account || !draft.trim()) return;
    const text = draft.trim();
    if ((me.houseAdmin || me.plan === 'all' || me.plan === 'ads') &&
        /\b(?:x|twitter)\b/i.test(text) && /\b(?:ads?|campaigns?|boost\w*|promot\w*|ishtihar)\b/i.test(text)) {
      // X is the one campaign this app cannot finish: the submission runs on
      // the web. Saying so beats a browser opening by itself.
      setXBrief(text.slice(0, 2000));
      return;
    }
    const sessionId = selected || newId();
    select(sessionId);
    const prior = pending.current;
    const request = prior?.text === text && prior.sessionId === sessionId ? prior : { text, sessionId, requestId: newId() };
    pending.current = request;
    const answer = await call<Omit<Turn, 'id'>>('vexaChatSend', request, account);
    setTurns((old) => [...old.filter((t) => t.id !== request.requestId), { ...answer, id: request.requestId }]);
    setDraft(''); pending.current = null;
    await list();
  }
  return <Page>
    <SectionTitle text="Your chats" />
    <Btn disabled={busy} label="New chat" onPress={() => {
      select(''); setTurns([]); setOlder(null); setDraft(''); setError(''); pending.current = null;
    }} />
    {sessions.map((s) => <Btn key={s.id} disabled={busy} small kind="ghost" label={s.title} onPress={() => void work(() => show(s.id))} />)}
    {more && <Btn disabled={busy} kind="ghost" label="More chats" onPress={() => void work(() => list(more))} />}
    <SectionTitle text={sessions.find((s) => s.id === selected)?.title ?? 'New chat'} />
    {older && <Btn disabled={busy} label="Earlier messages" onPress={() => void work(() => show(selected, older))} />}
    {turns.map((t) => <View key={t.id} style={{ gap: 8, marginBottom: 16 }}>
      <Text selectable style={{ color: C.textDim }}>You · {t.question}</Text>
      {t.did ? <Text selectable style={{ color: C.textDim }}>Done in Chrome{'\n'}{t.did.join('\n')}</Text> : null}
      <Text selectable style={{ color: C.text }}>Vexa · {t.answer}</Text>
      {t.work ? <Text style={{ color: C.textDim }}>Content calendar · {t.work}</Text>
        : canDraft && <Btn disabled={busy} small kind="ghost" label="Create a calendar draft for review" onPress={() => void work(async () => {
          if (!account) return;
          const task = await call<{ status: string }>('vexaDraftFromChat', { sessionId: selected, turnId: t.id }, account);
          setTurns((old) => old.map((row) => row.id === t.id ? { ...row, work: task.status } : row));
        })} />}
    </View>)}
    {xBrief ? <View style={{ gap: 8 }}>
      <Text style={{ color: C.text, lineHeight: 21 }}>An X campaign is submitted on the work desk — that part is not in the app. Everything else Vexa does is right here.</Text>
      <Btn kind="ghost" label="Take this brief to the work desk" onPress={() => { openVexa('/dashboard/social/ads?xBrief=' + encodeURIComponent(xBrief) + '#x-campaign'); setXBrief(''); }} />
      <Btn kind="ghost" label="Never mind" onPress={() => setXBrief('')} />
    </View> : null}
    <Field label="Message" multiline value={draft} locked={busy} onChangeText={(v) => setDraft(v.slice(0, 4000))} placeholder="Discuss an idea or ask Vexa to draft something" />
    <Btn label={busy ? 'Working…' : 'Send'} busy={busy} disabled={!draft.trim()} onPress={() => void work(send)} />
    {error ? <><Text accessibilityRole="alert" style={{ color: C.text }}>{error}</Text><Btn kind="ghost" label="Refresh chats" disabled={busy} onPress={() => void work(() => list())} /></> : null}
  </Page>;
}
