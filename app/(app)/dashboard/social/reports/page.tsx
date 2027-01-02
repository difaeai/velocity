'use client';

/**
 * The two report queues, on one screen.
 *
 * Until this page existed a report was written and never read: neither
 * `contentReports` nor `socialSafetyReports` is open to a client in
 * `firestore.rules`, and no screen called the callables, so the only way to see
 * one was to open the database by hand. The app tells the customer that a
 * person reads every report and replies within one working day; this is where
 * that person does it.
 *
 * Both queues are shown together because they are the same job from two
 * directions — something Vexa said, and a finished piece — and a person working
 * them wants one list to clear, not two pages to remember.
 */
import { useCallback, useEffect, useState } from 'react';

import { reportsApi, type ContentReportRow, type SafetyReportRow } from '@/lib/api';
import { colors } from '@/lib/config';
import { Badge, Button, Card } from '@/components/ui';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/states';

type Queue = 'content' | 'posts';
type Outcome = 'resolved' | 'dismissed';

const when = (ms?: number) => (ms ? new Date(ms).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

/** How long it has been waiting, because the promise we made is about time. */
function waiting(ms: number): { text: string; late: boolean } {
  const hours = Math.floor((Date.now() - ms) / 3_600_000);
  if (hours < 1) return { text: 'just now', late: false };
  if (hours < 24) return { text: `${hours}h ago`, late: false };
  const days = Math.floor(hours / 24);
  // One working day is the promise, so past 24 hours it is late and says so.
  return { text: `${days}d ago`, late: true };
}

const tone = (state: string) =>
  state === 'open' ? colors.danger : state === 'resolved' ? colors.success : colors.muted;

export default function ReportsPage() {
  const [content, setContent] = useState<ContentReportRow[] | null>(null);
  const [posts, setPosts] = useState<SafetyReportRow[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string>('');
  const [note, setNote] = useState<Record<string, string>>({});
  const [showClosed, setShowClosed] = useState(false);

  // Nothing is set before the first await, so the effect below touches no state
  // synchronously (react-hooks/set-state-in-effect).
  const load = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([reportsApi.listContent({}), reportsApi.listPosts({})]);
      setContent(a.reports);
      setPosts(b.reports);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => {
    // Out of the effect body on purpose: a setState reached straight from one is
    // a cascading render, and the rest of the console reads the first value the
    // same way (the clock in studio-customers).
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load]);

  async function decide(queue: Queue, id: string, outcome: Outcome) {
    setBusy(id);
    setError(null);
    try {
      const text = note[id]?.trim() || undefined;
      if (queue === 'content') await reportsApi.resolveContent({ id, outcome, note: text });
      else await reportsApi.resolvePost({ reportId: id, outcome, note: text });
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy('');
    }
  }

  const openContent = (content ?? []).filter((r) => r.state === 'open');
  const openPosts = (posts ?? []).filter((r) => r.status === 'open');
  const shownContent = showClosed ? (content ?? []) : openContent;
  const shownPosts = showClosed ? (posts ?? []) : openPosts;
  const waitingCount = openContent.length + openPosts.length;

  function Row({
    id,
    queue,
    state,
    atMs,
    heading,
    lines,
    quote,
    closedBy,
    closedNote,
  }: {
    id: string;
    queue: Queue;
    state: string;
    atMs: number;
    heading: string;
    lines: string[];
    quote?: string;
    closedBy?: string;
    closedNote?: string;
  }) {
    const age = waiting(atMs);
    return (
      <Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ fontWeight: 800, color: colors.text }}>{heading}</div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {state === 'open' && age.late ? <Badge label="past one working day" color={colors.danger} /> : null}
            <Badge label={state} color={tone(state)} />
          </div>
        </div>
        <div style={{ color: colors.muted, fontSize: 13, marginTop: 6 }}>
          {when(atMs)} · {age.text}
        </div>
        {lines.map((line) => (
          <div key={line} style={{ color: colors.text, fontSize: 13, marginTop: 4 }}>
            {line}
          </div>
        ))}
        {quote ? (
          <blockquote
            style={{
              margin: '10px 0 0',
              padding: '8px 10px',
              borderLeft: `3px solid ${colors.muted}`,
              color: colors.text,
              fontSize: 13,
              whiteSpace: 'pre-wrap',
            }}
          >
            {quote}
          </blockquote>
        ) : null}

        {state === 'open' ? (
          <div style={{ marginTop: 12 }}>
            <label htmlFor={`note-${id}`} style={{ display: 'block', color: colors.muted, fontSize: 12, marginBottom: 4 }}>
              What was done about it (kept on the report)
            </label>
            <input
              id={`note-${id}`}
              value={note[id] ?? ''}
              onChange={(e) => setNote((n) => ({ ...n, [id]: e.target.value }))}
              placeholder="Content removed from the account, customer told."
              style={{
                width: '100%',
                padding: '8px 10px',
                borderRadius: 8,
                border: `1px solid ${colors.border}`,
                background: 'transparent',
                color: colors.text,
              }}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <Button onClick={() => void decide(queue, id, 'resolved')} disabled={busy === id}>
                {busy === id ? 'Saving…' : 'Acted on it'}
              </Button>
              <Button onClick={() => void decide(queue, id, 'dismissed')} disabled={busy === id} variant="secondary">
                Nothing wrong
              </Button>
            </div>
          </div>
        ) : (
          <div style={{ color: colors.muted, fontSize: 12, marginTop: 10 }}>
            {closedNote ? `“${closedNote}” — ` : ''}
            {closedBy ? `read by ${closedBy}` : 'closed'}
          </div>
        )}
      </Card>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 16, padding: 16, maxWidth: 900 }}>
      <div>
        <h1 style={{ margin: 0, color: colors.text }}>Content reports</h1>
        <p style={{ color: colors.muted, marginTop: 6, fontSize: 14 }}>
          Everything a customer has reported, from the chat and from a finished piece. The app promises them a reply
          within one working day, so anything older than a day is marked.
        </p>
      </div>

      {error ? <ErrorState error={error} onRetry={() => void load()} /> : null}

      {content === null || posts === null ? (
        <SkeletonRows rows={3} h={120} label="Reading both queues" />
      ) : (
        <>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Badge
              label={waitingCount ? `${waitingCount} waiting` : 'nothing waiting'}
              color={waitingCount ? colors.danger : colors.success}
            />
            <Button onClick={() => setShowClosed((v) => !v)} variant="secondary">
              {showClosed ? 'Only what is waiting' : 'Show the ones already read'}
            </Button>
            <Button onClick={() => void load()} variant="secondary">
              Refresh
            </Button>
          </div>

          <h2 style={{ margin: 0, color: colors.text, fontSize: 16 }}>Something Vexa said ({shownContent.length})</h2>
          {shownContent.length === 0 ? (
            <EmptyState
              icon="✓"
              title={showClosed ? 'No reports at all' : 'Nothing waiting'}
              why="A customer reports an answer from the screen they saw it on. Nothing here means nobody has."
            />
          ) : (
            shownContent.map((r) => (
              <Row
                key={r.id}
                id={r.id}
                queue="content"
                state={r.state}
                atMs={r.atMs}
                heading={`${r.reason} · seen in ${r.where}`}
                lines={[
                  `Customer ${r.uid}${r.wid ? ` · workspace ${r.wid}` : ''}`,
                  ...(r.ref ? [`Reference ${r.ref}`] : []),
                  ...(r.note ? [`They wrote: ${r.note}`] : []),
                ]}
                quote={r.quote || undefined}
                closedBy={r.reviewedBy}
                closedNote={r.resolutionNote}
              />
            ))
          )}

          <h2 style={{ margin: 0, color: colors.text, fontSize: 16 }}>A finished piece ({shownPosts.length})</h2>
          {shownPosts.length === 0 ? (
            <EmptyState
              icon="✓"
              title={showClosed ? 'No reports at all' : 'Nothing waiting'}
              why="Reporting a piece holds it from publication straight away, so an empty queue here is the good case."
            />
          ) : (
            shownPosts.map((r) => (
              <Row
                key={r.id}
                id={r.id}
                queue="posts"
                state={r.status}
                atMs={r.reportedAtMs}
                heading={`${r.reason} · post ${r.postId}`}
                lines={[
                  `Customer ${r.reportedBy} · workspace ${r.workspace}`,
                  ...(r.detail ? [`They wrote: ${r.detail}`] : []),
                  ...(r.contentExcerpt?.hook ? [`Hook: ${r.contentExcerpt.hook}`] : []),
                ]}
                quote={r.contentExcerpt?.caption || undefined}
                closedBy={r.reviewedBy}
                closedNote={r.resolutionNote}
              />
            ))
          )}
        </>
      )}
    </div>
  );
}
