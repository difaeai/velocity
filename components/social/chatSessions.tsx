'use client';
import { useEffect, useRef, useState } from 'react';
import { vexaChat, type VexaSession, type VexaTurn } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace';
import { Button, Card } from '@/components/ui';
import { StatusPill } from './shared';

export function ChatSessions({ onBrief, expanded = false }: { onBrief?: (text: string) => void; expanded?: boolean }) {
  const { includes } = useWorkspace();
  const [open, setOpen] = useState(expanded);
  const [sessions, setSessions] = useState<VexaSession[]>([]);
  const [more, setMore] = useState<string | null>(null);
  const [selected, select] = useState('');
  const [turns, setTurns] = useState<VexaTurn[]>([]);
  const [older, setOlder] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const retry = useRef<{ sessionId: string; requestId: string; text: string } | null>(null);

  async function work(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the chat.'); }
    finally { setBusy(false); }
  }
  async function list(after?: string) {
    const page = await vexaChat.sessions({ after });
    setSessions((old) => after ? [...old, ...page.rows] : page.rows);
    setMore(page.next);
  }
  async function show(id: string, after?: string) {
    const page = await vexaChat.turns({ sessionId: id, after });
    const rows = page.rows.reverse();
    select(id);
    setTurns((old) => [...rows, ...(after ? old : [])]);
    setOlder(page.next);
    if (!after) { setDraft(''); retry.current = null; }
  }
  function fresh() {
    select(''); setTurns([]); setOlder(null); setDraft(''); retry.current = null;
  }
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('chat');
    if (id && /^[A-Za-z0-9_-]{8,80}$/.test(id)) {
      setOpen(true);
      void work(async () => { await list(); await show(id); });
    } else if (expanded) void work(() => list());
  }, [expanded]);
  function send() {
    const text = draft.trim();
    if (!text || busy) return;
    const sessionId = selected || crypto.randomUUID();
    select(sessionId);
    const last = retry.current;
    const input = last?.text === text && last.sessionId === sessionId ? last : { sessionId, text, requestId: crypto.randomUUID() };
    retry.current = input;
    void work(async () => {
      const row = await vexaChat.send(input);
      setTurns((old) => [...old.filter((t) => t.id !== input.requestId), { id: input.requestId, ...row }]);
      setDraft(''); retry.current = null;
      await list();
    });
  }
  return <Card style={{ marginBottom: 16 }}>
    {!expanded && <Button variant="ghost" disabled={busy} onClick={() => {
      setOpen(!open); if (!open) void work(() => list());
    }}>{open ? 'Close chats' : 'Chat with Vexa · history'}</Button>}
    {open && <section aria-label="Vexa chats" style={{ display: 'grid', gap: 12, marginTop: expanded ? 0 : 12 }}>
      {/* Many chats scroll in their own box: on a phone the chat just opened was far below, as if nothing had happened. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, maxHeight: 230, overflowY: 'auto', padding: 4, margin: -4 }}>
        <Button disabled={busy} onClick={fresh}>New chat</Button>
        {sessions.map((s) => <Button key={s.id} variant="ghost" disabled={busy} onClick={() => void work(() => show(s.id))}>{s.title}</Button>)}
        {more && <Button variant="ghost" disabled={busy} onClick={() => void work(() => list(more))}>More chats</Button>}
      </div>
      <strong>{sessions.find((s) => s.id === selected)?.title ?? 'New chat'}</strong>
      {older && <Button variant="ghost" disabled={busy} onClick={() => void work(() => show(selected, older))}>Earlier messages</Button>}
      {turns.map((t) => <div key={t.id} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        <b>You</b><p>{t.question}</p>
        {t.did && <details><summary>What she did in Chrome</summary>{t.did.join('\n')}</details>}
        <b>Vexa</b><p>{t.answer}</p>
        {t.work ? <p>Content calendar · <StatusPill status={t.work} /></p> : includes('content') && <Button disabled={busy} variant="ghost" onClick={() => void work(async () => {
          const task = await vexaChat.draft({ sessionId: selected, turnId: t.id });
          setTurns((old) => old.map((row) => row.id === t.id ? { ...row, work: task.status } : row));
        })}>Create a calendar draft for review</Button>}
        {onBrief && <Button variant="ghost" onClick={() => { onBrief(t.answer.slice(0, 1500)); document.getElementById('make')?.scrollIntoView(); }}>Use reply as a work brief</Button>}
      </div>)}
      <textarea aria-label="Message to Vexa" placeholder="Write to Vexa…" className="fx-input" value={draft} maxLength={4000} disabled={busy} rows={3} onChange={(e) => setDraft(e.target.value)} />
      <Button disabled={busy || !draft.trim()} onClick={send}>{busy ? 'Working…' : 'Send'}</Button>
      {error && <p role="alert">{error}</p>}
    </section>}
  </Card>;
}
