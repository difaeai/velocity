'use client';

/**
 * "Schedule your own reels": a day of finished videos, each with its own words
 * and minute, booked in one press. That press is the approval of every reel
 * listed, which is why each video can be watched here first.
 *
 * A `.txt` picked along with a video of the same name fills in its caption.
 */

import { useEffect, useRef, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';

import { db } from '@/lib/firebase';
import { useWorkspace } from '@/lib/workspace';
import { colors } from '@/lib/config';
import { socialApi, type SocialAccountDoc, type SocialPlatform } from '@/lib/api';
import { Button, Card } from '@/components/ui';
import { PLATFORM_META } from './shared';
import { TAKES_UNSCREENED, ownFilesProblem, uploadOwnFiles } from './ownMedia';

/** The networks that take a reel on a schedule. TikTok wants its own yes on each post. */
const NETWORKS: SocialPlatform[] = ['facebook', 'instagram', 'threads', 'linkedin', 'youtube'];
const GAP_MIN = 90;

interface Row {
  file: File;
  url: string;
  caption: string;
  time: string;
  state: 'waiting' | 'sending' | 'booked' | 'failed';
  error?: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const tomorrow = () => localDay(new Date(Date.now() + 86_400_000));
/** 10:00, 11:30, 13:00… and never past 23:30, so a long list stays on its day. */
const slotTime = (i: number) => {
  const m = Math.min(10 * 60 + i * GAP_MIN, 23 * 60 + 30);
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};
const baseName = (f: File) => f.name.replace(/\.[^.]+$/, '');

export function OwnSchedule() {
  const { path, house } = useWorkspace();
  const [written, setWritten] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [day, setDay] = useState(tomorrow);
  const [connected, setConnected] = useState<SocialPlatform[]>([]);
  const [off, setOff] = useState<SocialPlatform[]>([]);
  const [aiMade, setAiMade] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urls = useRef<string[]>([]);

  useEffect(
    () =>
      onSnapshot(
        collection(db, path('socialAccounts')),
        (snap) =>
          setConnected(NETWORKS.filter((p) => snap.docs.some((d) => d.id === p && (d.data() as SocialAccountDoc).status === 'connected'))),
        (e) => setError(e.message),
      ),
    [path],
  );
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const targets = connected.filter((p) => !off.includes(p));
  const left = rows.filter((r) => r.state !== 'booked');
  const edit = (i: number, patch: Partial<Row>) => setRows((all) => all.map((r, n) => (n === i ? { ...r, ...patch } : r)));

  async function pick(list: FileList | null) {
    const files = [...(list ?? [])];
    const videos = files
      .filter((f) => f.type.startsWith('video/'))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const problem = videos.length ? videos.map((v) => ownFilesProblem([v])).find(Boolean) : 'Choose one or more videos.';
    if (problem) return setError(problem);
    setError(null);
    const words = new Map(
      await Promise.all(files.filter((f) => /\.txt$/i.test(f.name)).map(async (f) => [baseName(f), (await f.text()).trim()] as const)),
    );
    urls.current.forEach((u) => URL.revokeObjectURL(u));
    urls.current = videos.map((v) => URL.createObjectURL(v));
    setRows(
      videos.map((file, i) => ({ file, url: urls.current[i], caption: words.get(baseName(file)) ?? '', time: slotTime(i), state: 'waiting' })),
    );
  }

  /** The day's scripts, saved as the file the reel machine on the owner's PC makes into videos. */
  async function write() {
    setError(null);
    setWritten(null);
    setWriting(true);
    try {
      const res = await socialApi.writeReelScripts({ date: day });
      const url = URL.createObjectURL(new Blob([JSON.stringify(res, null, 1)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `vexa-reels-${day}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setWritten(
        `Wrote ${res.reels.map((r) => r.name).join(', ')}. The file is in your downloads: run the reel machine to make the videos.` +
          (res.missed.length ? ` No good script today for: ${res.missed.join(', ')}.` : ''),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work.');
    } finally {
      setWriting(false);
    }
  }

  async function book() {
    setError(null);
    const at = (r: Row) => new Date(`${day}T${r.time}`).getTime();
    if (!targets.length) return setError('Pick at least one connected network.');
    if (left.some((r) => r.caption.trim().length < 3)) return setError('Every reel needs a caption.');
    if (left.some((r) => !(at(r) > Date.now()))) return setError('One of those times has already passed.');
    if (new Set(rows.map(at)).size < rows.length) return setError('Two reels have the same time. Give each its own.');
    setBusy(true);
    // One at a time: ten videos at once is how a slow line fails all ten.
    for (const [i, row] of rows.entries()) {
      if (row.state === 'booked') continue;
      edit(i, { state: 'sending', error: undefined });
      try {
        const [storagePath] = await uploadOwnFiles([row.file], path);
        await socialApi.scheduleOwnReel({ storagePath, caption: row.caption.trim(), publishAtMs: at(row), targets, aiMade });
        edit(i, { state: 'booked' });
      } catch (e) {
        edit(i, { state: 'failed', error: e instanceof Error ? e.message : 'That did not work.' });
      }
    }
    setBusy(false);
  }

  // The house desk keeps its scripts: those become videos on the owner's PC, and the server never sees them.
  if (!TAKES_UNSCREENED && !house) return null;

  return (
    <Card style={{ marginBottom: 16 }}>
      <h2 style={{ fontSize: 15, fontWeight: 800, margin: '0 0 4px' }}>{TAKES_UNSCREENED ? 'Schedule your own reels' : 'Scripts for your own reels'}</h2>
      {TAKES_UNSCREENED ? (
        <>
          <p style={{ fontSize: 12.5, color: colors.muted, margin: '0 0 12px', lineHeight: 1.5 }}>
            Choose a day’s finished videos. Each goes out as it is, at its own time. A .txt file with the same name as a video fills in its caption.
          </p>
          <input
            type="file"
            multiple
            accept="video/mp4,video/quicktime,.txt"
            aria-label="Choose videos and caption files"
            disabled={busy}
            onChange={(e) => void pick(e.target.files)}
          />
        </>
      ) : null}
      {house ? (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}>
          <Button variant="secondary" onClick={() => void write()} disabled={writing || busy}>
            {writing ? 'Vexa is writing, up to 9 minutes…' : `Write reel scripts for ${day}`}
          </Button>
          <span role="status" style={{ fontSize: 12.5, color: colors.muted, flex: 1, minWidth: 'min(100%, 220px)' }}>
            {written ?? 'Vexa reads the market and writes the scripts. The reel machine on your computer makes the videos.'}
          </span>
        </div>
      ) : null}

      {rows.length ? (
        <div style={{ display: 'grid', gap: 12, marginTop: 14 }}>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
            <label>
              Day{' '}
              <input type="date" value={day} min={localDay(new Date())} disabled={busy} onChange={(e) => setDay(e.target.value)} style={field} />
            </label>
            {connected.map((p) => (
              <label key={p} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  type="checkbox"
                  checked={!off.includes(p)}
                  disabled={busy}
                  onChange={(e) => setOff((o) => (e.target.checked ? o.filter((x) => x !== p) : [...o, p]))}
                />
                {PLATFORM_META[p].label}
              </label>
            ))}
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={aiMade} disabled={busy} onChange={(e) => setAiMade(e.target.checked)} />
              Made with AI (labelled on Instagram and YouTube)
            </label>
          </div>

          {rows.map((r, i) => (
            <div
              key={r.url}
              style={{ display: 'flex', gap: 12, flexWrap: 'wrap', padding: 10, border: `1px solid ${colors.border}`, borderRadius: 10 }}
            >
              <video src={r.url} controls playsInline preload="metadata" style={{ width: 90, height: 160, borderRadius: 8, background: '#000' }} />
              <div style={{ flex: 1, minWidth: 'min(100%, 220px)', display: 'grid', gap: 8, alignContent: 'start' }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <input
                    type="time"
                    value={r.time}
                    aria-label={`Time for ${r.file.name}`}
                    disabled={busy || r.state === 'booked'}
                    onChange={(e) => edit(i, { time: e.target.value })}
                    style={field}
                  />
                  <strong style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{r.file.name}</strong>
                  <span role="status" style={{ fontSize: 12.5, fontWeight: 700, color: r.state === 'failed' ? colors.danger : colors.success }}>
                    {r.state === 'booked' ? 'Scheduled' : r.state === 'sending' ? 'Uploading…' : r.state === 'failed' ? r.error : ''}
                  </span>
                </div>
                <textarea
                  value={r.caption}
                  rows={4}
                  maxLength={2200}
                  placeholder="Caption and hashtags"
                  aria-label={`Caption for ${r.file.name}`}
                  disabled={busy || r.state === 'booked'}
                  onChange={(e) => edit(i, { caption: e.target.value })}
                  style={{ ...field, width: '100%', boxSizing: 'border-box', resize: 'vertical' }}
                />
              </div>
            </div>
          ))}

          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <Button onClick={() => void book()} disabled={busy || !left.length}>
              {busy
                ? 'Scheduling…'
                : left.length
                  ? `Approve and schedule ${left.length} reel${left.length === 1 ? '' : 's'}`
                  : 'All scheduled'}
            </Button>
            <span style={{ fontSize: 12.5, color: colors.muted, flex: 1, minWidth: 'min(100%, 220px)' }}>
              TikTok asks for your own yes on each post: open the reel in the queue and press Post to TikTok.
            </span>
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert" style={{ color: colors.danger, fontSize: 12.5, margin: '10px 0 0' }}>
          {error}
        </p>
      ) : null}
    </Card>
  );
}

const field: React.CSSProperties = {
  padding: '7px 9px',
  fontSize: 13.5,
  fontFamily: 'inherit',
  border: `1px solid ${colors.border}`,
  borderRadius: 10,
  background: colors.surface,
  color: colors.text,
};
