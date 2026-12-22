'use client';

/**
 * What is going viral — the research desk watches short videos itself.
 *
 * The desk could already find what was travelling (competitor accounts, ranked
 * against each account's own median) and it could already take a video apart in
 * detail, but only one the owner handed it. This box joins the two: it finds the
 * most-viewed recent short videos in our market, watches each one, and reads
 * back how they are built — the hook, the beats, the words on screen, the cut.
 *
 * Everything with a number on it is measured, not felt. The views come from
 * YouTube, the length is the file's real length, and the "about N seconds, about
 * N beats" line is the median of what was watched, computed on the backend. The
 * model's part is reading what is inside a video, which is the one thing here no
 * arithmetic can do.
 *
 * It is not a report nobody acts on: the same numbers set how long the desk's
 * own reels run and how their captions look, and the hooks go to the writer on
 * every piece. Hand the desk a raw video in **My media** and it is cut to these
 * beats like any other footage.
 */

import { useCallback, useEffect, useState } from 'react';

import { researchApi, type ViralStudyDoc, type ViralStyleResult } from '@/lib/api';
import { Button, Card, glass } from '@/components/ui';
import { SkeletonRows } from '@/components/states';
import { colors } from '@/lib/config';

const CAPTION_WORD: Record<string, string> = {
  kinetic: 'word by word, the whole way through',
  spotlight: 'one line at a time, large',
  subtitle: 'as subtitles along the bottom',
  boxed: 'in a solid box',
};

const views = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M views` : n >= 1_000 ? `${Math.round(n / 1_000)}K views` : `${n} views`;

export function ViralStudy() {
  const [style, setStyle] = useState<ViralStyleResult | null>(null);
  const [links, setLinks] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  // What has already been learned, on arrival: watching costs a minute a video,
  // so the box opens with the last study rather than starting one.
  useEffect(() => {
    researchApi
      .viralStyle({})
      .then(setStyle)
      .catch((e) => setError(e instanceof Error ? e.message : 'What the desk learned could not be read.'));
  }, []);

  const watch = useCallback(async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const paste = links
        .split(/[\s,]+/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 3);
      const res = await researchApi.studyViral(paste.length ? { links: paste } : {});
      setStyle(res);
      setNote(res.note);
      setLinks('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The desk could not watch anything this time.');
    } finally {
      setBusy(false);
    }
  }, [links]);

  return (
    <Card style={{ marginBottom: 16 }}>
      <h2 style={{ fontSize: 15, fontWeight: 800, margin: '0 0 6px' }}>What is going viral</h2>
      <p style={{ fontSize: 12.5, color: colors.muted, margin: '0 0 14px', lineHeight: 1.55 }}>
        The desk finds the most-watched short videos in your market, watches each one and takes it apart — the first
        three seconds, every beat, the words on screen, how it cuts. What it learns sets how long your own reels run and
        how their captions look, and the hooks go to your writer on every piece. It copies how they are built, never
        what is in them.
      </p>

      {style?.studied ? (
        <div style={{ ...glass, borderRadius: 12, padding: 14, marginBottom: 14 }}>
          <p style={{ fontSize: 13, fontWeight: 700, margin: 0 }}>
            Learned from {style.studied} video{style.studied === 1 ? '' : 's'}
          </p>
          <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12.5, color: colors.muted, lineHeight: 1.7 }}>
            {style.seconds ? (
              <li>
                They run about <strong style={{ color: colors.text }}>{style.seconds} seconds</strong>
                {style.beats ? (
                  <>
                    , cut into about <strong style={{ color: colors.text }}>{style.beats} beats</strong>
                  </>
                ) : null}
                . Your reels are cut to that length.
              </li>
            ) : null}
            <li>
              {style.withOnScreenText} of {style.studied} keep words on the screen through most of the video
              {style.captionStyle ? (
                <>
                  , so yours are captioned <strong style={{ color: colors.text }}>{CAPTION_WORD[style.captionStyle]}</strong>
                  {' '}unless you have pinned a look yourself.
                </>
              ) : (
                '. Too few agree to change your caption look.'
              )}
            </li>
            {style.pacing.length ? <li>How they cut: {style.pacing.join(' · ')}</li> : null}
          </ul>
          {style.hooks.length ? (
            <>
              <p style={{ fontSize: 12, fontWeight: 700, margin: '12px 0 4px' }}>The openings that travelled</p>
              <div style={{ display: 'grid', gap: 6 }}>
                {style.hooks.map((h) => (
                  <p key={h.url} style={{ fontSize: 12.5, color: colors.muted, margin: 0, lineHeight: 1.5 }}>
                    “{h.hook}” <span style={{ opacity: 0.75 }}>· {views(h.views)}</span>
                  </p>
                ))}
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <Button onClick={() => void watch()} disabled={busy}>
          {busy ? 'Watching…' : style?.studied ? 'Watch three more' : 'Go and watch what is working'}
        </Button>
        {busy ? (
          <span style={{ fontSize: 12.5, color: colors.muted }}>
            It watches three videos end to end — a few minutes.
          </span>
        ) : null}
      </div>

      <input
        value={links}
        onChange={(e) => setLinks(e.target.value)}
        placeholder="Or paste YouTube links to study instead (up to three)"
        style={{ ...glass, borderRadius: 10, padding: '9px 12px', fontSize: 12.5, width: '100%', marginTop: 10 }}
      />

      {note ? <p style={{ fontSize: 12.5, color: colors.muted, margin: '12px 0 0' }}>{note}</p> : null}
      {error ? <p style={{ fontSize: 12.5, color: colors.danger, margin: '12px 0 0' }}>{error}</p> : null}
      {busy ? (
        <div style={{ marginTop: 14 }}>
          <SkeletonRows rows={2} h={64} label="Watching" />
        </div>
      ) : null}

      {style?.studies.length ? (
        <div style={{ display: 'grid', gap: 10, marginTop: 16 }}>
          {style.studies.map((s) => (
            <StudyRow key={s.videoId} study={s} open={open === s.videoId} onToggle={() => setOpen(open === s.videoId ? null : s.videoId)} />
          ))}
        </div>
      ) : null}
    </Card>
  );
}

function StudyRow({ study, open, onToggle }: { study: ViralStudyDoc; open: boolean; onToggle: () => void }) {
  const r = study.read;
  return (
    <div style={{ ...glass, borderRadius: 12, padding: 12 }}>
      <button
        onClick={onToggle}
        style={{ display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
      >
        <p style={{ fontSize: 13, fontWeight: 700, margin: 0, color: colors.text }}>{study.title || study.url}</p>
        <p style={{ fontSize: 12, color: colors.muted, margin: '4px 0 0' }}>
          {study.channel ? `${study.channel} · ` : ''}
          {study.views ? `${views(study.views)} · ` : ''}
          {study.seconds}s · {r.beats.length} beats
        </p>
        <p style={{ fontSize: 12.5, color: colors.text, margin: '8px 0 0', lineHeight: 1.5 }}>
          <strong>Its hook:</strong> {r.hook}
        </p>
      </button>

      {open ? (
        <div style={{ marginTop: 10, borderTop: `1px solid ${colors.border}`, paddingTop: 10 }}>
          {r.beats.length ? (
            <div style={{ display: 'grid', gap: 4, marginBottom: 10 }}>
              {r.beats.map((b, i) => (
                <p key={i} style={{ fontSize: 12, color: colors.muted, margin: 0, lineHeight: 1.5 }}>
                  <span style={{ fontWeight: 700, color: colors.text }}>{b.at}</span> {b.what}
                  {b.onScreen ? <span style={{ opacity: 0.8 }}> — on screen: “{b.onScreen}”</span> : null}
                </p>
              ))}
            </div>
          ) : null}
          {([
            ['How it cuts', r.pacing],
            ['How it looks', r.look],
            ['How it sounds', r.sound],
            ['Why people watch it out', r.whyItWorks.join('; ')],
            ['Our version of it', r.ourVersion],
          ] as const)
            .filter(([, v]) => v)
            .map(([label, v]) => (
              <p key={label} style={{ fontSize: 12.5, color: colors.muted, margin: '0 0 6px', lineHeight: 1.5 }}>
                <strong style={{ color: colors.text }}>{label}:</strong> {v}
              </p>
            ))}
          {r.dontCopy.length ? (
            <p style={{ fontSize: 12, color: colors.warn, margin: '6px 0 0', lineHeight: 1.5 }}>
              Never reuse: {r.dontCopy.join('; ')}
            </p>
          ) : null}
          <a
            href={study.url}
            target="_blank"
            rel="noreferrer"
            style={{ fontSize: 12, color: colors.primary, display: 'inline-block', marginTop: 8 }}
          >
            Watch it yourself
          </a>
        </div>
      ) : null}
    </div>
  );
}
