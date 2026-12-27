'use client';

/**
 * Pieces shared across the Manage social pages: how each role, network and
 * format is labelled, the mascots, and the small components (status pill, work
 * log, readiness checklist) that appear on more than one screen.
 *
 * The mascots are hand-drawn SVG rather than generated images on purpose: they
 * render with no key, no network call and no cost, they are crisp at 22px in a
 * queue row and at 96px on the employees page, and they never change between
 * deploys — which is what makes a designer look like a designer at a glance.
 *
 * They belong to the *role*, not the person. Hire three designers and they
 * share a face; what distinguishes them is their name, which is the thing you
 * chose.
 */
import type {
  SocialFormat,
  SocialPlatform,
  SocialPostDoc,
  SocialRole,
  SocialStage,
  SocialWorkEntry,
} from '@/lib/api';
import { SOCIAL_STAGES } from '@/lib/api';
import { colors } from '@/lib/config';

export const PLATFORM_META: Record<
  SocialPlatform,
  { label: string; glyph: string; brand: string; note: string }
> = {
  facebook: {
    label: 'Facebook Page',
    glyph: 'f',
    brand: '#1877f2',
    note: 'Reels, video, photo posts, carousels and stories.',
  },
  instagram: {
    label: 'Instagram',
    glyph: 'ig',
    brand: '#c13584',
    note: 'Reels, carousels, single posts and stories.',
  },
  youtube: { label: 'YouTube', glyph: '▶', brand: '#ff0000', note: 'Shorts and full-width video.' },
  tiktok: { label: 'TikTok', glyph: '♪', brand: '#010101', note: 'Video, through the Content Posting API.' },
  threads: { label: 'Threads', glyph: '@', brand: '#000000', note: 'Video, images and carousels.' },
  x: { label: 'X', glyph: '𝕏', brand: '#000000', note: 'Single posts with one image.' },
  linkedin: { label: 'LinkedIn', glyph: 'in', brand: '#0a66c2', note: 'Reels and single posts, as the page or a person.' },
  pinterest: { label: 'Pinterest', glyph: 'P', brand: '#e60023', note: 'Pins — pictures and video — on one board.' },
};

export const FORMAT_META: Record<SocialFormat, { label: string; glyph: string; note: string }> = {
  reel: { label: 'Reel', glyph: '📱', note: '9:16 video, ~20s. The format that travels.' },
  video: { label: 'Video', glyph: '🎬', note: '16:9 video, ~30s. YouTube and the Facebook feed.' },
  carousel: { label: 'Carousel', glyph: '🖼️', note: '5 swipeable 4:5 slides.' },
  post: { label: 'Post', glyph: '🟩', note: 'One 4:5 image and a caption.' },
  story: { label: 'Story', glyph: '⚡', note: 'One 9:16 frame, gone in 24 hours.' },
};

// ── the jobs ────────────────────────────────────────────────────────────────

export const ROLE_META: Record<
  SocialRole,
  { label: string; short: string; colour: string; stage: SocialStage; does: string }
> = {
  'research-assistant': {
    label: 'Research assistant',
    short: 'Research',
    colour: '#28c76f',
    stage: 'research',
    does: 'Searches every morning: what is travelling on people’s feeds, what others in your line are posting, which hook shapes keep coming back. Brings it to the planning meeting with the pages it came from.',
  },
  'content-writer': {
    label: 'Content writer',
    short: 'Writing',
    colour: '#ccff00',
    stage: 'script',
    does: 'Writes the hook, the shots or slides, the voiceover and the caption. Ruthless about the first three seconds, and never writes a number nobody gave them.',
  },
  'seo-expert': {
    label: 'SEO expert',
    short: 'SEO',
    colour: '#00cfc1',
    stage: 'seo',
    does: 'Briefs the writer before they write: the query this piece should answer, the phrases that belong in the copy, hashtags people actually search, and real alt text.',
  },
  'google-seo-expert': {
    label: 'Google SEO expert',
    short: 'Search',
    colour: '#4db8ff',
    stage: 'search',
    does: 'Writes the YouTube title, description and tags the video is posted with — used verbatim — and names the one query your website should try to own.',
  },
  designer: {
    label: 'Designer',
    short: 'Design',
    colour: '#ff8a3d',
    stage: 'design',
    does: 'Decides how every picture looks — subject, light, text, where your colour sits — and the desk draws it from that. Upload your own picture in the queue to replace one.',
  },
  'video-editor': {
    label: 'Video editor',
    short: 'Editing',
    colour: '#b07dff',
    stage: 'video',
    does: 'Plans the video second by second — pacing, the surprise that keeps people watching, the sound — and the desk makes the reel. Upload your own video in the queue to replace it.',
  },
  'youtube-ads-expert': {
    label: 'YouTube ads expert',
    short: 'Ads',
    colour: '#ff5c8a',
    stage: 'ads',
    does: 'Writes the campaign brief a human takes into Google Ads: objective, five-second hooks to test, targeting, budget range and what success would look like. Spends nothing itself.',
  },
  'social-manager': {
    label: 'Social media manager',
    short: 'Distribution',
    colour: '#ffd166',
    stage: 'distribute',
    does: 'Rewrites the caption for each network, decides where the piece belongs, publishes it, drafts a reply to every comment — and runs the paid ads on Meta: budget, audience, the ad itself, and CPC, CTR and cost per result afterwards.',
  },
};

export const STAGE_META: Record<SocialStage, { label: string; role: SocialRole }> = {
  research: { label: 'Research', role: 'research-assistant' },
  seo: { label: 'Keywords', role: 'seo-expert' },
  script: { label: 'Writing', role: 'content-writer' },
  search: { label: 'YouTube & Google', role: 'google-seo-expert' },
  design: { label: 'Pictures', role: 'designer' },
  video: { label: 'Video', role: 'video-editor' },
  ads: { label: 'Ad idea', role: 'youtube-ads-expert' },
  distribute: { label: 'Posting', role: 'social-manager' },
};

/** The mascots. One 64×64 viewBox per role, drawn to read at any size. */
export function Mascot({ role, size = 44 }: { role: SocialRole; size?: number }) {
  const accent = ROLE_META[role].colour;
  const body = '#1a1c1c';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={ROLE_META[role].label}
      style={{ flex: 'none', display: 'block' }}
    >
      <rect x="2" y="2" width="60" height="60" rx="18" fill={body} />

      {role === 'research-assistant' ? (
        <>
          {/* a clipboard being read through a lens */}
          <rect x="14" y="14" width="28" height="36" rx="4" fill={accent} />
          <path d="M22 22h12M22 29h12M22 36h8" stroke={body} strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="43" cy="38" r="10" fill="none" stroke="#fff" strokeWidth="3.4" />
          <path d="M50 45l6 6" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
        </>
      ) : null}

      {role === 'content-writer' ? (
        <>
          {/* a nib, mid-stroke */}
          <path d="M20 44 L38 16 L46 22 L28 50 Z" fill={accent} />
          <path d="M28 50 L20 44 L18 52 Z" fill="#fff" opacity="0.9" />
          <circle cx="26" cy="26" r="3.2" fill="#fff" />
          <circle cx="36" cy="33" r="2.4" fill={body} />
          <path d="M14 54 Q32 60 52 52" stroke={accent} strokeWidth="2.5" fill="none" strokeLinecap="round" />
        </>
      ) : null}

      {role === 'seo-expert' ? (
        <>
          {/* a hashtag climbing */}
          <path
            d="M24 16 L20 48 M40 16 L36 48 M14 26 H46 M12 38 H44"
            stroke={accent}
            strokeWidth="4.5"
            strokeLinecap="round"
          />
          <path d="M40 44 L48 34 L56 40" stroke="#fff" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="56" cy="40" r="3.4" fill="#fff" />
        </>
      ) : null}

      {role === 'google-seo-expert' ? (
        <>
          {/* a globe, and a results list with the top slot taken */}
          <circle cx="26" cy="30" r="15" fill="none" stroke={accent} strokeWidth="3.6" />
          <path d="M11 30h30M26 15c8 8 8 22 0 30-8-8-8-22 0-30Z" stroke={accent} strokeWidth="2.8" fill="none" />
          <rect x="12" y="48" width="40" height="5" rx="2.5" fill="#fff" />
          <rect x="44" y="20" width="10" height="22" rx="3" fill={accent} />
          <rect x="44" y="14" width="10" height="5" rx="2.5" fill="#fff" />
        </>
      ) : null}

      {role === 'designer' ? (
        <>
          {/* a palette blob with a bitten-out thumb hole */}
          <path
            d="M32 12c11 0 20 8 20 18 0 6-5 8-9 8-3 0-5 2-5 5 0 4-3 7-8 7-11 0-18-9-18-19S21 12 32 12Z"
            fill={accent}
          />
          <circle cx="24" cy="26" r="3.4" fill={body} />
          <circle cx="38" cy="24" r="3.4" fill={body} />
          <circle cx="43" cy="35" r="2.6" fill="#fff" />
          <circle cx="27" cy="38" r="2.6" fill="#fff" />
        </>
      ) : null}

      {role === 'video-editor' ? (
        <>
          {/* a clapper board mid-clap, with speed lines */}
          <rect x="16" y="26" width="34" height="24" rx="4" fill={accent} />
          <path d="M16 24 L48 16 L51 24 L19 32 Z" fill="#fff" />
          <path d="M24 22 L27 30 M33 20 L36 28 M42 18 L45 26" stroke={body} strokeWidth="2.6" />
          <circle cx="27" cy="38" r="3" fill={body} />
          <circle cx="39" cy="38" r="3" fill={body} />
          <path d="M6 34 H13 M4 42 H12" stroke={accent} strokeWidth="3" strokeLinecap="round" />
        </>
      ) : null}

      {role === 'youtube-ads-expert' ? (
        <>
          {/* a play button, and the money it costs */}
          <rect x="10" y="16" width="36" height="26" rx="7" fill={accent} />
          <path d="M26 23 L36 29 L26 35 Z" fill={body} />
          <circle cx="46" cy="44" r="11" fill="#fff" />
          <path
            d="M42 39h7a3.5 3.5 0 0 1 0 7h-7m0 0h8m-8 4h8"
            stroke={body}
            strokeWidth="2.4"
            fill="none"
            strokeLinecap="round"
          />
        </>
      ) : null}

      {role === 'social-manager' ? (
        <>
          {/* a speech bubble that is also a megaphone */}
          <path
            d="M14 18h36a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H30l-10 8v-8h-6a4 4 0 0 1-4-4V22a4 4 0 0 1 4-4Z"
            fill={accent}
          />
          <circle cx="26" cy="31" r="3.2" fill={body} />
          <circle cx="38" cy="31" r="3.2" fill={body} />
          <path d="M24 39c3 3 13 3 16 0" stroke={body} strokeWidth="2.4" fill="none" strokeLinecap="round" />
        </>
      ) : null}
    </svg>
  );
}

const WORK_STATE_STYLE: Record<SocialWorkEntry['state'] | 'idle', { dot: string; label: string }> = {
  idle: { dot: '#c8d0cb', label: 'Not started' },
  working: { dot: '#2a78d6', label: 'Working' },
  done: { dot: '#0ca30c', label: 'Done' },
  briefed: { dot: '#fab219', label: 'Waiting for a picture or video' },
  skipped: { dot: '#9aa5a0', label: 'Skipped' },
  failed: { dot: '#d03b3b', label: 'Failed' },
};

/**
 * The working day, live: every stage this format runs, who has it, and what
 * they are doing. This is the answer to "what is actually happening right now",
 * which a single status word never is.
 */
export function WorkLine({
  work,
  format,
  compact = false,
}: {
  work: Partial<Record<SocialStage, SocialWorkEntry>> | undefined;
  format: SocialFormat | undefined;
  compact?: boolean;
}) {
  const still = format === 'carousel' || format === 'post' || format === 'story';
  const stages = SOCIAL_STAGES.filter((s) => !(still && (s === 'video' || s === 'ads')));

  return (
    <div style={{ display: 'grid', gap: compact ? 7 : 11 }}>
      {stages.map((stage) => {
        const entry = work?.[stage];
        const state = WORK_STATE_STYLE[entry?.state ?? 'idle'];
        const role = entry?.role ?? STAGE_META[stage].role;
        return (
          <div key={stage} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <Mascot role={role} size={compact ? 22 : 30} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' }}>
                <span style={{ fontSize: compact ? 12 : 13, fontWeight: 800 }}>
                  {entry?.name ?? '—'}
                </span>
                <span style={{ fontSize: 11, color: colors.muted, fontWeight: 700 }}>
                  {STAGE_META[stage].label}
                </span>
                <span
                  aria-hidden
                  style={{ width: 7, height: 7, borderRadius: 999, background: state.dot, flex: 'none' }}
                />
                <span style={{ fontSize: 11, color: colors.muted }}>{state.label}</span>
              </div>
              <div style={{ fontSize: 12.5, color: colors.muted, lineHeight: 1.35 }}>
                {entry?.error ?? entry?.note ?? 'Waiting for their turn.'}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function PlatformBadge({ platform, size = 34 }: { platform: SocialPlatform; size?: number }) {
  const meta = PLATFORM_META[platform];
  return (
    <span
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.28,
        background: meta.brand,
        color: '#fff',
        display: 'grid',
        placeItems: 'center',
        fontWeight: 800,
        fontSize: size * 0.42,
        flex: 'none',
      }}
    >
      {meta.glyph}
    </span>
  );
}

export function FormatChip({ format }: { format: SocialFormat | undefined }) {
  const meta = FORMAT_META[format ?? 'reel'];
  return (
    <span
      title={meta.note}
      style={{
        background: `${colors.primary}12`,
        color: colors.primary,
        borderRadius: 999,
        padding: '3px 10px',
        fontSize: 11,
        fontWeight: 800,
        whiteSpace: 'nowrap',
      }}
    >
      {meta.glyph} {meta.label}
    </span>
  );
}

const STATUS_STYLE: Record<string, { bg: string; fg: string; label: string }> = {
  connected: { bg: '#0ca30c1a', fg: '#0a7a0a', label: 'Connected' },
  error: { bg: '#d03b3b1a', fg: '#a52c2c', label: 'Needs attention' },
  disconnected: { bg: '#6f7a721a', fg: '#5c665f', label: 'Not connected' },

  active: { bg: '#0ca30c1a', fg: '#0a7a0a', label: 'On the team' },
  off_duty: { bg: '#6f7a721a', fg: '#5c665f', label: 'Off duty' },

  planning: { bg: '#2a78d61a', fg: '#1f5ba3', label: 'Planning' },
  researching: { bg: '#2a78d61a', fg: '#1f5ba3', label: 'Researching' },
  drafting: { bg: '#2a78d61a', fg: '#1f5ba3', label: 'Writing' },
  optimising: { bg: '#2a78d61a', fg: '#1f5ba3', label: 'Finishing' },
  designing: { bg: '#2a78d61a', fg: '#1f5ba3', label: 'Designing' },
  rendering: { bg: '#2a78d61a', fg: '#1f5ba3', label: 'Making video' },
  awaiting_approval: { bg: '#fab2192e', fg: '#8a6100', label: 'Needs approval' },
  changes_requested: { bg: '#eb68341f', fg: '#a8461f', label: 'Being fixed' },
  ready: { bg: '#0ca30c1a', fg: '#0a7a0a', label: 'Approved' },
  publishing: { bg: '#2a78d61a', fg: '#1f5ba3', label: 'Posting' },
  published: { bg: '#0ca30c1a', fg: '#0a7a0a', label: 'Posted' },
  partial: { bg: '#eb68341f', fg: '#a8461f', label: 'Partly posted' },
  failed: { bg: '#d03b3b1a', fg: '#a52c2c', label: 'Failed' },
  rejected: { bg: '#6f7a721a', fg: '#5c665f', label: 'Rejected' },

  new: { bg: '#fab2192e', fg: '#8a6100', label: 'Unread' },
  drafted: { bg: '#2a78d61a', fg: '#1f5ba3', label: 'Reply drafted' },
  replied: { bg: '#0ca30c1a', fg: '#0a7a0a', label: 'Replied' },
  ignored: { bg: '#6f7a721a', fg: '#5c665f', label: 'Closed' },
  escalated: { bg: '#d03b3b1a', fg: '#a52c2c', label: 'For a human' },
};

export function StatusPill({ status }: { status: string }) {
  const s = STATUS_STYLE[status] ?? { bg: '#6f7a721a', fg: '#5c665f', label: status };
  return (
    <span
      style={{
        background: s.bg,
        color: s.fg,
        borderRadius: 999,
        padding: '3px 10px',
        fontSize: 11,
        fontWeight: 800,
        textTransform: 'uppercase',
        letterSpacing: 0.3,
        whiteSpace: 'nowrap',
      }}
    >
      {s.label}
    </span>
  );
}

/**
 * What is wired up and what is not. Shown wherever somebody is about to rely on
 * the desk, because the failure everyone hits is switching automation on and
 * finding out at 10am that a key was never added — or that nobody was hired.
 *
 * Three states, not two. A row that is **off by choice** — the pictures, which
 * this backend deliberately does not render — is not a green tick, because a
 * tick reads as "this is working" and would be a lie; and it is not a warning
 * either, because nothing is wrong. It gets a dash and says what it means for
 * the work.
 */
export function Readiness({
  readiness,
  connectedCount,
  staffed,
  house,
}: {
  readiness: { writer: boolean; engine?: 'claude' | 'gemini' | 'free' | 'local'; tokenVault: boolean };
  connectedCount: number;
  staffed?: number;
  house: boolean;
}) {
  /** `ours`: about our own keys, so a customer never reads it. */
  type Row = { state: 'ok' | 'warn' | 'off'; label: string; note: string; ours?: true };

  const all: Row[] = [
    {
      state: (staffed ?? 0) > 0 ? 'ok' : 'warn',
      label: 'Somebody on the team',
      note:
        (staffed ?? 0) > 0
          ? `${staffed} employee${staffed === 1 ? '' : 's'} on the books.`
          : 'Nobody works here yet. Hire at least a content writer on the Employees page — an empty office makes nothing.',
    },
    {
      // Never a warning any more, because neither state is broken. With a key
      // the desk thinks; without one it still writes, from its own material,
      // scored by the same checks. The row's job is to say which, since the
      // two read differently and the difference is otherwise invisible.
      ours: true,
      state: readiness.engine === 'local' ? 'off' : 'ok',
      label:
        readiness.engine === 'local'
          ? 'The engine (local)'
          : readiness.engine === 'free'
            ? 'The engine (free model)'
            : readiness.engine === 'gemini'
              ? 'The engine (Gemini)'
              : 'The engine (Claude)',
      note:
        readiness.engine === 'local'
          ? 'No model key is set, so the desk is writing locally: it composes from the brand material, scores every candidate against the same hook, caption and timing checks, and keeps the best. No key, no cost, no failed runs — plainer writing, and no live market read. Any model key switches it back.'
          : readiness.engine === 'free'
            ? 'FREE_MODEL_KEY is set — everyone can write, plan and decide on a free model. It cannot search the web, so the market read still cannot run; everything else is a model again. ANTHROPIC_API_KEY and GEMINI_KEY_RESEARCH both take precedence over it.'
            : readiness.engine === 'gemini'
              ? 'GEMINI_KEY_RESEARCH is set — everyone can write, plan and decide, and this one can also search, so the morning market read is a real read again. What goes out is brand material and a competitor list, never rider or driver data. ANTHROPIC_API_KEY takes precedence whenever both exist.'
              : 'ANTHROPIC_API_KEY is set — everyone can research, write and decide.',
    },
    {
      ours: true,
      state: readiness.tokenVault ? 'ok' : 'warn',
      label: 'Token vault',
      note: readiness.tokenVault
        ? 'SOCIAL_TOKEN_KEY is set — access tokens can be stored encrypted.'
        : 'SOCIAL_TOKEN_KEY is missing. Generate one with `openssl rand -base64 32`, add it as a GitHub Actions secret and redeploy. Accounts cannot be connected until then.',
    },
    {
      state: 'ok',
      label: 'Pictures and video',
      note: 'Made here from the script — every picture and every reel. If one fails, the desk tries again within minutes. Upload your own in the queue whenever you prefer; it is never overwritten.',
    },
    {
      state: connectedCount > 0 ? 'ok' : 'warn',
      label: 'Connected accounts',
      note:
        connectedCount > 0
          ? `${connectedCount} account${connectedCount === 1 ? '' : 's'} connected.`
          : 'No accounts connected yet, so there is nowhere to publish.',
    },
  ];

  // The queue and the accounts pages show this without a headcount; there, the
  // staffing row is somebody else's question.
  const rows = all.filter((r) => (house || !r.ours) && (staffed !== undefined || r.label !== 'Somebody on the team'));

  const MARK: Record<Row['state'], { bg: string; glyph: string }> = {
    ok: { bg: '#0ca30c', glyph: '✓' },
    warn: { bg: '#fab219', glyph: '!' },
    off: { bg: '#9aa5a0', glyph: '–' },
  };

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {rows.map((r) => (
        <div key={r.label} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <span
            aria-hidden
            style={{
              width: 18,
              height: 18,
              borderRadius: 999,
              flex: 'none',
              marginTop: 1,
              display: 'grid',
              placeItems: 'center',
              fontSize: 11,
              fontWeight: 900,
              color: '#fff',
              background: MARK[r.state].bg,
            }}
          >
            {MARK[r.state].glyph}
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 700 }}>{r.label}</div>
            <div style={{ fontSize: 12.5, color: colors.muted }}>{r.note}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** `2026-08-24` → `Mon 24 Aug`. */
export function longDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function postSummary(post: SocialPostDoc): string {
  return post.script?.hook || post.plan?.concept || post.caption || '(nothing written yet)';
}

/**
 * The dots a connect card walks through while a sign-in is in flight. Lifted
 * out of the Instagram-only card when Threads needed the same strip; `reached`
 * is how many are behind you, so a caller with three steps just passes a label
 * more.
 */
export function ConnectSteps({ reached, labels }: { reached: number; labels: string[] }) {
  return (
    <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
      {labels.map((label, i) => {
        const done = i < reached;
        const live = i === reached;
        return (
          <span
            key={label}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              fontSize: 12.5,
              fontWeight: 700,
              color: done ? colors.success : live ? colors.text : colors.muted,
            }}
          >
            <span
              style={{
                width: 9,
                height: 9,
                borderRadius: '50%',
                background: done ? colors.success : live ? colors.primary : colors.border,
                animation: live ? 'velocity-pulse 1.1s ease-in-out infinite' : undefined,
              }}
            />
            {label}
          </span>
        );
      })}
      <style>{'@keyframes velocity-pulse { 0%,100% { opacity: 1 } 50% { opacity: .25 } }'}</style>
    </div>
  );
}
