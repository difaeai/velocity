'use client';

/**
 * Manage social → Automation.
 *
 * When the team works and what they work on. Who they are and what they *say*
 * lives on the Employees page; this screen is the timetable.
 *
 * There is no auto-publish switch. Every run ends in the approval queue, by
 * design — see the header of the backend's pipeline.ts. The one switch on this
 * page that puts words in front of customers without a human is auto-reply, and
 * it is guarded, off by default, and never applies to comments read as safety
 * issues.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { deleteObject, listAll, ref, uploadBytes } from 'firebase/storage';

import { colors } from '@/lib/config';
import { storage } from '@/lib/firebase';
import { useWorkspace } from '@/lib/workspace';
import {
  CAPTION_STYLES,
  SOCIAL_FORMATS,
  SOCIAL_PLATFORMS,
  myMediaApi,
  platformTakes,
  socialApi,
  type CaptionStyleId,
  type SocialFormat,
  type SocialPlatform,
  type SocialReadiness,
  type SocialSettings,
} from '@/lib/api';
import { Button, Card } from '@/components/ui';
import { haveRights } from '@/components/social/ownMedia';
import { FORMAT_META, PLATFORM_META, PlatformBadge, Readiness } from '@/components/social/shared';
import { SkeletonRows, ErrorState } from '@/components/states';

export default function AutomationPage() {
  const { path, house } = useWorkspace();
  const [settings, setSettings] = useState<SocialSettings | null>(null);
  const [readiness, setReadiness] = useState<SocialReadiness | null>(null);
  const [staffed, setStaffed] = useState(0);
  const [coverage, setCoverage] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    socialApi
      .getSettings({})
      .then((r) => {
        setSettings(r.settings);
        setReadiness(r.readiness);
        setStaffed(r.staffed);
        setCoverage(r.coverage);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not read the settings.'));
  }, []);

  function edit(patch: Partial<SocialSettings>) {
    setSettings((s) => (s ? { ...s, ...patch } : s));
    setDirty(true);
    setNotice(null);
  }

  async function save() {
    if (!settings) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await socialApi.updateSettings({
        enabled: settings.enabled,
        runHour: settings.runHour,
        postsPerDay: settings.postsPerDay,
        dailyStory: settings.dailyStory,
        autoRenderVideo: settings.autoRenderVideo,
        captionStyle: settings.captionStyle,
        autoPublish: settings.autoPublish,
        learnFromOwnPage: settings.learnFromOwnPage,
        platforms: settings.platforms,
        formats: settings.formats,
        angles: settings.angles,
        engagementEnabled: settings.engagementEnabled,
        autoReply: settings.autoReply,
      });
      setSettings(res.settings);
      setDirty(false);
      setNotice('Saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  if (!settings) {
    return (
      <Card>
        {error ? <ErrorState error={error} onRetry={() => window.location.reload()} /> : <SkeletonRows rows={4} />}
      </Card>
    );
  }

  const toggleFormat = (format: SocialFormat) => {
    const on = settings.formats.includes(format);
    const next = on ? settings.formats.filter((f) => f !== format) : [...settings.formats, format];
    if (next.length) edit({ formats: next });
  };

  const togglePlatform = (platform: SocialPlatform) =>
    edit({
      platforms: settings.platforms.includes(platform)
        ? settings.platforms.filter((p) => p !== platform)
        : [...settings.platforms, platform],
    });

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <header>
        <h1 style={{ fontSize: 24, fontWeight: 900, marginBottom: 4 }}>Automation</h1>
        <p style={{ color: colors.muted, margin: 0 }}>
          When the team works, what they make, and where it goes. Who does the work, and what they
          are told, is on the{' '}
          <Link href="/dashboard/social/employees" style={{ color: colors.secondary, fontWeight: 700 }}>
            Employees page
          </Link>
          .
        </p>
      </header>

      {error ? <p style={{ color: colors.danger, margin: 0 }}>{error}</p> : null}
      {notice ? <p style={{ color: colors.success, margin: 0 }}>{notice}</p> : null}

      {readiness ? (
        <Card>
          <h2 style={h2}>Before it can run</h2>
          <Readiness
            readiness={readiness}
            connectedCount={settings.platforms.length}
            staffed={staffed}
            house={house}
          />
          {coverage.length ? (
            <p style={{ fontSize: 12.5, color: colors.warn, margin: '12px 0 0', lineHeight: 1.5 }}>
              {coverage[0]}{' '}
              <Link href="/dashboard/social/employees" style={{ color: colors.secondary, fontWeight: 700 }}>
                Hire someone →
              </Link>
            </p>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <h2 style={h2}>The schedule</h2>
        <Toggle
          checked={settings.enabled}
          onChange={(v) => edit({ enabled: v })}
          label="Run every day"
          hint="Off means the desk only works when you press “Make one now” on the overview."
        />

        <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', marginTop: 14 }}>
          <Field label="Hour of the day (PKT)" hint="When the team starts. Everything lands in the queue.">
            <select
              value={settings.runHour}
              onChange={(e) => edit({ runHour: Number(e.target.value) })}
              style={inputStyle}
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00
                </option>
              ))}
            </select>
          </Field>
          <Field label="Pieces a day" hint="Each one takes the next format in the rotation.">
            <select
              value={settings.postsPerDay}
              onChange={(e) => edit({ postsPerDay: Number(e.target.value) })}
              style={inputStyle}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <label
          style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginTop: 14, cursor: 'pointer' }}
        >
          <input
            type="checkbox"
            checked={settings.dailyStory}
            onChange={(e) => edit({ dailyStory: e.target.checked })}
            style={{ marginTop: 3 }}
          />
          <span style={{ fontSize: 13 }}>
            A story every day, on top of the rotation
            <span style={{ display: 'block', fontSize: 12, color: colors.muted, marginTop: 2 }}>
              Stories are for the people who already follow us, and a ring on the profile most days is the
              difference between a company and a logo. Skipped on a day the rotation already made one.
            </span>
          </span>
        </label>

        <label
          style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginTop: 12, cursor: 'pointer' }}
        >
          <input
            type="checkbox"
            checked={settings.autoRenderVideo}
            onChange={(e) => edit({ autoRenderVideo: e.target.checked })}
            style={{ marginTop: 3 }}
          />
          <span style={{ fontSize: 13 }}>
            Make the pictures and videos automatically
            <span style={{ display: 'block', fontSize: 12, color: colors.muted, marginTop: 2 }}>
              Every picture and reel is made on our own machines, at no charge for a piece, and one that fails is tried
              again within minutes. A picture you upload yourself is never overwritten. Off, each piece waits until
              you press its button in the queue.
            </span>
          </span>
        </label>

        {settings.autoRenderVideo && (
          <div style={{ marginTop: 12, marginLeft: 26 }}>
            <Field
              label="Captions on the videos"
              hint="Vexa writes the script, so she knows how long every word takes to say — the words are timed from that, not from listening back to the video."
            >
              <select
                value={settings.captionStyle ?? ''}
                onChange={(e) => edit({ captionStyle: (e.target.value || null) as CaptionStyleId | null })}
                style={inputStyle}
              >
                <option value="">Let the desk choose, video by video</option>
                {CAPTION_STYLES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>
            <p style={{ fontSize: 12, color: colors.muted, marginTop: 6, lineHeight: 1.5 }}>
              {settings.captionStyle
                ? CAPTION_STYLES.find((s) => s.id === settings.captionStyle)?.what
                : 'Real footage behind the words gets Spotlight, a landscape video gets Subtitle, and a bare background keeps the big Kinetic type. Pin one instead if your videos have to look the same as each other.'}
            </p>
          </div>
        )}

        <label
          style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginTop: 12, cursor: 'pointer' }}
        >
          <input
            type="checkbox"
            checked={settings.learnFromOwnPage}
            onChange={(e) => edit({ learnFromOwnPage: e.target.checked })}
            style={{ marginTop: 3 }}
          />
          <span style={{ fontSize: 13 }}>
            Read our own page and learn from it
            <span style={{ display: 'block', fontSize: 12, color: colors.muted, marginTop: 2 }}>
              An hour before the team starts, it reads how our own posts actually did — ranked by how far each
              went past our own normal, not by raw views — and brings it to standup. Free to read; one model
              call a day to make sense of it. See <strong>What is working</strong>.
            </span>
          </span>
        </label>

        <p style={{ fontSize: 12.5, color: colors.muted, marginTop: 14, marginBottom: 0 }}>
          {settings.autoPublish
            ? 'Auto-publish is on: finished pieces go straight out, with nothing in front of them.'
            : 'Nothing publishes itself. Every piece stops in the approval queue for you to approve, send back, reject or delete.'}
        </p>
      </Card>

      <Library
        folder={path('socialMusic')}
        title="Reel music"
        accept="audio/*"
        maxMb={30}
        icon="♪"
        blurb={
          <>
            Every reel the desk cuts gets one of these tracks under it, faded in and out. Instagram&apos;s trending
            sounds cannot be added automatically — no app is allowed to, and a copyrighted song inside the file gets
            the reel muted. So upload tracks cleared for Instagram: the Meta Sound Collection (Meta Business Suite →
            Sound collection) or Pixabay Music. Pick ones that start strong — a reel plays from the track&apos;s first
            second. This week&apos;s trending sounds are listed on each reel in the queue, for when you post one by
            hand. Empty, reels are silent.
          </>
        }
      />

      <Library
        folder={path('socialClips')}
        clips
        title="Our clips"
        accept="video/*"
        maxMb={60}
        icon="▶"
        blurb={
          <>
            Your own footage — you, your work, your place, your customers. Each reel cuts to one clip per line, taking ours first
            and filling the rest with Pixabay stock. Short clips of 5–15 seconds work best; the reel uses each
            clip&apos;s opening seconds.
          </>
        }
      />

      <Card>
        <h2 style={h2}>Publishing without you</h2>
        <p style={{ fontSize: 12.5, color: colors.muted, margin: '0 0 12px', lineHeight: 1.5 }}>
          Off, every piece waits in the queue for you. On, it goes out the moment the team finishes it — no
          score threshold, no hold-back. What still holds either way lives in the writing rather than in a
          check: every number must come from the live figures, no competitor is ever named, and nothing
          promises an income. Each piece is still scored and still readable afterwards, so a weak one that went
          out can be found. It just is not stopped.
        </p>
        <label
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            cursor: 'pointer',
            padding: 12,
            borderRadius: 10,
            border: `1px solid ${settings.autoPublish ? '#ff8a3d66' : colors.border}`,
            background: settings.autoPublish ? '#ff8a3d12' : 'transparent',
          }}
        >
          <input
            type="checkbox"
            checked={settings.autoPublish}
            onChange={(e) => edit({ autoPublish: e.target.checked })}
            style={{ marginTop: 3 }}
          />
          <span style={{ fontSize: 13 }}>
            <strong>Post everything automatically, without my approval</strong>
            <span style={{ display: 'block', fontSize: 12, color: colors.muted, marginTop: 2 }}>
              Published under your own name to the connected networks. A post can be deleted
              afterwards; a screenshot of it cannot. This switch is the only thing that stops it — turn it off
              and the next run waits for you again. YouTube is the exception, whatever this says: anything
              going to your channel waits for your Approve, because YouTube's rules require your consent
              piece by piece.
            </span>
          </span>
        </label>
      </Card>

      <Card>
        <h2 style={h2}>The format rotation</h2>
        <p style={{ fontSize: 12.5, color: colors.muted, margin: '0 0 12px' }}>
          Runs in order and repeats, so the grid is not five videos deep. Reels appear more than once on purpose —
          they are what travels.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          {SOCIAL_FORMATS.map((format) => {
            const count = settings.formats.filter((f) => f === format).length;
            return (
              <button
                key={format}
                onClick={() => toggleFormat(format)}
                title={FORMAT_META[format].note}
                style={{
                  border: `1px solid ${count ? colors.primary : colors.border}`,
                  background: count ? `${colors.primary}12` : 'transparent',
                  color: count ? colors.primary : colors.muted,
                  borderRadius: 999,
                  padding: '6px 14px',
                  fontSize: 12.5,
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                {FORMAT_META[format].glyph} {FORMAT_META[format].label}
                {count > 1 ? ` ×${count}` : ''}
              </button>
            );
          })}
        </div>
        <div style={{ fontSize: 12.5, color: colors.muted }}>
          Order: {settings.formats.map((f) => FORMAT_META[f].label).join(' → ')} → repeat
        </div>
      </Card>

      <Card>
        <h2 style={h2}>Where it goes</h2>
        <p style={{ fontSize: 12.5, color: colors.muted, margin: '0 0 12px' }}>
          The default targets. The social manager narrows them per piece — a story never goes to YouTube, whatever is
          ticked here.
        </p>
        <div style={{ display: 'grid', gap: 10 }}>
          {SOCIAL_PLATFORMS.filter((p) => p !== 'tiktok').map((platform) => {
            const on = settings.platforms.includes(platform);
            const takes = SOCIAL_FORMATS.filter((f) => platformTakes(platform, f));
            return (
              <label
                key={platform}
                style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', alignItems: 'center', cursor: 'pointer' }}
              >
                <input type="checkbox" checked={on} onChange={() => togglePlatform(platform)} />
                <PlatformBadge platform={platform} size={26} />
                <span style={{ fontSize: 13, fontWeight: 700, minWidth: 120 }}>
                  {PLATFORM_META[platform].label}
                </span>
                <span style={{ fontSize: 12, color: colors.muted }}>
                  takes {takes.map((f) => FORMAT_META[f].label.toLowerCase()).join(', ')}
                </span>
              </label>
            );
          })}
        </div>
      </Card>

      <Card>
        <h2 style={h2}>The angle rotation</h2>
        <p style={{ fontSize: 12.5, color: colors.muted, margin: '0 0 10px' }}>
          One angle per run, in order, so the feed does not become the same post with different words. One per line.
        </p>
        <textarea
          value={settings.angles.join('\n')}
          onChange={(e) =>
            edit({ angles: e.target.value.split('\n').map((a) => a.trim()).filter(Boolean) })
          }
          rows={6}
          style={{ ...inputStyle, resize: 'vertical', lineHeight: 1.6 }}
        />
      </Card>

      <Card>
        <h2 style={h2}>Comments</h2>
        <Toggle
          checked={settings.engagementEnabled}
          onChange={(v) => edit({ engagementEnabled: v, ...(v ? {} : { autoReply: false }) })}
          label="Read the comments every two hours"
          hint="Awaaz pulls in what people said under everything published in the last fortnight and drafts a reply to each."
        />
        <div style={{ marginTop: 12 }}>
          <Toggle
            checked={settings.autoReply}
            onChange={(v) => edit({ autoReply: v })}
            disabled={!settings.engagementEnabled}
            label="Send those replies without me reading them"
            hint="Leave this off until you have read a few dozen drafts. Safety comments and spam are never auto-sent either way, and nor are YouTube replies — YouTube requires your consent on each one, so those always wait for your Send."
          />
        </div>
        {settings.lastEngagementAtMs ? (
          <p style={{ fontSize: 12.5, color: colors.muted, marginTop: 12, marginBottom: 0 }}>
            Last check: {new Date(settings.lastEngagementAtMs).toLocaleString('en-PK')} —{' '}
            {settings.lastEngagementStatus}
          </p>
        ) : null}
      </Card>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <Button onClick={save} disabled={busy || !dirty}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
        {dirty ? <span style={{ fontSize: 12.5, color: colors.warn }}>Unsaved changes.</span> : null}
      </div>
    </div>
  );
}

/**
 * A folder the renderer reads under every reel (backend `footage.ts`): the
 * music and our own clips. Stored straight in the bucket: the folder listing
 * is the library.
 */
function Library({
  folder,
  title,
  accept,
  maxMb,
  icon,
  blurb,
  clips,
}: {
  folder: string;
  title: string;
  accept: string;
  maxMb: number;
  icon: string;
  blurb: React.ReactNode;
  /** Footage is checked before a reel may use it. Music is not. */
  clips?: boolean;
}) {
  const [items, setItems] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      listAll(ref(storage, folder))
        .then((r) => setItems(r.items.map((i) => i.name).sort()))
        .catch((e) => setError(e instanceof Error ? e.message : 'Could not read the library.')),
    [folder],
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
    (!clips || haveRights('clip')) &&
    run(async () => {
      for (const file of files) {
        // storage.rules refuses anything bigger, with an error nobody could read.
        if (file.size > maxMb * 1024 * 1024) throw new Error(`${file.name} is over ${maxMb} MB.`);
        const name = file.name.replace(/[^\w.-]/g, '').slice(-100) || `${Date.now()}`;
        await uploadBytes(ref(storage, `${folder}/${name}`), file, {
          contentType: file.type || (accept.startsWith('audio') ? 'audio/mpeg' : 'video/mp4'),
        });
        if (clips) await myMediaApi.screen({ kind: 'clip', name, consentConfirmed: true });
      }
    });

  return (
    <Card>
      <h2 style={h2}>{title}</h2>
      <p style={{ fontSize: 12.5, color: colors.muted, margin: '0 0 12px', lineHeight: 1.5 }}>{blurb}</p>
      {items?.length ? (
        <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 12px', display: 'grid', gap: 6 }}>
          {items.map((name) => (
            <li key={name} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {icon} {name}
              </span>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => run(() => deleteObject(ref(storage, `${folder}/${name}`)))}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <div style={{ margin: '0 0 12px' }}>
          {items ? (
            <p style={{ fontSize: 13, margin: 0 }}>
              Nothing uploaded here yet — until you add a file, the team works without it. Upload one below.
            </p>
          ) : error ? null : (
            <SkeletonRows rows={2} h={32} />
          )}
        </div>
      )}
      <input
        type="file"
        accept={accept}
        multiple
        disabled={busy}
        aria-label={`Upload to ${title}`}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) void add(files);
        }}
      />
      {busy && <span style={{ fontSize: 12.5, color: colors.muted, marginLeft: 8 }}>Working…</span>}
      {error && <p style={{ fontSize: 12.5, color: colors.danger, margin: '8px 0 0' }}>{error}</p>}
    </Card>
  );
}

const h2: React.CSSProperties = { fontSize: 15, fontWeight: 800, margin: 0, marginBottom: 12 };

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  fontSize: 13,
  fontFamily: 'inherit',
  border: `1px solid ${colors.border}`,
  borderRadius: 9,
  background: colors.surface,
  color: colors.text,
};

function Field({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div>
      <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 11.5, color: colors.muted, marginBottom: 6 }}>{hint}</div>
      {children}
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint: string;
  disabled?: boolean;
}) {
  return (
    <label
      style={{
        display: 'flex',
        gap: 10,
        alignItems: 'flex-start',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        style={{ marginTop: 3 }}
      />
      <span>
        <span style={{ fontSize: 13.5, fontWeight: 700, display: 'block' }}>{label}</span>
        <span style={{ fontSize: 12.5, color: colors.muted }}>{hint}</span>
      </span>
    </label>
  );
}
