'use client';

/**
 * My media — your own pictures, your own clips and your own voice, given once.
 *
 * Everything the team makes used to be stock: footage from Pixabay, a voice
 * read by a speech model. What it is for is a business with a face, so this is
 * where that face arrives. Hand it over once and every piece after it uses it,
 * with nothing to pick per post:
 *
 * - **Pictures** sit behind the words of any piece that found no footage.
 * - **Clips** take the first beats of every reel — the hook most of all — and
 *   stock fills whatever is left. This is the same library as *Our clips* on
 *   Automation, reachable from both places.
 * - **Voice** is recorded one line at a time, and each recording is kept with
 *   the words it says. The writer is shown those lines, and when one fits the
 *   piece it writes it in word for word — so the reel is narrated in your own
 *   voice without you recording anything again. A recording is never laid under
 *   words it does not say.
 *
 * The files go straight to the bucket, which `storage.rules` guards by
 * workspace. A picture or clip is then checked, and the team never uses one that
 * was not; a recording is registered, because the words it says are a document
 * the renderer reads.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteObject, listAll, ref, uploadBytes } from 'firebase/storage';

import { myMediaApi, type VoiceLineDoc } from '@/lib/api';
import { storage } from '@/lib/firebase';
import { useWorkspace } from '@/lib/workspace';
import { Button, Card } from '@/components/ui';
import { colors } from '@/lib/config';
import { haveRights } from './ownMedia';

const MAX_PICTURE_MB = 25;
const MAX_CLIP_MB = 60;
/** A reel's voice-over is one short line; past this it is a podcast. */
const MAX_VOICE_SECONDS = 120;

export function MyMedia() {
  return (
    <Card style={{ marginBottom: 16 }}>
      <h2 style={{ fontSize: 15, fontWeight: 800, margin: '0 0 6px' }}>My media</h2>
      <p style={{ fontSize: 12.5, color: colors.muted, margin: '0 0 16px', lineHeight: 1.55 }}>
        Your own pictures, your own clips and your own voice. Add them once and every piece the team makes after that
        uses them — your footage takes the opening of each reel, your pictures sit behind the words when there is no
        footage, and a line you have recorded is used word for word instead of a machine reading it.
      </p>

      <Files
        kind="photo"
        folder="socialPhotos"
        title="Your pictures"
        accept="image/*"
        maxMb={MAX_PICTURE_MB}
        blurb="Photographs of your products, your shop and where you work. A picture with a face in it is refused. They sit behind the words of any piece that found no footage, instead of a picture a model drew."
      />
      <Files
        kind="clip"
        folder="socialClips"
        title="Your videos"
        accept="video/mp4,video/quicktime,video/*"
        maxMb={MAX_CLIP_MB}
        blurb="Short clips from your phone — 5 to 15 seconds each work best, and a longer raw video is fine too. Every reel cuts to one clip per line, taking yours first, and it is cut in the style the research desk measured from the short videos actually travelling in your market. This is the same library as Our clips on Automation."
      />
      <Voice />
    </Card>
  );
}

/** One library of files, listed straight off the bucket. */
function Files({
  kind,
  folder,
  title,
  accept,
  maxMb,
  blurb,
}: {
  kind: 'photo' | 'clip';
  folder: string;
  title: string;
  accept: string;
  maxMb: number;
  blurb: string;
}) {
  const { path } = useWorkspace();
  const at = path(folder);
  const [items, setItems] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      listAll(ref(storage, at))
        .then((r) => setItems(r.items.map((i) => i.name).sort()))
        .catch((e) => setError(e instanceof Error ? e.message : 'Could not read your library.')),
    [at],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work.');
    } finally {
      // After a refusal too: the files before it are in.
      await load();
      setBusy(false);
    }
  }

  const add = (files: File[]) =>
    haveRights(kind) &&
    run(async () => {
      for (const file of files) {
        // storage.rules refuses a bigger one with an error nobody could read.
        if (file.size > maxMb * 1024 * 1024) throw new Error(`${file.name} is over ${maxMb} MB.`);
        const name = `${Date.now()}-${file.name.replace(/[^\w.-]/g, '').slice(-60) || `${kind}.bin`}`;
        await uploadBytes(ref(storage, `${at}/${name}`), file, { contentType: file.type || undefined });
        await myMediaApi.screen({ kind, name, consentConfirmed: true });
      }
    });

  return (
    <section style={block}>
      <div style={blockTitle}>{title}</div>
      <p style={blockBlurb}>{blurb}</p>
      {items?.length ? (
        <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 10px', display: 'grid', gap: 6 }}>
          {items.map((name) => (
            <li key={name} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5 }}>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {kind === 'photo' ? '🖼' : '▶'} {name}
              </span>
              <Button variant="ghost" disabled={busy} onClick={() => run(() => deleteObject(ref(storage, `${at}/${name}`)))}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p style={{ fontSize: 12.5, margin: '0 0 10px', color: colors.muted }}>
          {items ? 'Nothing here yet — until you add one, the team works without it.' : 'Reading your library…'}
        </p>
      )}
      <input
        type="file"
        accept={accept}
        multiple
        disabled={busy}
        aria-label={`Add to ${title}`}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) void add(files);
        }}
      />
      {busy ? <span style={{ fontSize: 12.5, color: colors.muted, marginLeft: 8 }}>Uploading and checking…</span> : null}
      {error ? <p style={{ fontSize: 12.5, color: colors.danger, margin: '8px 0 0' }}>{error}</p> : null}
    </section>
  );
}

/**
 * Your own voice, one line at a time.
 *
 * The words are typed rather than heard: a browser cannot transcribe without
 * paying somebody, and a recording filed under the wrong line would be put
 * under a reel saying something else. The phone app fills them in from its own
 * speech recognition.
 */
function Voice() {
  const { path } = useWorkspace();
  const [lines, setLines] = useState<VoiceLineDoc[] | null>(null);
  const [line, setLine] = useState('');
  const [clip, setClip] = useState<{ blob: Blob; seconds: number; name: string } | null>(null);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kit = useRef<{ recorder: MediaRecorder; chunks: Blob[]; startedAt: number } | null>(null);

  const load = useCallback(
    () =>
      myMediaApi
        .read({})
        .then((r) => setLines(r.voice))
        .catch((e) => setError(e instanceof Error ? e.message : 'Could not read your recordings.')),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // A recorder left running holds the microphone open after the page moves on.
  useEffect(
    () => () => {
      kit.current?.recorder.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  async function start() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      recorder.onstop = () => {
        const held = kit.current;
        stream.getTracks().forEach((t) => t.stop());
        kit.current = null;
        setRecording(false);
        if (!held || !chunks.length) return;
        const seconds = Math.min(MAX_VOICE_SECONDS, Math.max(1, (Date.now() - held.startedAt) / 1000));
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        setClip({ blob, seconds, name: `recording-${Date.now()}.webm` });
      };
      kit.current = { recorder, chunks, startedAt: Date.now() };
      recorder.start();
      setRecording(true);
    } catch {
      setError('The microphone could not be used. Allow it for this site, or upload a recording instead.');
    }
  }

  const stop = () => kit.current?.recorder.stop();

  async function save() {
    if (!clip) return;
    setBusy(true);
    setError(null);
    try {
      const storagePath = `${path('socialVoice')}/${clip.name}`;
      await uploadBytes(ref(storage, storagePath), clip.blob, { contentType: clip.blob.type || 'audio/webm' });
      await myMediaApi.addVoice({ storagePath, line: line.trim(), seconds: clip.seconds, name: clip.name });
      setClip(null);
      setLine('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The recording could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    try {
      await myMediaApi.removeVoice({ id });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That recording could not be removed.');
    } finally {
      setBusy(false);
    }
  }

  function pickFile(file: File) {
    setError(null);
    if (file.size > 25 * 1024 * 1024) return setError('That recording is over 25 MB. A line should be a few seconds.');
    const audio = new Audio(URL.createObjectURL(file));
    audio.onloadedmetadata = () => {
      const seconds = Number.isFinite(audio.duration) ? audio.duration : 12;
      setClip({ blob: file, seconds: Math.min(MAX_VOICE_SECONDS, Math.max(1, seconds)), name: file.name });
      URL.revokeObjectURL(audio.src);
    };
    audio.onerror = () => setClip({ blob: file, seconds: 12, name: file.name });
  }

  return (
    <section style={{ ...block, borderBottom: 'none', paddingBottom: 0, marginBottom: 0 }}>
      <div style={blockTitle}>Your voice</div>
      <p style={blockBlurb}>
        Record a line the way you would say it — a hook, an offer, your sign-off. Each recording is kept with the words
        it says, and when one fits a reel the team writes those exact words and your recording reads them. Nothing is
        ever put under words you did not say.
      </p>

      {lines?.length ? (
        <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 10px', display: 'grid', gap: 8 }}>
          {lines.map((v) => (
            <li key={v.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 12.5 }}>
              <span style={{ flex: 1, minWidth: 0 }}>
                🎙 &ldquo;{v.line}&rdquo;
                <span style={{ color: colors.muted }}> · {v.seconds.toFixed(1)}s</span>
              </span>
              <Button variant="ghost" disabled={busy} onClick={() => void remove(v.id)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p style={{ fontSize: 12.5, margin: '0 0 10px', color: colors.muted }}>
          {lines ? 'No recordings yet — reels are read by the speech model until you add one.' : 'Reading your recordings…'}
        </p>
      )}

      {clip ? (
        <div style={{ display: 'grid', gap: 8 }}>
          <audio controls src={URL.createObjectURL(clip.blob)} style={{ width: '100%', maxWidth: 360 }} />
          <textarea
            value={line}
            onChange={(e) => setLine(e.target.value)}
            rows={2}
            maxLength={600}
            placeholder="Type exactly what you said in it."
            aria-label="What this recording says"
            style={{
              width: '100%',
              padding: '8px 10px',
              fontSize: 13,
              fontFamily: 'inherit',
              border: `1px solid ${colors.border}`,
              borderRadius: 9,
              background: colors.surface,
              color: colors.text,
              resize: 'vertical',
            }}
          />
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Button onClick={() => void save()} disabled={busy || line.trim().length < 3}>
              {busy ? 'Saving…' : `Save this line (${clip.seconds.toFixed(1)}s)`}
            </Button>
            <Button variant="ghost" onClick={() => setClip(null)} disabled={busy}>
              Throw it away
            </Button>
          </div>
          {line.trim().length > 0 && line.trim().length < 3 ? (
            <p style={{ fontSize: 12, color: colors.muted, margin: 0 }}>Write the words it says, so a reel can use it.</p>
          ) : null}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          {recording ? (
            <Button variant="danger" onClick={stop}>
              Stop recording
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => void start()} disabled={busy}>
              Record a line
            </Button>
          )}
          <label style={{ fontSize: 12.5, fontWeight: 700, color: colors.secondary, cursor: 'pointer' }}>
            or upload one
            <input
              type="file"
              accept="audio/*"
              style={{ display: 'none' }}
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) pickFile(file);
              }}
            />
          </label>
        </div>
      )}
      {error ? <p style={{ fontSize: 12.5, color: colors.danger, margin: '8px 0 0' }}>{error}</p> : null}
    </section>
  );
}

const block: React.CSSProperties = {
  borderBottom: `1px solid ${colors.border}`,
  paddingBottom: 16,
  marginBottom: 16,
};
const blockTitle: React.CSSProperties = { fontSize: 13.5, fontWeight: 800, marginBottom: 4 };
const blockBlurb: React.CSSProperties = { fontSize: 12.5, color: colors.muted, margin: '0 0 10px', lineHeight: 1.5 };
