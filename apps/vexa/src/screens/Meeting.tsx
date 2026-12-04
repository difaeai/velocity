import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { call } from '../api';
import { Btn, Field, Page, SectionTitle } from '../components/kit';
import MeetingMic from '../components/MeetingMic';
import { useDb } from '../store';
import { C } from '../theme';
import { hush, speak } from '../voice';

import MeetingGallery, { coreParticipants, type Person } from '../components/MeetingGallery';
type Turn = { id: string; at: number; text: string; people: Person[]; replies: Record<string, string> };
type Room = { id: string; at: number; title: string };
type History<T> = { active: string | null; pending: string | null; rows: T[]; next: string | null; people: Person[] };
const newId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
export default function Meeting({ kickoff }: { kickoff?: string }) {
  const { account } = useDb();
  const [people, setPeople] = useState<Person[]>(coreParticipants);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [moreRooms, setMoreRooms] = useState<string | null>(null);
  const [older, setOlder] = useState<string | null>(null);
  const [room, select] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [target, setTarget] = useState('auto');
  const [thinking,setThinking] = useState<string | null>(null);
  const [speaking,setSpeaking] = useState<string | null>(null);
  const [voice, setVoice] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const lock = useRef(false);
  const alive = useRef(true);
  const audio = useRef({ enabled: true, serial: 0, playing: false, queue: [] as {id:string;line:string}[] });
  const request = useRef<{ room: string; id: string; text: string; audience:string } | null>(null);
  function silence() {
    audio.current.serial++;
    audio.current.queue = [];
    audio.current.playing = false;
    if (alive.current) setSpeaking(null);
    hush();
  }
  function play() {
    const a = audio.current;
    if (a.playing || !a.enabled || !alive.current) return;
    const line = a.queue.shift();
    if (!line) return;
    const serial = a.serial;
    a.playing = true;
    setSpeaking(line.id);
    void speak(line.line, () => {
      if (serial === a.serial) {
        a.playing = false;
        if (alive.current) setSpeaking(null);
        play();
      }
    });
  }
  async function job(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      if (alive.current)
        setError(e instanceof Error && e.message ? e.message : 'Could not reach the meeting. Try again.');
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function history<T>(meetingId?: string, after?: string) {
    if (!account) throw new Error('Sign in to start a meeting.');
    return call<History<T>>('vexaMeetingHistory', { meetingId, after }, account);
  }
  async function open(id: string, after?: string) {
    const h = await history<Turn>(id, after);
    if (!after) {
      silence();
      select(id);
      setDraft('');
      setTarget('auto');
      request.current = null;
    }
    setTurns((old) => [...h.rows.reverse(), ...(after ? old : [])]);
    setOlder(h.next);
    setPending(h.pending);
    setActive(h.active);
    setPeople(h.people);
  }
  async function load() {
    const h = await history<Room>();
    setRooms(h.rows);
    setMoreRooms(h.next);
    setPeople(h.people);
    setActive(h.active);
    setPending(h.pending);
    if (h.active) await open(h.active);
    else {
      select('');
      setTurns([]);
      setOlder(null);
      setTarget('auto');
    }
    setReady(true);
  }
  useEffect(() => {
    alive.current = true;
    void job(async () => {
      await load();
      if (kickoff) setDraft(kickoff);
    });
    return () => {
      alive.current = false;
      silence();
    };
  }, [account?.uid]);
  async function respond(id: string, turn: Turn) {
    const waiting = turn.people.filter((p) => !turn.replies[p.id]);
    const failures: string[] = [];
    for (const person of waiting) {
      if (!alive.current) return;
      setThinking(person.id);
      try {
        const result = await call<{ answer: string }>(
          'vexaMeetingReply',
          { meetingId: id, requestId: turn.id, member: person.id },
          account!,
        );
        if (!alive.current) return;
        setTurns((old) =>
          old.map((t) => (t.id !== turn.id ? t : { ...t, replies: { ...t.replies, [person.id]: result.answer } })),
        );
        if (audio.current.enabled) {
          audio.current.queue.push({id:person.id,line:person.name + '. ' + result.answer});
          play();
        }
      } catch (e) {
        failures.push(e instanceof Error && e.message ? e.message : 'A speaker could not answer.');
      } finally { if (alive.current) setThinking(null); }
    }
    if (failures.length) throw new Error(failures[0]);
    setPending(null);
  }
  async function send(message = draft, audience = target) {
    const text = message.trim();
    if (!text || !account) return;
    const id = room || request.current?.room || newId();
    const req =
      request.current?.room === id && request.current.text === text && request.current.audience === audience ? request.current : { room: id, id: newId(), text, audience };
    request.current = req;
    const result = await call<Pick<Turn, 'people' | 'replies'>>(
      'vexaMeetingTurn',
      { meetingId: id, requestId: req.id, text, audience },
      account,
    );
    const row = { ...result, id: req.id, at: Date.now(), text };
    request.current = null;
    setDraft('');
    setActive(id);
    select(id);
    setPending(req.id);
    setTurns((old) => [...old.filter((t) => t.id !== req.id), row]);
    await respond(id, row);
  }
  const archived = !!room && room !== active;
  const selected = people.find(p=>p.id===target);
  const sendLabel = selected ? 'Send to ' + selected.name : target==='all' ? 'Ask everyone' : 'Send to the team';
  function chooseSeat(person:Person) {
    setTarget(person.id);
    silence();
    if (!ready) { setError('Connecting to the meeting service. Refresh the meeting to join.'); return; }
    if (pending) return;
    const question = draft.trim() || ('Give me a short update from ' + person.name + ' using the latest available work and results. What should we discuss?');
    void job(()=>send(question, person.id));
  }
  const waiting = turns.find((t) => t.id === pending);
  const lastTurn=turns.at(-1);
  const lastId=lastTurn?.people.filter(p=>lastTurn.replies[p.id]).at(-1)?.id;
  const captionId = speaking && lastTurn?.replies[speaking] ? speaking : lastId;
  const captionAuthor=lastTurn?.people.find(p=>p.id===captionId)?.name;
  return (
    <View style={{flex:1}}>
    <Page>
      <MeetingGallery people={people} target={target} thinking={thinking} speaking={speaking} busy={busy || !!pending}
        connected={ready} archived={archived} onChoose={chooseSeat} />
      {!archived && <View style={st.modes}>
        <Btn small kind={target==='auto'?'primary':'ghost'} label="Auto speaker" disabled={busy} onPress={()=>{silence();setTarget('auto');}} />
        <Btn small kind={target==='all'?'primary':'ghost'} label="Whole team" disabled={busy} onPress={()=>{silence();setTarget('all');}} />
      </View>}
      {!archived && <Text style={st.dim}>{!ready ? busy ? 'Joining meeting…' : 'Meeting service unavailable' :
        selected ? 'Talking to '+selected.name : target==='all' ? 'Everyone will respond' : 'Tap a tile for an update, or speak to ask the relevant team.'}</Text>}
      {!archived && (
        <>
          <Btn
            small
            kind="ghost"
            disabled={!ready || busy || !!pending}
            label="Discuss the Go Viral strategy"
            onPress={() => {
              const question =
                'How would each team adapt my reel, measure reach and check whether it leads to sales? Use my campaign results where available.';
              setDraft(question);
              void job(() => send(question,'all'));
            }}
          />
          <Field
            label="Meeting message"
            value={draft}
            onChangeText={(s) => setDraft(s.slice(0, 4000))}
            locked={busy || !!pending}
            placeholder="What should the team work on?"
            multiline
            lines={2}
          />
          {waiting ? (
            <Btn
              busy={busy}
              label={busy ? 'Team is responding…' : 'Resume replies'}
              onPress={() => void job(() => respond(room, waiting))}
            />
          ) : (
            <Btn
              label={sendLabel}
              disabled={!ready || busy || !!pending || !draft.trim()}
              onPress={() => void job(send)}
            />
          )}
          {active && (
            <Btn
              small
              kind="ghost"
              label={pending ? 'End with replies outstanding' : 'End meeting'}
              disabled={busy}
              onPress={() =>
                void job(async () => {
                  await call('vexaMeetingEnd', { meetingId: active, leaveUnanswered: !!pending }, account!);
                  silence();
                  await load();
                })
              }
            />
          )}
        </>
      )}
      {error ? (
        <>
          <Text accessibilityRole="alert" style={st.words}>
            {error}
          </Text>
          <Btn small label="Refresh meeting" disabled={busy} onPress={() => void job(load)} />
        </>
      ) : null}
      {older && <Btn small disabled={busy} label="Earlier turns" onPress={() => void job(() => open(room, older))} />}
      {turns.map((t) => (
        <View key={t.id} style={st.turn}>
          <Text style={st.owner}>You</Text>
          <Text selectable style={st.words}>
            {t.text}
          </Text>
          {Object.entries(t.replies).map(([id, answer]) => (
            <View key={id} style={st.reply}>
              <Text style={st.name}>{t.people.find((p) => p.id === id)?.name}</Text>
              <Text selectable style={st.words}>
                {answer}
              </Text>
            </View>
          ))}
        </View>
      ))}
      {archived && (
        <Btn
          label={active ? 'Return to current meeting' : 'Start a new meeting'}
          disabled={busy}
          onPress={() => void job(load)}
        />
      )}
      <SectionTitle text="Meeting history" />
      {rooms.map((r) => (
        <Btn key={r.id} small kind="ghost" disabled={busy} label={r.title} onPress={() => void job(() => open(r.id))} />
      ))}
      {moreRooms && (
        <Btn
          small
          label="More meetings"
          disabled={busy}
          onPress={() =>
            void job(async () => {
              const h = await history<Room>(undefined, moreRooms);
              setRooms((old) => [...old, ...h.rows]);
              setMoreRooms(h.next);
            })
          }
        />
      )}
    </Page>
    {!archived && <View style={st.dock}>
      {captionId && lastTurn && <Text numberOfLines={2} accessibilityLiveRegion="polite" style={st.caption}>
        <Text style={st.name}>{captionAuthor} · </Text>{lastTurn.replies[captionId]}
      </Text>}
          <View style={st.controls}>
            <MeetingMic
              label={selected ? 'Speak to '+selected.name : 'Speak'}
              disabled={!ready || busy || !!pending}
              onStart={silence}
              onText={(s) => {
                const text = (draft + ' ' + s).trim().slice(0, 4000);
                setDraft(text);
                void job(() => send(text));
              }}
              onError={setError}
            />
            <Btn
              small
              kind="ghost"
              label={voice ? 'Mute speakers' : 'Unmute speakers'}
              onPress={() => {
                audio.current.enabled = !voice;
                setVoice(!voice);
                if (voice) silence();
              }}
            />
          </View>
    </View>}
    </View>
  );
}
const st = StyleSheet.create({
  modes:{flexDirection:'row',gap:8,marginBottom:6},
  dock:{borderTopWidth:1,borderColor:C.border,backgroundColor:C.panelSolid,paddingHorizontal:16,paddingVertical:5},
  caption:{color:C.text,fontSize:13,lineHeight:18,marginTop:4},
  controls: { flexDirection: 'row', gap: 8, marginVertical: 8 },
  turn: { marginVertical: 12, gap: 5 },
  reply: { borderLeftWidth: 2, borderLeftColor: C.border, paddingLeft: 10, marginTop: 8 },
  name: { color: C.lime, fontWeight: '700' },
  owner: { color: C.green, fontWeight: '700' },
  words: { color: C.text, lineHeight: 21 },
  dim: { color: C.textDim, fontSize: 12, marginTop: 3 },
});
