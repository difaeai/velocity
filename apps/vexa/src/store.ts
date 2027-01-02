/**
 * The whole app's data and the rules that move it.
 *
 * One module-level object plus a subscribe/commit pair: something added on one
 * screen is still there when you come back from another, and every screen
 * derives what it shows from here. Nothing is written into a screen by hand —
 * times are real timestamps, credits come out of a ledger, and every piece of
 * work a feature does goes through `record()`.
 *
 * It lives in memory: no API, no Firebase. Reloading the app starts it again.
 */
import { useEffect, useState } from 'react';

import { forgetKept } from './kept';
import type { AnyPlanId } from './plans';

// `Account` is taken in here by a connected social account, so the payer is a Payer.
import type { Account as Payer } from './api';

/* ───────────────────────────── time ───────────────────────────── */

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export const now = () => Date.now();
const ago = (ms: number) => Date.now() - ms;

/** Plans renew, and credits refill, on the 1st. */
export function firstOfNextMonth() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
}

/** "Just now", "12 min ago", "2 h ago", "Yesterday", "3 days ago". */
export function timeAgo(at: number): string {
  const d = Date.now() - at;
  if (d < 0) return inWords(at);
  if (d < 90_000) return 'Just now';
  if (d < HOUR) return `${Math.round(d / MIN)} min ago`;
  if (d < 20 * HOUR) return `${Math.round(d / HOUR)} h ago`;
  if (sameDay(at, Date.now() - DAY)) return 'Yesterday';
  if (d < 7 * DAY) return `${Math.round(d / DAY)} days ago`;
  return inWords(at);
}

/** "Tomorrow, 19:30" for something still to happen, else a short date. */
function inWords(at: number) {
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export const clockOf = (at: number) =>
  new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export function sameDay(a: number, b: number) {
  const x = new Date(a);
  const y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

/** "Today" / "Yesterday" / "Mon 24 Nov" — how the activity list groups itself. */
export function dayBucket(at: number): string {
  if (sameDay(at, Date.now())) return 'Today';
  if (sameDay(at, Date.now() - DAY)) return 'Yesterday';
  return new Date(at).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** YYYY-MM-DD, n days from today — the calendar's day key. */
export function day(n: number) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

export function prettyDay(iso: string) {
  if (iso === day(0)) return 'Today';
  if (iso === day(1)) return 'Tomorrow';
  if (iso === day(-1)) return 'Yesterday';
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

export const uid = () => Math.random().toString(36).slice(2, 9);

/* ───────────────────────────── what things are ───────────────────────────── */

export type Platform = 'instagram' | 'facebook' | 'linkedin' | 'x' | 'tiktok' | 'youtube' | 'google';
export type Channel = Platform | 'gmail' | 'whatsapp';

export const PLATFORMS: Platform[] = ['instagram', 'facebook', 'linkedin', 'x', 'tiktok', 'youtube', 'google'];
export const CHANNELS: Channel[] = [...PLATFORMS, 'gmail', 'whatsapp'];

export const CHANNEL_NAME: Record<Channel, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  x: 'X',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  google: 'Google',
  gmail: 'Gmail',
  whatsapp: 'WhatsApp',
};
/** Kept for the screens that only ever deal in the social platforms. */
export const PLATFORM_NAME = CHANNEL_NAME as Record<Platform, string>;

export type Agent = 'Research' | 'Content' | 'Ads' | 'Sales' | 'Vexa';

/** What each team is called on screen. */
export const TEAM: Record<Agent, string> = {
  Research: 'Research Team',
  Content: 'Content Team',
  Ads: 'Ads Expert',
  Sales: 'Sales Team',
  Vexa: 'Vexa',
};

/** What each piece of her work costs, in credits. One place, used by the
 *  features that do the work and by the Usage screen that explains it. */
export const COST = {
  post: 4,
  reel: 12,
  reply: 1,
  brief: 25,
  campaign: 15,
  lesson: 2,
  outreach: 2, // per person written to
  search: 8,
} as const;

export const COST_LIST: Array<[string, keyof typeof COST]> = [
  ['A written post with hashtags', 'post'],
  ['A reel script and its edit', 'reel'],
  ['An answer to a customer', 'reply'],
  ['A research brief', 'brief'],
  ['A campaign built and launched', 'campaign'],
  ['Finding people for you', 'search'],
  ['Writing to one of them', 'outreach'],
];

/** What is running right now, worked out from the workspace's own dates. */
export type Access = 'none' | 'trial' | 'paid';

/**
 * The customer's workspace, exactly as the server keeps it
 * (`backend/.../studio/plans.ts`). Read, never written from here: everything
 * that changes it goes through a callable.
 */
export type Workspace = {
  name?: string;
  plan: AnyPlanId;
  trialEndsAtMs?: number;
  paidUntilMs?: number;
  accessUntilMs?: number;
  createdAtMs?: number;
  suspended?: boolean;
  /** Days of the team's work bought on top of the plan. */
  creditDays?: number;
  /** Set when the business has been described; until then sign-up is unfinished. */
  setupAtMs?: number | null;
  brand?: {
    name?: string;
    what?: string;
    audience?: string;
    market?: string;
    language?: string;
    differences?: string;
    website?: string;
  };
};


/** Whether anything is running, from the dates the server keeps. */
export function accessOf(ws: Workspace | null, nowMs = Date.now()): Access {
  if (!ws || ws.suspended) return 'none';
  if ((ws.paidUntilMs ?? 0) > nowMs) return 'paid';
  if ((ws.trialEndsAtMs ?? 0) > nowMs) return 'trial';
  return 'none';
}

/**
 * The plans themselves live in `src/plans.ts`, mirrored from the server. The
 * three this app used to sell — Starter, Pro and Business — never existed:
 * nothing could have charged for them.
 */

export type PostKind = 'reel' | 'post' | 'story';
export type PostStatus = 'draft' | 'approve' | 'scheduled' | 'posted';

export type Post = {
  id: string;
  title: string;
  caption: string;
  kind: PostKind;
  platforms: Platform[];
  day: string; // YYYY-MM-DD
  time: string; // HH:MM
  status: PostStatus;
  hashtags: string[];
  views?: number;
  likes?: number;
  comments?: number;
};

export type Campaign = {
  id: string;
  name: string;
  goal: 'Leads' | 'Sales' | 'Reach' | 'Followers';
  status: 'live' | 'paused' | 'draft' | 'ended';
  platforms: Platform[];
  budget: number; // PKR per day
  city: string;
  age: string;
  interests: string[];
  creative: string;
  spend: number;
  reach: number;
  leads: number;
  roas: number;
  days: number[]; // spend over the last 7 days, oldest first
};

export type Lead = {
  id: string;
  name: string;
  phone: string;
  source: Channel;
  stage: 'new' | 'talking' | 'quoted' | 'won' | 'lost';
  value: number;
  city: string;
  at: number;
  notes: string[];
  thread: Array<{ from: 'them' | 'us'; text: string; at: number }>;
};

export type Account = {
  key: Channel;
  name: string;
  handle: string;
  state: 'connected' | 'off';
  followers?: number;
  synced?: number;
  scopes: string[];
};

/** Somebody she found for you, and where that has got to. */
export type Prospect = {
  id: string;
  name: string;
  handle: string; // @handle, an email address or a number
  channel: Channel;
  who: string;
  city: string;
  reach: number;
  why: string;
  state: 'found' | 'queued' | 'sent' | 'replied' | 'won' | 'skipped';
  at: number;
  note?: string;
};

/** One run of "find these people and write to them". */
export type Run = {
  id: string;
  title: string;
  who: string;
  channels: Channel[];
  city: string;
  asked: string;
  found: number;
  sent: number;
  replied: number;
  at: number;
  state: 'draft' | 'sending' | 'done';
  message: string;
  subject?: string;
};

/** A message she reuses: a DM or an email. */
export type Template = {
  id: string;
  name: string;
  channel: Channel;
  subject?: string;
  body: string;
  used: number;
};

export type Lesson = {
  id: string;
  kind: 'note' | 'link' | 'file';
  title: string;
  body: string;
  at: number;
  trained: boolean;
};

export type Report = {
  id: string;
  topic: string;
  at: number;
  sources: number;
  findings: Array<{ head: string; body: string }>;
};

/**
 * One payment — a store purchase, a card on the web, or a transfer — and the
 * whole history of them.
 *
 * In the app the store takes the payment, so there is nothing of a card to
 * keep: the row carries which store it came from and the order it was given.
 * A transfer is the same row with a reference the customer typed on it.
 */
export type Payment = {
  id: string;
  /** What it bought, as the history reads it. */
  what: string;
  /** In dollars; inside Pakistan the same figure is asked for in rupees. */
  amount: number;
  method: 'card' | 'bank' | 'app-store' | 'play-store' | 'app';
  status: 'pending' | 'approved' | 'refused';
  at: number;
  /** The gateway's payment reference, or the transfer id the customer typed. */
  ref: string | null;
  /** The invoice number, once there is cleared money to invoice. */
  receipt: string | null;
  /** The card it went on, as "Visa •••• 4242". Brand and last four, never the number. */
  card: string | null;
  /** Why it was refused, in the words the customer is shown. */
  note: string | null;
};
export type Notice = {
  id: string;
  title: string;
  line: string;
  at: number;
  read: boolean;
  agent: Agent;
  /** The screen this is about. Without it the bell falls back to the agent's own screen. */
  where?: string;
};
export type Act = { id: string; agent: Agent; text: string; at: number };
/** One line of the credit ledger: who spent what, on what. */
export type Spend = { id: string; agent: Agent; credits: number; what: string; at: number };

/* ───────────────────────────── the data ───────────────────────────── */

export const db = {
  /**
   * The customer, as the server knows them. Every field here is filled by
   * `hydrate()` from their own workspace and account — nothing is invented and
   * nothing starts filled in, so an empty app means nobody is signed in rather
   * than a demo business called Berreto.
   */
  me: {
    name: '',
    email: '',
    phone: '',
    business: '',
    trade: '',
    city: '',
    about: '',
    voice: '',
    hours: '',
    /** The plan the workspace is on. Null until one has been paid for. */
    plan: null as AnyPlanId | null,
    yearly: false,
    /** What is running: nothing, the first day, or a month that was paid for. */
    access: 'none' as Access,
    /** When what is running runs out. 0 when nothing is. */
    renews: 0,
    /** Server-side: no first day left for this account. One each, on the website or here, ever. */
    trialUsed: false,
    /** A day or a plan of theirs was paid for, here or on the website: there is a workspace, or one to open. */
    paid: false,
    houseAdmin: false,
    /* ── settings with no home on the server yet; this device remembers them ── */
    notify: { posts: true, leads: true, ads: true, weekly: false },
    autoPost: true,
    autoTopUp: false,
    /** Bought credits on top of the plan's monthly allowance. */
    extraCredits: 0,
  },

  /** The desk's own pieces. shortcut: still local — stage 2 reads workspaces/{wid}/socialPosts. */
  posts: [] as Post[],

  /** shortcut: still local — the real ones live on the workspace's campaigns. */
  campaigns: [] as Campaign[],

  /** shortcut: still local — the real ones are the desk's outreach people. */
  leads: [] as Lead[],

  /** The networks Vexa can work through. None is connected until the customer connects it. */
  accounts: [
    {
      key: 'instagram',
      name: 'Instagram',
      handle: '',
      state: 'off',
      scopes: ['Post reels & photos', 'Read comments', 'Reply to DMs'],
    },
    {
      key: 'facebook',
      name: 'Facebook',
      handle: '',
      state: 'off',
      scopes: ['Post to Page', 'Read comments', 'Run ads'],
    },
    {
      key: 'tiktok',
      name: 'TikTok',
      handle: '',
      state: 'off',
      scopes: ['Upload videos', 'Read stats'],
    },
    { key: 'youtube', name: 'YouTube', handle: '', state: 'off', scopes: ['Upload videos', 'Read stats'] },
    { key: 'google', name: 'Google', handle: '', state: 'off', scopes: ['Business profile', 'Ads (read only)'] },
    {
      key: 'gmail',
      name: 'Gmail',
      handle: '',
      state: 'off',
      scopes: ['Send email as you', 'Read replies to what she sent', 'Nothing else in your mailbox'],
    },
    { key: 'whatsapp', name: 'WhatsApp', handle: '+92 300 1234567', state: 'off', scopes: ['Send messages', 'Read replies'] },
  ] as Account[],

  /** People found for the customer. shortcut: still local — stage 2 reads the desk's own. */
  prospects: [] as Prospect[],


  /** Outreach runs. shortcut: still local until the desk's runs are read. */
  runs: [] as Run[],


  templates: [
    {
      id: uid(),
      name: 'Investor first touch',
      channel: 'gmail',
      subject: 'Berreto Studio — a small round, one page',
      body: 'Hello {name},\n\nI run Berreto Studio, a clothing brand in Lahore. We did PKR 1.4m last month, mostly repeat buyers, and we are raising a small round to open a second workshop.\n\nMay I send you one page on it?\n\nHassan',
      used: 28,
    },
    {
      id: uid(),
      name: 'Creator barter',
      channel: 'instagram',
      body: 'Hi {name} — your winter posts are lovely. We make shirts in Lahore and would love to send you one, no strings. If you like it, say so; if not, keep it anyway.',
      used: 11,
    },
  ] as Template[],

  /** What she has been taught. shortcut: still local — the real ones are settings.learned. */
  lessons: [] as Lesson[],


  /** shortcut: still local — the real ones are the Research Assistant's briefs. */
  reports: [] as Report[],

  /** What her rivals did this week — the Research screen reads this, nothing
   *  is typed into the screen itself. */
  /**
   * What her rivals did this week. Zero until the Research Assistant has run:
   * these were invented figures, and a made-up market reading is worse than an
   * empty one. shortcut: stage 2 reads the real brief off the workspace.
   */
  market: {
    rivalPosts: [0, 0, 0, 0, 0, 0, 0],
    avgDiscount: 0,
    shareOfVoice: 0,
    lastWeekPosts: 0,
  },

  /** Read back from studioPayments by hydrate(); empty until then. */
  payments: [] as Payment[],

  /** Raised by what happens in the app. Nothing is seeded: an empty bell means nothing has happened. */
  notices: [] as Notice[],

  /** The activity line, written by 
ecord() as things happen. */
  acts: [] as Act[],

  /** The credit ledger. Usage is worked out from this and nothing else. */
  /** The local work ledger. shortcut: the server counts a month as a percentage (studioUsage). */
  usage: [] as Spend[],

  /** Who is signed in. Memory only: closing the app signs out. */
  account: null as Payer | null,

  /** Their workspace, as the server keeps it. Null before sign-up has opened one. */
  workspace: null as Workspace | null,
};

/* ───────────────────────────── derived ───────────────────────────── */

/**
 * shortcut: the credit allowance is the one figure in the money model with no
 * server counterpart — `studioUsage` counts a month's work as a percentage and
 * the server sells DAYS, not credits. The Usage screen shows the real figures;
 * this is what the desk screens still spend against until their work is real.
 */
const ALLOWANCE: Record<AnyPlanId, number> = { research: 1500, content: 3500, all: 10000, sales: 1500, ads: 2500 };

/** The plan's monthly allowance plus anything bought on top. */
export function creditsTotal() {
  return (db.me.plan ? ALLOWANCE[db.me.plan] : 0) + db.me.extraCredits;
}

/** Everything spent since the month began — the ledger, nothing else. */
export function creditsUsed() {
  const start = new Date();
  start.setDate(1);
  start.setHours(0, 0, 0, 0);
  return db.usage.filter((u) => u.at >= start.getTime()).reduce((n, u) => n + u.credits, 0);
}

export function creditsLeft() {
  return Math.max(0, creditsTotal() - creditsUsed());
}

/** Spent between `from` and now. */
export function spentSince(ms: number) {
  const from = Date.now() - ms;
  return db.usage.filter((u) => u.at >= from).reduce((n, u) => n + u.credits, 0);
}

/** Credits per agent this month, biggest first. */
export function spendByAgent(): Array<{ agent: Agent; credits: number }> {
  const start = new Date();
  start.setDate(1);
  start.setHours(0, 0, 0, 0);
  const sums = new Map<Agent, number>();
  db.usage
    .filter((u) => u.at >= start.getTime())
    .forEach((u) => sums.set(u.agent, (sums.get(u.agent) ?? 0) + u.credits));
  return [...sums.entries()]
    .map(([agent, credits]) => ({ agent, credits }))
    .sort((a, b) => b.credits - a.credits);
}

/** The last seven days of credit spend, oldest first, with day initials. */
export function spendWeek(): { data: number[]; labels: string[] } {
  const data: number[] = [];
  const labels: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const from = new Date(d).setHours(0, 0, 0, 0);
    const to = from + DAY;
    data.push(db.usage.filter((u) => u.at >= from && u.at < to).reduce((n, u) => n + u.credits, 0));
    labels.push(d.toLocaleDateString('en-GB', { weekday: 'short' }));
  }
  return { data, labels };
}

/** How long the credits last at the last seven days' rate. */
export function daysOfCreditsLeft() {
  const perDay = spentSince(7 * DAY) / 7;
  if (perDay <= 0) return Infinity;
  return Math.max(0, Math.round(creditsLeft() / perDay));
}

export const actsOn = (at: number) => db.acts.filter((a) => sameDay(a.at, at));
export const connected = () => db.accounts.filter((a) => a.state === 'connected');

/** Today's jobs, and how many are behind her — what the drawer ring shows. */
export function todayProgress() {
  const todaysActs = db.acts.filter((a) => sameDay(a.at, Date.now())).length;
  const waiting =
    db.posts.filter((p) => p.status === 'approve').length +
    db.leads.filter((l) => l.stage === 'new').length +
    db.prospects.filter((p) => p.state === 'found').length;
  const all = todaysActs + waiting;
  return { done: todaysActs, waiting, all, pct: all ? todaysActs / all : 0 };
}

/* ───────────────────────────── writing ───────────────────────────── */

const initialStore = JSON.stringify(db);
export function clearStore() {
  Object.assign(db, JSON.parse(initialStore));
  // Screens keep the last answer they were given so a re-open is instant; none
  // of it may survive into the next account.
  forgetKept();
  commit();
}

const subs = new Set<() => void>();

/** Re-render this screen whenever anything in the store changes. */
export function useDb() {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    subs.add(f);
    return () => {
      subs.delete(f);
    };
  }, []);
  return db;
}

/** Call after every mutation. */
export function commit() {
  subs.forEach((f) => f());
}

/**
 * One place that books a piece of her work: it spends the credits, writes the
 * activity line, and tells you if it is something you should know about.
 * Every feature goes through here, so Activity, Usage and Notifications can
 * never drift apart from what actually happened.
 */
export function record(opts: {
  agent: Agent;
  text: string;
  credits?: number;
  what?: string;
  notice?: { title: string; line: string; where?: string };
}) {
  const at = Date.now();
  db.acts.unshift({ id: uid(), agent: opts.agent, text: opts.text, at });
  if (opts.credits) {
    db.usage.unshift({ id: uid(), agent: opts.agent, credits: opts.credits, what: opts.what ?? opts.text, at });
    // Running out used to happen in silence: the meter read zero and the team
    // carried on as if nothing had changed. Said once, at the figure the Usage
    // screen promises, and pointing at the screen that fixes it.
    if (creditsLeft() < LOW_CREDITS && !db.notices.some((n) => n.title === OUT_OF_CREDITS)) {
      db.notices.unshift({
        id: uid(),
        title: OUT_OF_CREDITS,
        line: db.me.autoTopUp
          ? 'Auto top-up is on, so the 1,500 pack is lined up — open Usage and confirm it.'
          : 'Vexa is down to the essentials until you top up.',
        at,
        read: false,
        agent: 'Vexa',
        where: 'Usage',
      });
    }
  }
  if (opts.notice) {
    db.notices.unshift({
      id: uid(),
      title: opts.notice.title,
      line: opts.notice.line,
      at,
      read: false,
      agent: opts.agent,
      where: opts.notice.where,
    });
  }
  commit();
}

/* ───────────────────────────── money ───────────────────────────── */

/** The one out-of-credits alert, by title, so it is raised once and not every spend. */
/** The one low-credits alert, by title, so it is raised once and not on every spend. */
export const OUT_OF_CREDITS = 'Your credits have run low';
/** The figure the Usage screen acts on, and the one the alert uses. */
export const LOW_CREDITS = 200;

/* ---------------------------- ad estimates ---------------------------- */
/** Roughly how many adults are reachable in each city we sell in. */
const CITY_REACH: Record<string, number> = {
  Lahore: 13_000_000,
  Karachi: 17_000_000,
  Islamabad: 1_200_000,
  Rawalpindi: 2_300_000,
  Faisalabad: 3_700_000,
  Multan: 2_100_000,
  Peshawar: 2_300_000,
  Quetta: 1_100_000,
  Sialkot: 900_000,
  Dubai: 3_500_000,
  'All Pakistan': 240_000_000,
};

/** What a campaign's audience comes to, from the city and the interests. */
export function audienceOf(city: string, interests: string[]) {
  const people = CITY_REACH[city] ?? 1_000_000;
  const narrow = Math.max(0.004, 0.02 - interests.length * 0.004);
  return Math.round((people * narrow) / 1000) * 1000;
}

/** What you have actually paid per thousand people reached, so far. */
export function cpmPkr() {
  const spend = db.campaigns.reduce((n, c) => n + c.spend, 0);
  const reach = db.campaigns.reduce((n, c) => n + c.reach, 0);
  if (!reach) return 120;
  return Math.round((spend / reach) * 1000);
}

/** What each enquiry has cost you across every campaign. */
export function costPerLead() {
  const spend = db.campaigns.reduce((n, c) => n + c.spend, 0);
  const leads = db.campaigns.reduce((n, c) => n + c.leads, 0);
  return leads ? Math.round(spend / leads) : 0;
}

/** The app's own version, shown in the drawer and on Profile. */
export const APP_VERSION = require('../app.json').expo.version as string;
export const OWNER = 'Berreto (Private) Limited';

/** Where a bank transfer should go. */
export const BANK: Array<[string, string]> = [
  ['Title', 'Berreto'],
  ['Bank', 'Meezan Bank'],
  ['Account', 'PK36 MEZN 0001 2345 6789 0123'],
  ['Branch', 'Gulberg III, Lahore'],
];
