'use client';

/**
 * The brain: one box you talk to, and it sends the work to whoever does it.
 *
 * Say what you want in your own words. The brain reads it (`readIntent`, plain
 * word rules, shown before anything runs) and lights the agent it will send it
 * to — the AI team for posts and reels, the Meta Ad Expert to plan a campaign
 * with you, a new campaign drawn in full for Meta, YouTube or TikTok and held
 * for your approval before any of them hears of it, or the email agent to write
 * to every customer. Tap another agent to overrule it.
 * Its wires run on into the Approval box, which decides how the work goes out.
 *
 * The drawing is inline SVG built once from fixed numbers (the same on the
 * server and in the browser), animated with CSS only; it stops under
 * `prefers-reduced-motion` with the rest of `.fx`.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ref, uploadBytes } from 'firebase/storage';

import { storage } from '@/lib/firebase';
import { useWorkspace } from '@/lib/workspace';
import {
  adsApi,
  mailApi,
  socialApi,
  type AdNetwork,
  type AdsConfigDoc,
  type SalesSettingsDoc,
  type SocialAccountDoc,
  type SocialFormat,
  type SocialSettings,
} from '@/lib/api';
import { FORMAT_META, PLATFORM_META } from './shared';
import { PageRows, pageHits } from './search';
import { adMoney } from './ads';
import { OWN_ACCEPT, TAKES_UNSCREENED, hasVideo, ownFilesProblem, uploadOwnFiles } from './ownMedia';
import { BRAIN_ART_CSS, BrainArt, r1, vars } from './brainArt';

export type Agent = 'team' | 'expert' | 'campaign' | 'email' | 'hunt';

const AGENTS: Record<Agent, { icon: string; name: string; does: string }> = {
  team: { icon: '🎬', name: 'Content team', does: 'Reels, posts, stories, carousels' },
  expert: { icon: '📣', name: 'Meta Ad Expert', does: 'Plans a campaign with you' },
  campaign: { icon: '🚀', name: 'New campaign', does: 'Drawn for your approval — Meta, YouTube or TikTok' },
  email: { icon: '✉️', name: 'Email agent', does: 'Gmail inbox + customers' },
  hunt: { icon: '🔍', name: 'Product Hunt', does: 'What to sell, and where to buy it' },
};
/** Where each of `n` agents sits on the 760×380 stage: one in the middle, more spread from 70 to 310. */
const agentYs = (n: number) => (n === 1 ? [190] : Array.from({ length: n }, (_, i) => 70 + (240 * i) / (n - 1)));

const FORMATS: SocialFormat[] = ['reel', 'post', 'story', 'carousel'];

/** Where the New campaign agent can run an ad. */
type CampaignNetwork = AdNetwork | 'x';
const NETWORKS: Record<CampaignNetwork, string> = { meta: 'Facebook & Instagram', youtube: 'YouTube', tiktok: 'TikTok', x: 'X' };

/**
 * Four answers that cover most businesses, so nobody has to invent the words —
 * typing your own into the box works too. The goal is not a setting among
 * settings: it goes into every employee's prompt on every job (`briefBlock`),
 * because a team told to sell writes a different post from a team told to be
 * liked.
 */
const GOALS: { icon: string; label: string; text: string }[] = [
  { icon: '💰', label: 'More sales', text: 'Sell more of what we already sell — turn the audience into paying customers.' },
  { icon: '📞', label: 'More enquiries', text: 'Bring in enquiries we can follow up and close.' },
  { icon: '📣', label: 'Be known', text: 'Get our name known where we sell. Reach and recognition first, sales after.' },
  { icon: '🚀', label: 'Launch something', text: 'Launch something new and get people trying it.' },
];

const EXAMPLES = [
  'a reel about our best seller: who it is for, and how fast it arrives',
  'email every customer: Eid sale, 20% off until Sunday',
  'run an ad for our new collection in Karachi, Rs 1,500 a day for a week',
  'ask the Meta Ad Expert to plan a campaign for students in Islamabad',
  'run a YouTube ad for our new collection, Rs 2,000 a day for 5 days',
  'five carousel slides on how to choose the right size',
  'a story telling everybody we are open late this weekend',
  'what should I sell — find me a winning product I can source locally',
];

// ── what the brain hears ────────────────────────────────────────────────────

const EMAIL = /\b(e-?mails?|gmail|inbox|newsletters?)\b/;
/** The email agent asked about the inbox rather than given something to tell customers. */
const INBOX_ASK = /\b(inbox|repl(y|ies)|answer\w*|unread)\b/i;
const AD = /\b(ads?|adverts?|advertis\w*|campaigns?|boost\w*|sponsor\w*|ishtihar)\b|\b(rs\.?|pkr|rupees?)\s*[\d,]+|[\d,]+\s*(rs|pkr|rupees?)\b|per day|a day for/;
const PLAN = /\b(plan\w*|strateg\w*|advi[cs]e|suggest\w*|expert|ideas?|review|analy[sz]\w*|discuss|mashwar\w*|how much)\b/;
/**
 * Looking for something to sell, rather than for something to say about what
 * they already sell. "product hunt" by name, or the question underneath it —
 * what should I sell, what is selling, where do I buy it, who supplies it.
 * Checked before the ad words, because "winning product to advertise" is a hunt.
 */
const HUNT =
  /\b(product\s*hunt|winning\s*products?|trending\s*products?|what\s*(should\s*i|to)\s*sell|kya\s*bech|product\s*research|source\s*(a\s*)?products?|suppliers?|wholesalers?|dropship\w*|niche\s*products?)\b/;
const FORMAT_WORDS: [SocialFormat, RegExp][] = [
  ['carousel', /\b(carousels?|slides?|swipe)\b/],
  ['story', /\bstor(y|ies)\b/],
  ['reel', /\b(reels?|videos?|shorts?|clips?)\b/],
  ['post', /\b(posts?|photos?|images?|pictures?|graphics?)\b/],
];

/**
 * Who a sentence is for. "What should I sell" goes to Product Hunt — it is asked
 * before the business has anything to advertise, so it is read first. Email
 * words go to the email agent. Ad words go to the
 * ads desk — to the expert when it also asks for a plan or advice, straight to
 * a new campaign otherwise; the rest is the AI team's, with the kind of piece
 * if the sentence names one.
 */
export function readIntent(text: string): { agent: Agent; format: SocialFormat | null; network: CampaignNetwork | null } {
  const t = text.toLowerCase();
  const format = FORMAT_WORDS.find(([, re]) => re.test(t))?.[0] ?? null;
  const network: CampaignNetwork | null = /\b(?:x|twitter)\b/.test(t) ? 'x' : /\byou\s?tube\b/.test(t) ? 'youtube' : /\btik\s?tok\b/.test(t) ? 'tiktok' : /\b(meta|facebook|instagram)\b/.test(t) ? 'meta' : null;
  if (HUNT.test(t)) return { agent: 'hunt', format: null, network: null };
  if (EMAIL.test(t)) return { agent: 'email', format, network };
  if (network === 'x' && (AD.test(t) || /\bpromot\w*/.test(t))) return { agent: 'campaign', format, network };
  if (/\bexpert\b/.test(t) || (AD.test(t) && PLAN.test(t))) return { agent: 'expert', format, network };
  if (AD.test(t)) return { agent: 'campaign', format, network };
  return { agent: 'team', format, network };
}


// ── the box ─────────────────────────────────────────────────────────────────

/**
 * Where each network sits round the brain, in % of its box, from one angle to
 * another (degrees, 0 = right, clockwise). Wide: an arc round the left, leaving
 * the right side to the agents' wires. On a phone those wires are hidden, so the
 * whole circle. Pure.
 */
export function ringSpots(n: number, from = 60, to = 300): { x: number; y: number }[] {
  const step = (to - from) / Math.max(1, n - 1);
  return Array.from({ length: n }, (_, i) => {
    const a = ((from + i * step) * Math.PI) / 180;
    return { x: r1(50 + 42 * Math.cos(a)), y: r1(50 + 43 * Math.sin(a)) };
  });
}

type Link4 = 'live' | 'fix' | 'off';
const RING_WORD: Record<Link4, string> = { live: 'Live', fix: 'Fix', off: 'Connect' };

interface RingNode {
  key: string;
  name: string;
  glyph: string;
  brand: string;
  state: Link4;
  /** Said to a screen reader and on hover: what exactly is connected, or what is wrong. */
  title: string;
  href: string;
}

/**
 * The connections the work runs through — Instagram, Facebook, YouTube, TikTok,
 * the sales mailbox, Meta Ads, Google Ads — each from its own real state, each linking to
 * where it is connected. A plan without ads or sales does not show those. Pure.
 */
export function ringNodes(p: {
  accounts: SocialAccountDoc[];
  ads: AdsConfigDoc | null;
  sales: SalesSettingsDoc | null;
  adsPaid: boolean;
  salesPaid: boolean;
  contentPaid: boolean;
  /** The website the SEO agent reads, when one has been added. */
  seoUrl?: string | null;
  nowMs: number;
}): RingNode[] {
  const social = (platform: 'instagram' | 'facebook' | 'youtube' | 'tiktok'): RingNode => {
    const a = p.accounts.find((x) => x.platform === platform);
    const who = a?.handle ? `@${a.handle.replace(/^@/, '')}` : a?.displayName;
    const name = platform === 'facebook' ? 'Facebook' : PLATFORM_META[platform].label;
    return {
      key: platform,
      name,
      glyph: PLATFORM_META[platform].glyph,
      brand: PLATFORM_META[platform].brand,
      state: a?.status === 'connected' ? 'live' : a?.status === 'error' ? 'fix' : 'off',
      title:
        a?.status === 'connected'
          ? `${name}: connected${who ? ` as ${who}` : ''}`
          : a?.status === 'error'
            ? `${name}: needs reconnecting${a.lastError ? ` — ${a.lastError}` : ''}`
            : `${name}: not connected`,
      href: `/dashboard/social/accounts${platform === 'youtube' || platform === 'tiktok' ? `#${platform}` : ''}`,
    };
  };
  const smtp = p.sales?.mode === 'mailbox' ? p.sales.smtp : null;
  const gmail = !smtp || /gmail|googlemail/i.test(smtp.host);
  const adAccount = p.ads?.adAccountId;
  const google = p.ads?.google?.customerId ? p.ads.google : null;
  const expired = Boolean(adAccount && p.ads?.tokenExpiresAtMs && p.ads.tokenExpiresAtMs < p.nowMs);
  return [
    social('instagram'),
    social('facebook'),
    ...(p.contentPaid ? [social('youtube'), social('tiktok')] : []),
    ...(p.salesPaid
      ? [
          {
            key: 'mail',
            name: gmail ? 'Gmail' : 'Email',
            glyph: '✉',
            brand: '#ea4335',
            state: (smtp ? 'live' : 'off') as Link4,
            title: smtp
              ? `Mailbox: sending as ${smtp.from || smtp.user}${p.sales?.inboxAgent ? ' — the email agent answers the inbox' : ''}`
              : 'Mailbox: not connected — the sales and email agents only write',
            href: '/dashboard/social/email',
          },
        ]
      : []),
    ...(p.adsPaid
      ? [
          {
            key: 'meta-ads',
            name: 'Meta Ads',
            glyph: '∞',
            brand: '#0866ff',
            state: (adAccount ? (expired ? 'fix' : 'live') : 'off') as Link4,
            title: adAccount
              ? expired
                ? 'Meta Ads: the token has expired — reconnect the ad account'
                : `Meta Ads: ad account ${adAccount}`
              : 'Meta Ads: no ad account connected',
            href: '/dashboard/social/ads',
          },
          {
            key: 'google-ads',
            name: 'Google Ads',
            glyph: 'G',
            brand: '#4285f4',
            state: (google ? (google.lastError ? 'fix' : 'live') : 'off') as Link4,
            title: google
              ? google.lastError
                ? `Google Ads: ${google.lastError}`
                : `Google Ads: ${google.name} — reads your ads and runs your YouTube ads`
              : 'Google Ads: not connected',
            href: '/dashboard/social/accounts#google-ads',
          },
        ]
      : []),
    /**
     * The customer's own website (owner, 2026-11-17: "brain mai connected seo
     * link"). It sits on the ring with the networks because it is the same kind
     * of fact — something Vexa is plugged into — even though it is an address
     * rather than an account. It is the only node whose work lands on the
     * customer's own property instead of somebody else's platform.
     */
    {
      key: 'seo',
      name: 'SEO',
      glyph: '🔍',
      brand: '#ccff00',
      state: (p.seoUrl ? 'live' : 'off') as Link4,
      title: p.seoUrl
        ? `Website: ${p.seoUrl} — Vexa reads it and says what to add`
        : 'Website: not added — add it and Vexa will do your SEO',
      href: '/dashboard/social/seo',
    },
  ];
}

/** The connections round the brain, lit when connected — so the home page says where the work goes out. */
function ConnectionRing({ nodes }: { nodes: RingNode[] }) {
  const n = nodes.length;
  const spots = ringSpots(n);
  const round = ringSpots(n, -90, 270 - 360 / n);
  return (
    <>
      <svg className="bn-ring" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        {nodes.map((node, i) => {
          const d = `M50 50 L${spots[i].x} ${spots[i].y}`;
          const live = node.state === 'live';
          return (
            <g key={node.key} className={live ? 'on' : undefined}>
              <path d={d} className="bn-spoke" vectorEffect="non-scaling-stroke" />
              {live ? <path d={d} pathLength={100} className="bn-comet" vectorEffect="non-scaling-stroke" /> : null}
            </g>
          );
        })}
      </svg>
      <ul className="bn-nets" aria-label="Connections">
        {nodes.map((node, i) => (
          <li
            key={node.key}
            className={`bn-net ${node.state}`}
            style={vars({
              '--x': `${spots[i].x}%`,
              '--y': `${spots[i].y}%`,
              '--mx': `${round[i].x}%`,
              '--my': `${round[i].y}%`,
              '--d': `${i * 0.08}s`,
            })}
          >
            <Link href={node.href} title={node.title} aria-label={node.title}>
              <span className="bdg" style={{ background: node.brand }} aria-hidden>
                {node.glyph}
              </span>
              <span className="nm">{node.name}</span>
              <span className="st">{RING_WORD[node.state]}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * The brain, with the Approval box (`children`) wired in beside it.
 *
 * A post, reel, story or carousel goes to the team with your words as the
 * brief, posted or queued by the "this one" switch (which starts on whatever
 * the Approval box says). A new campaign goes to the ads desk with the same
 * words, held to the daily limit set on the Ads page. The expert opens the Ads
 * page's designer with your words as its first message. Round it, every
 * network it posts to, lit when connected.
 */
export function Brain({
  settings,
  accounts,
  sales,
  nowMs,
  ads,
  want,
  onWant,
  brief,
  onBrief,
  refLink,
  onRefLink,
  disabled,
  onDone,
  onError,
  onGoal,
  goalBusy,
  children,
}: {
  settings: SocialSettings;
  accounts: SocialAccountDoc[];
  sales: SalesSettingsDoc | null;
  /** 0 until the page has read the clock: an ad token is never called expired on the first paint. */
  nowMs: number;
  ads: AdsConfigDoc | null;
  want: SocialFormat;
  onWant: (w: SocialFormat) => void;
  brief: string;
  onBrief: (b: string) => void;
  refLink: string;
  onRefLink: (l: string) => void;
  disabled: boolean;
  onDone: (message: string) => void;
  onError: (message: string) => void;
  /**
   * Save what the business is for. Asked here rather than in a box of its own
   * (owner, 2026-11-16: one box that does everything), and only while it is
   * unanswered — after that it lives in Settings.
   */
  onGoal: (goal: string) => void;
  goalBusy: boolean;
  /** The approval choice, wired into the brain's own diagram. */
  children: React.ReactNode;
}) {
  const { path, includes } = useWorkspace();
  // Each plan sees only its own agents: no ad agents without the Ad Expert, no email agent without sales.
  const adsPaid = includes('ads');
  const salesPaid = includes('sales');
  // Product Hunt is research, and it is the one agent somebody with nothing to
  // sell yet needs, so it sits on the end rather than behind the ads plan.
  const order: Agent[] = [
    'team',
    ...(adsPaid ? (['expert', 'campaign'] as const) : []),
    ...(salesPaid ? (['email'] as const) : []),
    ...(includes('research') ? (['hunt'] as const) : []),
  ];
  const ys = agentYs(order.length);
  const examples = EXAMPLES.filter((e) => order.includes(readIntent(e).agent));
  const router = useRouter();
  // The website the SEO agent reads, for the ring. A failure just leaves the
  // node unlit, which is also what "not added yet" looks like.
  const [seoUrl, setSeoUrl] = useState<string | null>(null);
  useEffect(() => {
    socialApi.getSeoReport({}).then((r) => setSeoUrl(r.url ?? null)).catch(() => setSeoUrl(null));
  }, []);
  const [agent, setAgent] = useState<Agent>('team');
  const [refFile, setRefFile] = useState<File | null>(null);
  const [refAsked, setRefAsked] = useState(false);
  const [ownFiles, setOwnFiles] = useState<File[]>([]);
  const [ownAsked, setOwnAsked] = useState(false);
  const [direct, setDirect] = useState<boolean | null>(null);
  const [budget, setBudget] = useState('');
  const [days, setDays] = useState('');
  const [pickedNetwork, setNetwork] = useState<CampaignNetwork | null>(null);
  const network = pickedNetwork ?? (ads?.x && !ads.adAccountId && !ads.google && !ads.tiktok ? 'x' : 'meta');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [example, setExample] = useState(0);
  /** Which of the "open this page" rows the arrow keys have landed on. */
  const [at, setAt] = useState(0);
  /** With nothing typed the rows are offered, not parked: they appear on focus. */
  const [focused, setFocused] = useState(false);

  // The empty box keeps suggesting what it can do.
  useEffect(() => {
    if (brief) return;
    const t = setInterval(() => setExample((i) => (i + 1) % examples.length), 3800);
    return () => clearInterval(t);
  }, [brief, examples.length]);

  const postDirect = direct ?? settings.autoPublish;
  const channelLive = accounts.some((a) => a.platform === 'youtube' && a.status === 'connected');
  const networkReady =
    network === 'x' ? Boolean(ads?.x?.accountId) : network === 'meta' ? Boolean(ads?.adAccountId) : network === 'youtube' ? Boolean(ads?.google?.customerId) && channelLive : Boolean(ads?.tiktok?.advertiserId);
  const adsReady = networkReady && (ads?.dailyCap ?? 0) > 0 && ads?.mode != null;
  // Folded away until wanted: most pieces need only the kind and a sentence.
  const showRef = refAsked || Boolean(refLink.trim()) || Boolean(refFile);
  const showOwn = ownAsked || ownFiles.length > 0;
  const said = brief.trim();

  function pickOwn(files: File[]) {
    if (!files.length) return;
    const problem = ownFilesProblem(files);
    if (problem) {
      onError(problem);
      return;
    }
    setOwnFiles(files);
    // A video cannot be a picture post: the chips must say what it will really be.
    if (hasVideo(files) && want !== 'reel') onWant('reel');
  }

  const toInbox = said.length < 5 || INBOX_ASK.test(said);

  /** Typing re-reads the sentence; a pick of yours holds until the words point somewhere else. */
  function hear(text: string) {
    const was = readIntent(brief);
    const now = readIntent(text);
    onBrief(text);
    setAt(0);
    if (now.agent !== was.agent && order.includes(now.agent)) setAgent(now.agent);
    if (now.format && now.format !== was.format) onWant(now.format);
    if (now.network && now.network !== was.network) setNetwork(now.network);
  }

  async function go() {
    if (agent === 'hunt') {
      // The hunt itself is one grounded search on its own page, where its
      // categories, its evidence and its vendor links live.
      router.push(`/dashboard/social/product-hunt?ask=${encodeURIComponent(said.slice(0, 400))}`);
      return;
    }
    if (agent === 'expert') {
      router.push(`/dashboard/social/ads?brief=${encodeURIComponent(said)}#design`);
      return;
    }
    if (agent === 'email' && toInbox) {
      router.push('/dashboard/social/email');
      return;
    }
    setBusy(true);
    try {
      if (agent === 'email') {
        const res = await mailApi.writeCustomers({ brief: said });
        onDone(
          `The email agent wrote ${res.written} personal email${res.written === 1 ? '' : 's'}${res.more ? ' and writes the rest every 15 minutes' : ''}. ` +
            (res.direct ? 'They go out within your daily limit.' : 'Approve them on the Email agent page.'),
        );
      } else if (agent === 'campaign') {
        if (network === 'x') {
          const query = new URLSearchParams({ xBrief: said });
          if (budget) query.set('daily', budget);
          if (days) query.set('days', days);
          router.push(`/dashboard/social/ads?${query}#x-campaign`);
          return;
        }
        // Drawn, tested and shown to the owner first: nothing is created on any
        // network until they have seen the ad and approved it (`adDrafts`).
        const res = await adsApi.draft({
          brief: said,
          dailyBudget: Number(budget) > 0 ? Number(budget) : undefined,
          days: Number(days) > 0 ? Math.round(Number(days)) : undefined,
          network,
        });
        const t = res.pretest;
        onDone(
          `"${res.plan.name}" is drawn and waiting for you on the Ads page — ` +
            `${adMoney(res.budget, ads?.currency ?? 'PKR')} a day for ${res.plan.days} days on ${NETWORKS[network]}. ` +
            `Nothing has been created on ${NETWORKS[network]} yet: look at the ad and approve it there.${res.note ? ` ${res.note}` : ''}` +
            (t ? ` Test audience first: ${Math.round(t.score * 100)}% would act${t.rewritten ? ', after one rewrite' : ''}.` : ''),
        );
        router.push('/dashboard/social/ads#ad-drafts');
      } else {
        // "Make it like this": the file goes to Storage first and the backend reads it from there.
        let reference: { youtube: string } | { storagePath: string } | undefined;
        if (refFile) {
          // storage.rules refuses anything bigger, with an error nobody could read.
          if (refFile.size > 200 * 1024 * 1024) throw new Error('That video is over 200 MB. Trim it to the part that matters.');
          const upload = path(`socialUploads/ref-${Date.now()}-${refFile.name.replace(/[^\w.-]/g, '')}`);
          await uploadBytes(ref(storage, upload), refFile, { contentType: refFile.type || 'video/mp4' });
          reference = { storagePath: upload };
        } else if (refLink.trim()) {
          reference = { youtube: refLink.trim() };
        }
        const own = ownFiles.length ? await uploadOwnFiles(ownFiles, path) : undefined;
        const res = await socialApi.generate({
          replace: true,
          format: want,
          ...(said.length >= 3 ? { brief: said } : {}),
          publishWhenDone: postDirect,
          ...(reference ? { reference } : {}),
          ...(own ? { own } : {}),
        });
        setRefFile(null);
        onRefLink('');
        setRefAsked(false);
        setOwnFiles([]);
        setOwnAsked(false);
        onDone(
          postDirect
            ? `The team made the ${FORMAT_META[res.format].label.toLowerCase()} and is posting it — see it on Content & calendar.`
            : `The team made the ${FORMAT_META[res.format].label.toLowerCase()}. Approve it on Content & calendar.`,
        );
      }
      onBrief('');
      setSent(true);
      setTimeout(() => setSent(false), 2600);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  }

  const blocked =
    agent === 'expert'
      ? said.length < 3
      : agent === 'campaign'
        ? disabled || !adsReady || said.length < 5
        : agent === 'email'
          ? false
          : disabled || (ownFiles.length > 0 && said.length < 3);
  const status = busy ? 'Thinking…' : sent ? 'Sent ✓' : said ? `Listening · ${AGENTS[agent].name}` : 'Ready';
  // The same words that brief an agent also open a page — this is the console's
  // only search. A brief is longer than four words, so the rows go quiet on one.
  const hits = pageHits(brief, includes);
  const goalAsked = !settings.goal?.trim();
  // The team's pieces show their own approve switch below; the ads desk keeps its own.
  const gate =
    agent === 'campaign'
      ? ads?.mode === 'direct'
        ? '⚡ Launches straight away'
        : '🛡️ Waits for your Approve on the Ads page'
      : agent === 'email'
        ? sales?.sendMode === 'direct' && sales.smtp
          ? '⚡ One email per customer, sent within your daily limit'
          : '🛡️ One email per customer, each waits for your Approve'
        : '💬 Nothing is spent until you press Create';

  return (
    <section
      className={`bn fx-rise${busy ? ' thinking' : said ? ' listening' : ''}${sent ? ' sent' : ''}`}
      style={vars({ '--i': 1 })}
      aria-labelledby="brain-h"
    >
      <div className="bn-box bn-ask" data-tour="brain">
        <div className="bn-head">
          <div style={{ minWidth: 0 }}>
            <div className="fx-eyebrow">Ask Vexa</div>
            <h2 id="brain-h">Tell it what you want, or type where you want to go.</h2>
          </div>
          <span className="bn-status" aria-live="polite">
            <span className={busy || said ? 'fx-live lime' : 'fx-live'} /> {status}
          </span>
        </div>
        {/* Asked once, in the same box, because a second box asking for words
            was the thing the owner was counting (2026-11-16). One tap answers
            it; anything typed above can be the answer instead. */}
        {goalAsked ? (
          <div className="bn-goal">
            <strong>First — what do you want out of all this?</strong>
            <div className="bn-goalrow">
              {GOALS.map((g) => (
                <button key={g.label} type="button" disabled={goalBusy} onClick={() => onGoal(g.text)}>
                  <span aria-hidden>{g.icon}</span>
                  {g.label}
                </button>
              ))}
              <button
                type="button"
                className="own"
                disabled={goalBusy || said.length < 4}
                onClick={() => onGoal(said)}
                title="Use the words in the box below as your goal"
              >
                Use what I typed
              </button>
            </div>
          </div>
        ) : null}

        <div className="bn-prompt">
          <span className="bn-spark-ico" aria-hidden>
            ✦
          </span>
          <textarea
            value={brief}
            onChange={(e) => hear(e.target.value)}
            onFocus={() => setFocused(true)}
            // Late enough for a click on a row to land before it is unmounted.
            onBlur={() => setTimeout(() => setFocused(false), 180)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !blocked && !busy) {
                void go();
                return;
              }
              // While the rows are showing, the box behaves like a search box:
              // arrows walk them and Enter opens one. With nothing typed there
              // is nothing to open, so Enter is an ordinary newline.
              if (!hits.length || !said) return;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setAt((n) => Math.min(n + 1, hits.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setAt((n) => Math.max(n - 1, 0));
              } else if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                router.push(hits[at].href);
              }
            }}
            id="make-brief"
            rows={2}
            aria-label="Tell the brain what you want"
            placeholder={agent === 'team' && ownFiles.length ? 'Say what they show, and who they are for' : `e.g. ${examples[example % examples.length]}`}
          />
          <button type="button" className="bn-go" onClick={go} disabled={busy || blocked}>
            {busy ? (
              <span className="fx-typing" aria-hidden>
                <span />
                <span />
                <span />
              </span>
            ) : (
              <span aria-hidden>⚡</span>
            )}
            {busy
              ? agent === 'email'
                ? 'Writing to each customer…'
                : agent === 'campaign'
                ? 'The expert is building it…'
                : refFile || refLink.trim()
                  ? 'The team is watching the video…'
                  : ownFiles.length
                    ? 'The team is working with your files…'
                    : 'The team is working…'
              : agent === 'expert'
                ? 'Plan it with the expert'
                : agent === 'campaign'
                  ? network === 'x' ? 'Review X ad' : 'Make the campaign'
                  : agent === 'email'
                    ? toInbox
                      ? 'Open the inbox'
                      : 'Write to every customer'
                    : 'Make it'}
          </button>
        </div>

        {/* Where those words could take you instead. Five departments before
            anything is typed, the matches after — and nothing at all once the
            box holds a brief. */}
        {hits.length && (said || focused) ? (
          <div className="bn-open">
            <span className="bn-openlab">{said ? 'Open' : 'Or go straight to'}</span>
            <PageRows hits={hits} at={said ? at : -1} onAt={setAt} />
          </div>
        ) : null}

        <div className="bn-route">
          <span className="bn-to">
            → <strong>{AGENTS[agent].name}</strong>
            {agent === 'team' ? ` · ${FORMAT_META[want].label}` : <span className="bn-gate">{gate}</span>}
          </span>

          {agent === 'team' ? (
            <>
              <div className="bn-chips" role="radiogroup" aria-label="What to make">
                {FORMATS.map((f) => (
                  <button key={f} type="button" role="radio" aria-checked={f === want} onClick={() => onWant(f)}>
                    <span aria-hidden>{FORMAT_META[f].glyph}</span>
                    {FORMAT_META[f].label}
                  </button>
                ))}
              </div>
              <div className="bn-chips" role="radiogroup" aria-label="This one">
                <button type="button" role="radio" aria-checked={!postDirect} onClick={() => setDirect(false)}>
                  🛡️ Wait for my Approve
                </button>
                <button type="button" role="radio" aria-checked={postDirect} onClick={() => setDirect(true)}>
                  ⚡ Post at once
                </button>
              </div>
              {TAKES_UNSCREENED && !showRef ? (
                <button type="button" className="bn-textbtn" onClick={() => setRefAsked(true)}>
                  🎞️ + Make it like a video I like
                </button>
              ) : null}
              {!showOwn ? (
                <button type="button" className="bn-textbtn" onClick={() => setOwnAsked(true)}>
                  📎 + Use my own {TAKES_UNSCREENED ? 'video or pictures' : 'pictures'}
                </button>
              ) : null}
            </>
          ) : null}
          {busy ? <span className="bn-hint">Takes a few minutes. You can leave this page — it carries on.</span> : null}
        </div>

        {agent === 'team' && showOwn ? (
          <div className="bn-panel">
            <p className="bn-hint" style={{ margin: '0 0 8px' }}>
              {!ownFiles.length
                ? `${TAKES_UNSCREENED ? 'One video (MP4 or MOV), or up to 10 pictures' : 'Up to 10 pictures, without a recognisable face'}. Then say in the box what they show.`
                : hasVideo(ownFiles)
                  ? 'Your video goes out as it is. The team writes the caption and hashtags for it.'
                  : want === 'reel'
                    ? 'The team turns your pictures into a reel, with words, a voice and music.'
                    : 'Your pictures go out as they are. The team writes the words.'}
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <label className="bn-pick">
                {ownFiles.length ? `📎 ${ownFiles.length === 1 ? ownFiles[0].name : `${ownFiles.length} pictures`}` : 'Choose files'}
                <input
                  type="file"
                  accept={OWN_ACCEPT}
                  multiple
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    pickOwn(Array.from(e.target.files ?? []));
                    e.target.value = '';
                  }}
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setOwnFiles([]);
                  setOwnAsked(false);
                }}
                className="bn-pick"
                aria-label="Remove your files"
              >
                ✕
              </button>
            </div>
          </div>
        ) : null}

        {agent === 'team' && showRef ? (
          <div className="bn-panel">
            <p className="bn-hint" style={{ margin: '0 0 8px' }}>
              The team watches it and copies the hook, pacing and structure — never the footage, faces or words. From
              Instagram or TikTok? Download it and upload the file.
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <label className="bn-pick" style={{ opacity: refLink.trim() ? 0.5 : 1 }}>
                {refFile ? `📎 ${refFile.name}` : 'Upload a video'}
                <input
                  type="file"
                  accept="video/*"
                  disabled={Boolean(refLink.trim())}
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    setRefFile(e.target.files?.[0] ?? null);
                    e.target.value = '';
                  }}
                />
              </label>
              {refFile ? (
                <button type="button" onClick={() => setRefFile(null)} className="bn-pick" aria-label="Remove the video">
                  ✕
                </button>
              ) : (
                <>
                  <span className="bn-hint">or</span>
                  <input
                    value={refLink}
                    onChange={(e) => onRefLink(e.target.value)}
                    placeholder="paste a YouTube or Shorts link"
                    aria-label="YouTube link"
                    className="bn-small"
                    style={{ flex: 1, minWidth: 'min(100%, 200px)' }}
                  />
                </>
              )}
            </div>
          </div>
        ) : null}

        {agent === 'campaign' ? (
          <div className="bn-chips" role="radiogroup" aria-label="Where it runs" style={{ marginTop: 12 }}>
            {(Object.keys(NETWORKS) as CampaignNetwork[]).map((n) => (
              <button key={n} type="button" role="radio" aria-checked={n === network} onClick={() => setNetwork(n)}>
                {NETWORKS[n]}
              </button>
            ))}
          </div>
        ) : null}

        {agent === 'campaign' ? (
          adsReady ? (
            <div className="bn-panel" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}>
              <label className="bn-label">
                Per day ({ads!.currency})
                <input
                  inputMode="numeric"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value.replace(/[^\d.]/g, ''))}
                  placeholder="the expert decides"
                  className="bn-small"
                />
              </label>
              <label className="bn-label">
                Days
                <input
                  inputMode="numeric"
                  value={days}
                  onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))}
                  placeholder={`up to ${ads!.maxDays}`}
                  className="bn-small"
                />
              </label>
              <span className="bn-hint">Limit {adMoney(ads!.dailyCap, ads!.currency)} a day</span>
            </div>
          ) : (
            <p className="bn-panel bn-warn">
              {network === 'youtube'
                ? 'YouTube ads need your YouTube channel and your Google Ads account connected, and a daily limit.'
                : network === 'tiktok'
                  ? 'TikTok ads need your TikTok ad account connected, and a daily limit.'
                  : 'The ads desk needs the ad account connected and a daily limit first.'}{' '}
              <Link href={networkReady ? '/dashboard/social/ads' : network === 'x' ? '/dashboard/social/accounts#x-ads' : '/dashboard/social/accounts'}>Set it up</Link>
              {network === 'meta' ? (
                <>
                  {' '}
                  — or tap <strong>Meta Ad Expert</strong> and plan the campaign first.
                </>
              ) : (
                '.'
              )}
            </p>
          )
        ) : null}
      </div>

      <div className="bn-box bn-think">
        <div className="bn-head">
          <div style={{ minWidth: 0 }}>
            <div className="fx-eyebrow">Vexa Brain</div>
            <h2>Where your content goes</h2>
          </div>
          <span className="bn-status">
            <span className={busy ? 'fx-live lime' : 'fx-live'} /> {AGENTS[agent].name}
          </span>
        </div>

        <div className="bn-grid">
          <div className="bn-stage">
            <svg className="bn-wires" viewBox="0 0 760 380" aria-hidden>
              {order.map((a, i) => {
                const y = ys[i];
                const from = 190 + (y - 190) * 0.3;
                const into = `M330 ${from} C400 ${from}, 400 ${y}, 466 ${y}`;
                const out = `M698 ${y} C732 ${y}, 728 190, 760 190`;
                const on = a === agent;
                return (
                  <g key={a} className={on ? 'on' : undefined}>
                    <path d={into} className="bn-wire" />
                    <path d={out} className="bn-wire bn-out" />
                    {on ? (
                      <>
                        <path d={into} pathLength={100} className="bn-comet" />
                        <path d={out} pathLength={100} className="bn-comet late bn-out" />
                      </>
                    ) : null}
                  </g>
                );
              })}
            </svg>
            <div className="bn-brainbox ringed">
              <ConnectionRing
                nodes={ringNodes({ accounts, ads, sales, adsPaid, salesPaid, contentPaid: includes('content'), seoUrl, nowMs })}
              />
              <BrainArt />
          </div>
          <div className="bn-agents" role="radiogroup" aria-label="Who does it">
            {order.map((a, i) => (
              <button
                key={a}
                type="button"
                role="radio"
                aria-checked={a === agent}
                className="bn-agent"
                style={vars({ '--y': `${(ys[i] / 380) * 100}%` })}
                onClick={() => setAgent(a)}
              >
                <span className="ico" aria-hidden>
                  {AGENTS[a].icon}
                </span>
                <span style={{ minWidth: 0 }}>
                  <strong>{AGENTS[a].name}</strong>
                  <span className="does">{AGENTS[a].does}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
          <div className="bn-approval">{children}</div>
        </div>
      </div>
    </section>
  );
}

export const BRAIN_CSS = `${BRAIN_ART_CSS}
/* Two boxes, not one (owner, 2026-11-15): the thing you type into comes first
   and on its own, then the brain showing where the work went. They keep one
   .bn wrapper because every state class — thinking, listening, sent — is read
   by both of them. */
.bn { --speed: 1; display: grid; gap: 16px; margin-bottom: 18px; }
.bn-box { position: relative; overflow: hidden; isolation: isolate; border-radius: 28px; padding: 22px 22px 18px;
  color: #eaf5ee; border: 1px solid #16301f;
  background: radial-gradient(70% 90% at 24% 36%, #0f3322 0%, #06120c 55%, #020504 100%); }
.bn-box::before { content: ''; position: absolute; inset: 0; z-index: -1; pointer-events: none;
  background-image: linear-gradient(rgba(204,255,0,.045) 1px, transparent 1px), linear-gradient(90deg, rgba(204,255,0,.045) 1px, transparent 1px);
  background-size: 32px 32px; -webkit-mask-image: radial-gradient(70% 80% at 30% 40%, #000 20%, transparent 75%);
  mask-image: radial-gradient(70% 80% at 30% 40%, #000 20%, transparent 75%); }
/* the box you are typing into leans forward while it is being used */
.bn-ask { transition: border-color .3s ease, box-shadow .3s ease; }
.bn.listening .bn-ask { border-color: #2c5d3f; box-shadow: 0 0 0 1px rgba(204,255,0,.14), 0 18px 44px -24px rgba(204,255,0,.4); }
.bn.thinking .bn-think { border-color: #2c5d3f; }
.bn.sent .bn-think { border-color: rgba(204,255,0,.45); }
.bn.listening { --speed: .6; }
.bn.thinking { --speed: .3; }

.bn-head { display: flex; gap: 14px; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; }
.bn-head h2 { font-size: 22px; font-weight: 900; letter-spacing: -.02em; line-height: 1.2; margin: 6px 0 0; color: #fff; }
.bn-status { display: inline-flex; align-items: center; gap: 8px; border-radius: 999px; padding: 7px 13px; font-size: 12.5px; font-weight: 800;
  background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12); white-space: nowrap; }
.bn.sent .bn-status { background: var(--lime); color: var(--ink); border-color: var(--lime); }

.bn-think .bn-grid { margin-bottom: 0; }
.bn-grid { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(290px, 1fr); gap: 22px; align-items: center; margin: 4px 0 14px; }
.bn-stage { position: relative; aspect-ratio: 760 / 380; min-width: 0; }
.bn-wires { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.bn-wire { fill: none; stroke: rgba(255,255,255,.1); stroke-width: 1.5; transition: stroke .3s ease; }
.on > .bn-wire { stroke: rgba(204,255,0,.32); }
.bn-comet { fill: none; stroke: var(--lime); stroke-width: 3; stroke-linecap: round; stroke-dasharray: 12 88;
  filter: drop-shadow(0 0 4px rgba(204,255,0,.9)); animation: bn-dash calc(1.8s * var(--speed)) linear infinite; }
.bn-comet.late { animation-delay: calc(-.9s * var(--speed)); }

.bn-brainbox { position: absolute; left: 0; top: 0; width: 47%; height: 100%; display: grid; place-items: center; }

.bn-agents { position: absolute; inset: 0; pointer-events: none; }
.bn-agent { pointer-events: auto; position: absolute; left: 61.3%; width: 30.6%; top: var(--y); transform: translateY(-50%);
  display: grid; grid-template-columns: 38px minmax(0, 1fr); gap: 10px; align-items: center; text-align: left; padding: 9px 11px;
  border-radius: 16px; background: rgba(10,22,16,.86); border: 1px solid rgba(255,255,255,.12); color: #eaf5ee; font: inherit; cursor: pointer;
  backdrop-filter: blur(8px); transition: border-color .25s ease, box-shadow .25s ease, transform .25s ease, background .25s ease; }
.bn-agent:hover { border-color: rgba(204,255,0,.45); transform: translateY(-50%) translateX(2px); }
.bn-agent strong { display: block; font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bn-agent .does { display: block; font-size: 11.5px; color: #8fb3a0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bn-agent .ico { width: 38px; height: 38px; border-radius: 12px; display: grid; place-items: center; font-size: 18px; background: rgba(255,255,255,.07);
  transition: background .25s ease, transform .3s ease; }
.bn-agent[aria-checked='true'] { border-color: var(--lime); background: rgba(24,42,10,.92);
  box-shadow: 0 0 0 1px rgba(204,255,0,.35), 0 0 34px -6px rgba(204,255,0,.55); }
.bn-agent[aria-checked='true'] .ico { background: var(--lime); transform: rotate(-6deg) scale(1.05); }

.bn-approval { position: relative; min-width: 0; }
.bn-approval::before { content: ''; position: absolute; right: 100%; top: 50%; width: 22px; height: 2px; margin-top: -1px;
  background: linear-gradient(90deg, rgba(204,255,0,.35), var(--lime)); box-shadow: 0 0 10px rgba(204,255,0,.7); }
.bn-approval::after { content: ''; position: absolute; left: -6px; top: 50%; width: 10px; height: 10px; margin-top: -5px; border-radius: 50%;
  background: var(--lime); box-shadow: 0 0 0 4px rgba(204,255,0,.18); animation: fx-ping 1.8s ease-out infinite; }
.bn.sent .bn-approval .fx-card { border-color: var(--lime); box-shadow: 0 0 40px -6px rgba(204,255,0,.6); }
.bn .fx-card { background: rgba(255,255,255,.04); border-color: rgba(255,255,255,.1); color: #eaf5ee; box-shadow: none; backdrop-filter: blur(10px); }
.bn .fx-h2 { color: #fff; }
.bn .fx-sub, .bn .fx-muted { color: #8fb3a0; }
.bn .fx-ico { background: rgba(204,255,0,.12) !important; }
.bn .fx-opt { background: rgba(255,255,255,.03); border-color: rgba(255,255,255,.12); }
.bn .fx-opt:hover { border-color: rgba(204,255,0,.4); }
.bn .fx-opt[aria-checked='true'] { border-color: var(--lime); background: linear-gradient(135deg, rgba(204,255,0,.13), rgba(25,195,125,.07));
  box-shadow: 0 0 34px -10px rgba(204,255,0,.5); }
.bn .fx-opt .ico { background: rgba(255,255,255,.07); }
.bn .fx-opt[aria-checked='true'] .ico { background: var(--lime); }
.bn .fx-opt .tick { border-color: rgba(255,255,255,.25); }
.bn .fx-waiting { background: rgba(252,211,77,.1); border-color: rgba(252,211,77,.3); color: #fcd34d; }
.bn .fx-runrow { background: rgba(255,255,255,.05); }
.bn .fx-switch:not([aria-checked='true']) { background: rgba(255,255,255,.2); }
.bn .fx-link { color: var(--lime); }
.bn .fx-card p[style] { color: #fcd34d !important; }

/* The goal question, inside the one box rather than in a box of its own. */
.bn-goal { margin: 14px 0 10px; }
.bn-goal strong { display: block; font-size: 13.5px; font-weight: 800; color: #fff; margin-bottom: 8px; }
.bn-goalrow { display: flex; flex-wrap: wrap; gap: 7px; }
.bn-goalrow button { display: inline-flex; align-items: center; gap: 6px; border-radius: 999px; padding: 7px 13px; font: inherit;
  font-size: 12.5px; font-weight: 700; cursor: pointer; color: #eaf5ee; background: rgba(255,255,255,.06);
  border: 1px solid rgba(255,255,255,.14); transition: background .2s ease, border-color .2s ease, transform .2s ease; }
.bn-goalrow button:hover:not(:disabled) { background: rgba(204,255,0,.12); border-color: rgba(204,255,0,.5); transform: translateY(-1px); }
.bn-goalrow button:disabled { opacity: .45; cursor: default; }
.bn-goalrow .own { background: none; border-style: dashed; }

/* The "open a page" rows, on a dark box: the shared row styles assume a white card. */
.bn-open { margin-top: 12px; }
.bn-openlab { display: block; font-size: 11px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #6f8f7e; }
.bn-open .vs-list { margin-top: 6px; }
.bn-open .vs-row { color: #eaf5ee; }
.bn-open .vs-row.on, .bn-open .vs-row:hover { background: rgba(204,255,0,.1); }
.bn-open .vs-ico { background: rgba(255,255,255,.08); color: var(--lime); }
.bn-open .vs-row.on .vs-ico, .bn-open .vs-row:hover .vs-ico { background: var(--lime); color: var(--ink); }
.bn-open .vs-row em { color: #8fae9e; }
.bn-open .vs-go { border-color: #4e6b5c; }
.bn-open .vs-row.on .vs-go, .bn-open .vs-row:hover .vs-go { border-color: var(--lime); }

.bn-prompt { position: relative; display: flex; gap: 10px; align-items: center; padding: 8px 8px 8px 16px; border-radius: 20px;
  background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.14); transition: border-color .25s ease, box-shadow .25s ease; }
.bn-prompt:focus-within { border-color: rgba(204,255,0,.7); box-shadow: 0 0 0 4px rgba(204,255,0,.12), 0 0 40px -12px rgba(204,255,0,.6); }
.bn-spark-ico { color: var(--lime); font-size: 18px; animation: bn-spin 6s linear infinite; display: inline-block; }
.bn-prompt textarea { flex: 1; min-width: 0; border: 0; outline: none; resize: none; background: transparent; color: #fff; font: inherit;
  font-size: 15px; line-height: 1.5; padding: 6px 0; }
.bn-prompt textarea::placeholder { color: #6f8f7e; }
.bn-go { position: relative; overflow: hidden; flex: none; display: inline-flex; align-items: center; gap: 8px; border: 0; border-radius: 14px;
  padding: 13px 20px; font: inherit; font-size: 14px; font-weight: 900; color: var(--ink); background: var(--lime); cursor: pointer;
  box-shadow: 0 0 30px -6px rgba(204,255,0,.75); transition: transform .15s ease, box-shadow .2s ease, opacity .2s ease; }
.bn-go:hover { transform: translateY(-1px); box-shadow: 0 0 40px -4px rgba(204,255,0,.9); }
.bn-go::after { content: ''; position: absolute; inset: 0; transform: translateX(-120%);
  background: linear-gradient(110deg, transparent 30%, rgba(255,255,255,.6) 50%, transparent 70%); animation: bn-shine 3.2s ease-in-out infinite; }
@keyframes bn-shine { 0%, 55% { transform: translateX(-120%); } 100% { transform: translateX(120%); } }
.bn-go:disabled { opacity: .45; cursor: not-allowed; transform: none; box-shadow: none; }
.bn-go:disabled::after { display: none; }

.bn-route { display: flex; gap: 10px 14px; align-items: center; flex-wrap: wrap; margin-top: 12px; font-size: 13px; }
.bn-to { display: inline-flex; gap: 6px; align-items: center; flex-wrap: wrap; color: #b9d6c6; }
.bn-to strong { color: var(--lime); }
.bn-gate { margin-left: 4px; border-radius: 999px; padding: 4px 10px; font-size: 12px; font-weight: 800; background: rgba(255,255,255,.06);
  border: 1px solid rgba(255,255,255,.1); color: #eaf5ee; }
.bn-chips { display: flex; gap: 6px; flex-wrap: wrap; }
.bn-chips button { display: inline-flex; align-items: center; gap: 6px; border: 1px solid rgba(255,255,255,.14); background: rgba(255,255,255,.04);
  color: #eaf5ee; border-radius: 999px; padding: 6px 12px; font: inherit; font-size: 12.5px; font-weight: 800; cursor: pointer; transition: all .2s ease; }
.bn-chips button:hover { border-color: rgba(204,255,0,.45); }
.bn-chips button[aria-checked='true'] { background: var(--lime); border-color: var(--lime); color: var(--ink); }
.bn-textbtn { border: 0; background: none; padding: 0; color: var(--lime); font: inherit; font-size: 12.5px; font-weight: 800; cursor: pointer; }
.bn-hint { font-size: 12px; color: #8fb3a0; line-height: 1.5; }
.bn-panel { margin: 12px 0 0; border: 1px dashed rgba(255,255,255,.16); border-radius: 14px; padding: 12px; background: rgba(0,0,0,.2); font-size: 13px; }
.bn-warn { color: #fcd34d; line-height: 1.55; }
.bn-warn a { color: var(--lime); font-weight: 800; }
.bn-label { display: grid; gap: 4px; font-size: 11.5px; font-weight: 800; color: #8fb3a0; }
.bn-small { width: 150px; padding: 8px 10px; font: inherit; font-size: 13px; border-radius: 10px; border: 1px solid rgba(255,255,255,.16);
  background: rgba(255,255,255,.05); color: #fff; }
.bn-small:focus { outline: none; border-color: rgba(204,255,0,.7); }
.bn-pick { border: 1px solid rgba(204,255,0,.55); color: var(--lime); background: transparent; border-radius: 10px; padding: 7px 12px; font: inherit;
  font-size: 13px; font-weight: 800; cursor: pointer; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.bn-brainbox.ringed .bn-art { width: 60%; height: 60%; position: relative; z-index: 1; }
.bn-ring { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.bn-spoke { fill: none; stroke: rgba(255,255,255,.13); stroke-width: 1.2; stroke-dasharray: 3 4; }
.on > .bn-spoke { stroke: rgba(204,255,0,.42); stroke-dasharray: none; }
.bn-nets { list-style: none; margin: 0; padding: 0; position: absolute; inset: 0; pointer-events: none; z-index: 2; }
.bn-net { position: absolute; left: var(--x); top: var(--y); transform: translate(-50%, -50%); pointer-events: auto;
  animation: bn-pop .5s cubic-bezier(.2,.9,.3,1.3) both; animation-delay: var(--d); }
@keyframes bn-pop { from { opacity: 0; transform: translate(-50%, -50%) scale(.6); } }
.bn-net a { display: grid; justify-items: center; gap: 2px; min-width: 64px; padding: 5px 6px; border-radius: 13px; text-decoration: none;
  color: #e8f5ec; background: rgba(9,20,13,.86); border: 1px solid rgba(255,255,255,.1); backdrop-filter: blur(6px);
  transition: transform .2s ease, border-color .2s ease; }
.bn-net a:hover, .bn-net a:focus-visible { transform: translateY(-2px); border-color: rgba(204,255,0,.6); }
.bn-net .bdg { width: 26px; height: 26px; border-radius: 7px; display: grid; place-items: center; color: #fff; font-weight: 900; font-size: 13px; }
.bn-net .nm { font-size: 10px; font-weight: 800; white-space: nowrap; }
.bn-net .st { font-size: 9px; font-weight: 900; letter-spacing: .05em; text-transform: uppercase; border-radius: 99px; padding: 1px 7px; }
.bn-net.live a { border-color: rgba(204,255,0,.55); box-shadow: 0 0 18px -4px rgba(204,255,0,.6); }
.bn-net.live .st { background: var(--lime); color: var(--ink); }
.bn-net.fix a { border-color: rgba(245,179,1,.6); }
.bn-net.fix .st { background: #f5b301; color: #1a1300; }
.bn-net.off .st { background: rgba(255,255,255,.08); color: #a9c2b4; }
.bn-net.off .bdg { filter: grayscale(1); opacity: .5; }
@media (max-width: 1180px) {
  .bn-grid { grid-template-columns: minmax(0, 1fr); }
  .bn-out { display: none; }
  .bn-approval::before { right: auto; left: 50%; top: auto; bottom: 100%; width: 2px; height: 22px; margin: 0 0 0 -1px;
    background: linear-gradient(180deg, rgba(204,255,0,.35), var(--lime)); }
  .bn-approval::after { left: 50%; top: -6px; margin: 0 0 0 -5px; }
}
@media (max-width: 640px) {
  .bn-box { padding: 18px 14px 14px; }
  .bn-head h2 { font-size: 18px; }
  .bn-stage { aspect-ratio: auto; }
  .bn-wires { display: none; }
  .bn-brainbox { position: relative; width: 100%; height: 230px; }
  .bn-brainbox.ringed { height: 330px; }
  .bn-brainbox.ringed .bn-art { width: 48%; height: 48%; }
  .bn-ring { display: none; }
  .bn-net { left: var(--mx); top: var(--my); }
  .bn-agents { position: static; display: grid; gap: 8px; pointer-events: auto; }
  .bn-agent { position: static; width: 100%; transform: none; }
  .bn-agent:hover { transform: none; }
  .bn-prompt { flex-wrap: wrap; padding: 10px; }
  .bn-prompt textarea { flex-basis: calc(100% - 30px); }
  .bn-go { width: 100%; justify-content: center; }
}
`;
