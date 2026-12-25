/**
 * Vexa Booster — the shortest real way to the person you need.
 *
 * Everything else on this desk pushes outward: posts go out, ads buy reach, the
 * closer answers whoever writes in. Booster runs the other way. You name an
 * outcome in plain words — "get me an internship at Google", "mujhe Lahore mein
 * packaging supplier chahiye", "introduce me to someone at Careem" — and it
 * tells you which human to approach, where to find them, and what to say first.
 *
 * WHAT IT IS ALLOWED TO KNOW
 * --------------------------
 * This is the part worth reading before changing anything, because the whole
 * feature's honesty lives here. A row is either somebody the owner already has
 * a relationship with, or a real public stranger. Nothing is scraped, and
 * nothing is inferred about a relationship that did not happen.
 *
 *  1. **The owner's own network.** Four places, because a network nobody had to
 *     assemble by hand is the difference between a page that works on day one
 *     and a page that asks for homework first:
 *
 *       `import`   — a LinkedIn Connections.csv they exported themselves.
 *                    LinkedIn has no connections API for anybody outside its
 *                    partner programme, so the export is the only lawful road.
 *                    It carries names, companies, titles and profiles — and no
 *                    indication of how well anybody is known.
 *       `desk`     — every `salesChats` contact: a real conversation on a real
 *                    channel, with its message count and its last date.
 *       `mail`     — the connected mailbox, **headers only**: who the owner
 *                    corresponds with, how often, and when last. No message
 *                    body is ever downloaded (see `readContacts`).
 *       `audience` — the people who keep commenting on the owner's own posts,
 *                    counted per person.
 *
 *  2. **The open web, through the engine's own grounded search.** Used only
 *     when the network has nobody near the target. These people are strangers
 *     and are labelled strangers.
 *
 * The three live sources carry `talks` and `lastAtMs`, and `closeness` turns
 * those into rank — which is what lets Booster put the warmest door first
 * rather than merely printing the word "warm" next to a name. An imported row
 * has neither number and scores zero for closeness, because the export really
 * does not say, and guessing would be the one lie this feature exists to avoid.
 *
 * So a row is one of two things and never pretends to be the other:
 *
 *    yours — a person already in your network who fits the ask. You have a door.
 *    web   — a real public person at the target, found by search, with no path
 *            to them yet. Where the network holds somebody adjacent, that person
 *            is named as the first door to knock on instead.
 *
 * We do not invent a chain of mutual friends. A LinkedIn export is first-degree
 * only — it carries each connection's name, company, title and profile, not
 * *their* connections — so a claim like "via Ali, who knows Sara" would be
 * fiction. The one second hop that is true from this data is "you know nobody
 * there; here is the nearest person you do know", and that is what `nearest`
 * computes.
 *
 * WHO DECIDES WHAT
 * ----------------
 * The model reads the ask and writes the opening message. It does not decide
 * who is in the network or who matches: that is `scorePerson`, plain text
 * matching over the owner's own rows, pure and tested. A model that is allowed
 * to answer "who do you know at Google?" will eventually answer it with
 * somebody who does not exist, and this page's entire value is that the names
 * on it are real.
 *
 * Two model calls a search: one grounded call that reads the ask and names
 * public people at the target, and one that writes the openers. `rateLimit`
 * caps the hour on top of the workspace's AI month.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import { z } from 'zod';

import { db, FieldValue } from '../lib/firebase';
import { requireAuth } from '../lib/guards';
import { rateLimit } from '../lib/ratelimit';
import { getSales, mailboxPassword } from '../sales';
import { companyFromEmail, imapHostFor, readContacts } from '../sales/inbox';
import { brandBlock, brandName, marketName } from './crew';
import { generateJson } from './engine';
import { looksRomanUrdu } from './local';
import { getSocialSettings } from './settings';
import { deskCall, sdb } from './workspace';

/** Where a person can be reached. `web` is a page, not a channel. */
export type BoosterRoute = 'linkedin' | 'instagram' | 'facebook' | 'x' | 'whatsapp' | 'email' | 'web';

/** Where this desk got the person from. */
export type BoosterSource = 'import' | 'desk' | 'mail' | 'audience' | 'web';

export interface BoosterPerson {
  name: string;
  company: string;
  title: string;
  /** A profile, a page, or `mailto:`/`https://wa.me/…`. Empty when there is no address. */
  url: string;
  route: BoosterRoute;
  /** How this desk knows them, in the owner's terms. Empty for a stranger. */
  how: string;
  source: BoosterSource;
  /**
   * How many exchanges there have actually been with this person. A LinkedIn
   * export carries no such number, so an imported row leaves it undefined —
   * which is the honest answer, not zero.
   */
  talks?: number;
  /** When the last of those exchanges was. */
  lastAtMs?: number;
}

/** What the ask actually wants, once it has been read. */
export interface Ask {
  /** The outcome, one line, as the console repeats it back. */
  goal: string;
  /** The organisation named or implied. '' when the ask names none. */
  company: string;
  /** Job titles worth matching on. */
  roles: string[];
  /** Everything else worth matching on — a field, a product, a skill. */
  keywords: string[];
  /** A city or country, when the ask has one. */
  place: string;
}

/** One finished row on the page. */
export interface BoosterHit {
  person: BoosterPerson;
  /** `yours` — already in your network. `web` — a real stranger. */
  warmth: 'yours' | 'web';
  /** Why this person came up, in one line. */
  why: string;
  /** The first message, ready to send, in the language the ask was written in. */
  opener: string;
  /**
   * For a stranger: the nearest person the owner actually knows, to ask first.
   * Null when the network has nobody adjacent, or for a `yours` row.
   */
  through: { name: string; company: string; title: string; url: string; route: BoosterRoute } | null;
}

const searchesRef = () => sdb.collection('boosterSearches');
const peopleRef = () => sdb.collection('boosterPeople');

/** How many imported people one workspace keeps. A LinkedIn export of a well-connected person is a few thousand. */
export const MAX_NETWORK = 5000;
/** How many rows a search returns. More than this is a list nobody works through. */
const MAX_HITS = 8;
/** Below this, a match is one loose word and not worth putting a name to. */
const MATCH_FLOOR = 20;

// ── reading a LinkedIn export ───────────────────────────────────────────────

/** One CSV row into fields. Handles quoted fields, embedded commas and "" escapes. Pure. */
export function csvRow(line: string): string[] {
  const out: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (quoted) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      out.push(field);
      field = '';
    } else field += c;
  }
  out.push(field);
  return out.map((f) => f.trim());
}

/** The column this header names, or null for one we do not use. Pure. */
function columnOf(header: string): 'first' | 'last' | 'name' | 'company' | 'title' | 'url' | 'email' | null {
  const h = header.toLowerCase().replace(/[^a-z ]/g, '').trim();
  if (h === 'first name') return 'first';
  if (h === 'last name') return 'last';
  if (h === 'name' || h === 'full name') return 'name';
  if (h === 'company' || h === 'organisation' || h === 'organization' || h === 'current company') return 'company';
  if (h === 'position' || h === 'title' || h === 'job title' || h === 'headline') return 'title';
  if (h === 'url' || h === 'profile url' || h === 'linkedin' || h === 'profile') return 'url';
  if (h === 'email address' || h === 'email') return 'email';
  return null;
}

/**
 * A LinkedIn connections export into people. Pure.
 *
 * LinkedIn puts three lines of notes and a blank line above the real header, so
 * the header is found rather than assumed, and columns are read by name because
 * their order has changed between exports before. A plain contacts CSV with
 * Name/Company/Title columns works too — the same shape by another route.
 */
export function parseConnections(csv: string): BoosterPerson[] {
  const lines = csv.split(/\r?\n/);
  const headerAt = lines.findIndex((l) => {
    const cols = csvRow(l).map(columnOf);
    return (cols.includes('first') || cols.includes('name')) && (cols.includes('company') || cols.includes('url'));
  });
  if (headerAt === -1) return [];

  const cols = csvRow(lines[headerAt]).map(columnOf);
  const people: BoosterPerson[] = [];
  const seen = new Set<string>();

  for (const line of lines.slice(headerAt + 1)) {
    if (!line.trim()) continue;
    const cells = csvRow(line);
    const get = (which: ReturnType<typeof columnOf>): string => {
      const at = cols.indexOf(which);
      return at === -1 ? '' : (cells[at] ?? '');
    };
    const name = (get('name') || [get('first'), get('last')].filter(Boolean).join(' ')).trim();
    if (!name) continue;
    const url = get('url').trim();
    const email = get('email').trim();
    const key = (url || email || name).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    people.push({
      name: name.slice(0, 120),
      company: get('company').slice(0, 120),
      title: get('title').slice(0, 160),
      url: url ? url.slice(0, 400) : email ? `mailto:${email.slice(0, 200)}` : '',
      route: url ? routeOf(url) : email ? 'email' : 'web',
      how: 'In your LinkedIn connections',
      source: 'import',
    });
    if (people.length >= MAX_NETWORK) break;
  }
  return people;
}

/** Which network an address belongs to. Pure. */
export function routeOf(url: string): BoosterRoute {
  const u = url.toLowerCase();
  if (u.startsWith('mailto:')) return 'email';
  if (u.includes('linkedin.com')) return 'linkedin';
  if (u.includes('instagram.com')) return 'instagram';
  if (u.includes('facebook.com') || u.includes('fb.com')) return 'facebook';
  if (u.includes('twitter.com') || /(^|\/\/)(www\.)?x\.com\//.test(u)) return 'x';
  if (u.includes('wa.me') || u.includes('whatsapp.com')) return 'whatsapp';
  return 'web';
}

// ── matching the ask against the network ────────────────────────────────────

/** Words too common to carry a match: "the google company" must not hit on "company". */
const STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'at', 'in', 'for', 'to', 'with', 'on', 'by', 'from',
  'ltd', 'limited', 'pvt', 'private', 'inc', 'llc', 'co', 'company', 'corp', 'corporation',
  'group', 'holdings', 'solutions', 'services', 'technologies', 'technology', 'tech',
  'senior', 'junior', 'lead', 'head', 'chief', 'officer', 'manager', 'executive', 'assistant',
]);

/** The words worth matching on, lowercased, stop words and noise dropped. Pure. */
export function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9+#.]{2,}/g) ?? []).filter((w) => !STOP.has(w));
}

const hasWord = (haystack: string, word: string): boolean =>
  new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(haystack);

/**
 * How well one person answers the ask, 0 upwards. Pure, and deliberately dull:
 * the model never gets to decide who is in the network, so this is the only
 * thing standing between the page and a plausible stranger.
 *
 * The company is weighted far above everything else because it is the thing the
 * owner actually asked for — "someone at Google" is a question about Google,
 * and a Google-shaped title at another firm is not an answer.
 */
export function scorePerson(p: BoosterPerson, ask: Ask): number {
  const where = `${p.company} ${p.title} ${p.how}`;
  const company = words(ask.company);
  let score = 0;

  if (company.length) {
    const hits = company.filter((w) => hasWord(where, w)).length;
    if (hits === company.length) score += 50;
    else if (hits) score += 26;
  }
  score += Math.min(36, ask.roles.flatMap(words).filter((w) => hasWord(p.title, w)).length * 12);
  score += Math.min(24, ask.keywords.flatMap(words).filter((w) => hasWord(where, w)).length * 6);
  if (ask.place && words(ask.place).some((w) => hasWord(where, w))) score += 8;
  // Only once a person answers the ask at all: how well you know them decides
  // between two people who both fit, and can never put a stranger on the page.
  if (score > 0) score += closeness(p);
  return score;
}

/**
 * How well the owner actually knows this person, 0–30. Pure.
 *
 * Match alone answers "who fits the ask". It does not answer the question the
 * owner is really asking, which is "who do I ask *first*" — and between two
 * people who both fit, the one you have exchanged forty emails with this month
 * is worth more than a name you connected with in 2019 and never spoke to.
 * This is the only part of the ranking that is about the relationship rather
 * than the job, and it is why Booster can put the warmest door first instead of
 * merely labelling one.
 *
 * Two halves, because both matter and neither is enough:
 *
 *  - **how often** (0–18), on a log scale: the step from one exchange to five
 *    says far more than the step from forty to fifty, and a linear count would
 *    let one mailing list outrank every real friendship.
 *  - **how recently** (0–12), decaying over two years: somebody you spoke to
 *    last week will reply; somebody you last spoke to in 2022 is a cold
 *    approach wearing a warm label.
 *
 * A row with neither number — every row of a LinkedIn export — scores 0 and is
 * ranked on the job alone. That is deliberate: the export genuinely does not
 * say how well you know anybody, and inventing a number for it would be the
 * one lie this whole feature exists to avoid.
 */
export function closeness(p: Pick<BoosterPerson, 'talks' | 'lastAtMs'>, nowMs = Date.now()): number {
  const talks = typeof p.talks === 'number' && p.talks > 0 ? p.talks : 0;
  const often = talks ? Math.min(18, Math.round(Math.log2(talks + 1) * 5)) : 0;
  const ageMs = typeof p.lastAtMs === 'number' && p.lastAtMs > 0 ? Math.max(0, nowMs - p.lastAtMs) : null;
  const TWO_YEARS = 730 * 86_400_000;
  const recent = ageMs === null ? 0 : Math.round(12 * Math.max(0, 1 - ageMs / TWO_YEARS));
  return often + recent;
}

/** "You have exchanged 14 messages, the last in March 2026." Pure, and only ever true. */
export function knownFor(p: Pick<BoosterPerson, 'talks' | 'lastAtMs'>): string {
  if (!p.talks) return '';
  const when =
    typeof p.lastAtMs === 'number' && p.lastAtMs > 0
      ? `, the last in ${new Date(p.lastAtMs).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}`
      : '';
  return `${p.talks} ${p.talks === 1 ? 'message' : 'messages'} between you${when}`;
}

/**
 * The nearest person the owner actually knows, for an ask their network cannot
 * answer outright. Scored on everything except the company, because by
 * definition nobody matched the company — what is left is the same field, the
 * same kind of job, the same city, which is exactly what makes somebody worth
 * asking "who do you know there?". Pure.
 */
export function nearest(network: BoosterPerson[], ask: Ask): BoosterPerson | null {
  const adjacent: Ask = { ...ask, company: '' };
  let best: BoosterPerson | null = null;
  let bestScore = 0;
  for (const p of network) {
    if (!p.url) continue;
    const score = scorePerson(p, adjacent);
    if (score > bestScore) {
      best = p;
      bestScore = score;
    }
  }
  return bestScore >= 12 ? best : null;
}

// ── the people this desk already talks to ───────────────────────────────────

/** Contacts with a live channel: everyone the closer has a conversation with. */
async function deskContacts(): Promise<BoosterPerson[]> {
  const snap = await sdb.collection('salesChats').limit(500).get();
  return snap.docs
    .map(
      (d) =>
        d.data() as {
          waId?: string;
          name?: string | null;
          source?: string;
          summary?: string;
          wants?: string;
          blocked?: boolean;
          messages?: unknown[];
          lastInboundAtMs?: number | null;
        },
    )
    .filter((c) => c.name && !c.blocked)
    .map((c) => ({
      name: String(c.name).slice(0, 120),
      company: '',
      title: String(c.wants ?? '').slice(0, 160),
      url: c.source === 'whatsapp' && c.waId ? `https://wa.me/${String(c.waId).replace(/\D/g, '')}` : '',
      route: (c.source === 'instagram' || c.source === 'facebook' ? c.source : 'whatsapp') as BoosterRoute,
      how: `You have spoken to them on ${c.source === 'instagram' ? 'Instagram' : c.source === 'facebook' ? 'Facebook' : 'WhatsApp'}${c.summary ? ` — ${String(c.summary).slice(0, 120)}` : ''}`,
      source: 'desk' as const,
      talks: Array.isArray(c.messages) ? c.messages.length : undefined,
      lastAtMs: typeof c.lastInboundAtMs === 'number' ? c.lastInboundAtMs : undefined,
    }));
}

/**
 * The people the owner's own mailbox says they know — **headers only**.
 *
 * This is the source that makes Booster worth opening on day one. An imported
 * LinkedIn export is a list of names with no weight to them; a mailbox is the
 * record of who the owner actually deals with, how often, and how recently, and
 * that is the difference between "here are eight people who match" and "ask
 * this one, you spoke last week".
 *
 * `readContacts` never downloads a message body (see its own comment). What
 * lands here is an address, a display name, a count and a date.
 *
 * Nothing if no mailbox is connected, which is also the state of every account
 * today — so this path is written to be skipped silently rather than to fail.
 */
async function mailContacts(): Promise<BoosterPerson[]> {
  const s = await getSales();
  if (s.mode !== 'mailbox' || !s.smtp) return [];
  const pass = await mailboxPassword();
  if (!pass) return [];
  const read = readContacts({
    host: s.imapHost || imapHostFor(s.smtp.host),
    user: s.smtp.user,
    pass,
    own: [s.smtp.user, s.smtp.from],
    // Two years: far enough back to hold a working relationship, near enough
    // that the walk is bounded on a mailbox nobody has ever tidied.
    sinceMs: Date.now() - 730 * 86_400_000,
    max: 1500,
  });
  // A mailbox that stops answering mid-fetch must not spend the search's whole
  // budget: IMAP has no deadline of its own, and the two model calls still have
  // to happen afterwards. Ninety seconds is far more than a bounded walk needs.
  const rows = await Promise.race([
    read,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('the mailbox took too long')), 90_000)),
  ]);
  return rows.map((c) => ({
    name: c.name || c.email.split('@')[0],
    // Read from the domain, so "someone at Google" can match ali@google.com.
    company: companyFromEmail(c.email),
    title: '',
    url: `mailto:${c.email}`,
    route: 'email' as BoosterRoute,
    how: `You email them — ${knownFor(c)}`,
    source: 'mail' as const,
    talks: c.talks,
    lastAtMs: c.lastAtMs,
  }));
}

/**
 * The people who keep turning up under the owner's own posts.
 *
 * Not strangers and not customers: an audience member who has commented eleven
 * times is somebody who already knows the business, and for a surprising number
 * of asks they are the warmest door in the building. Counted per person so the
 * eleven-time commenter outranks the one-time one, which is the same closeness
 * rule as everywhere else.
 */
async function audienceContacts(): Promise<BoosterPerson[]> {
  const snap = await sdb.collection('socialComments').limit(1000).get();
  const found = new Map<string, BoosterPerson>();
  for (const doc of snap.docs) {
    const c = doc.data() as { authorName?: string; platform?: string; permalink?: string | null; createdAtMs?: number };
    const name = String(c.authorName ?? '').trim().slice(0, 120);
    if (!name) continue;
    const key = `${c.platform}:${name.toLowerCase()}`;
    const had = found.get(key);
    const atMs = typeof c.createdAtMs === 'number' ? c.createdAtMs : 0;
    found.set(key, {
      name,
      company: '',
      title: '',
      url: had?.url || c.permalink || '',
      route: (c.platform === 'instagram' || c.platform === 'facebook' || c.platform === 'x' ? c.platform : 'web') as BoosterRoute,
      how: '',
      source: 'audience' as const,
      talks: (had?.talks ?? 0) + 1,
      lastAtMs: Math.max(had?.lastAtMs ?? 0, atMs),
    });
  }
  return [...found.values()].map((p) => ({
    ...p,
    how: `They comment on your posts — ${knownFor(p)}`,
  }));
}

/**
 * The whole network, from every place this desk honestly has one.
 *
 * Four sources, and the point of having four is that the owner does not have to
 * assemble their network by hand: the import is the only one they do any work
 * for. Each is independently optional and each failure is swallowed, because a
 * mailbox that will not answer must not take the search down with it.
 */
async function loadNetwork(): Promise<BoosterPerson[]> {
  const [imported, desk, mail, audience] = await Promise.all([
    peopleRef().limit(MAX_NETWORK).get(),
    deskContacts().catch(() => [] as BoosterPerson[]),
    mailContacts().catch((e: unknown) => {
      logger.warn('booster: the mailbox could not be read; the rest of the network still answers', {
        error: e instanceof Error ? e.message : String(e),
      });
      return [] as BoosterPerson[];
    }),
    audienceContacts().catch(() => [] as BoosterPerson[]),
  ]);
  return [...imported.docs.map((d) => d.data() as BoosterPerson), ...desk, ...mail, ...audience];
}

// ── the two model calls ─────────────────────────────────────────────────────

const str = (v: unknown, len: number): string => (typeof v === 'string' ? v.trim().slice(0, len) : '');
const strList = (v: unknown, max: number, len: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, len)).filter(Boolean).slice(0, max) : [];

/** A real public profile and not a guess at one. Pure. */
export function believableProfile(url: string): boolean {
  if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\/\S+$/i.test(url)) return false;
  // A profile the owner can actually open on one of the networks Booster routes to,
  // or a page on the organisation's own site. Anything else is a search result, not a door.
  return routeOf(url) !== 'web' || /\/(team|about|people|leadership|staff|contact)/i.test(url);
}

/**
 * Read the ask, and — in the same grounded call, because a second search is a
 * second bill — name real public people at whatever it is asking about.
 */
async function readAsk(ask: string, model: string): Promise<{ parsed: Ask; strangers: BoosterPerson[] }> {
  const { data } = await generateJson<Record<string, unknown>>({
    model,
    what: 'The Booster search',
    grounded: true,
    system: [
      `You are Vexa Booster, working for ${brandName()} in ${marketName()}. Somebody has told you what they want to achieve, and your job is to work out who the right human to approach is.`,
      brandBlock(),
      `Do two things.

First, read the ask into its parts. Be literal: if they name an organisation, that is the company; do not substitute a similar one.

Second, use Google Search to find real, named, publicly listed people who could help with this — the people whose actual job is the thing being asked for (a recruiter or a hiring lead for a job ask, a head of partnerships for a partnership, a buyer for a supplier ask). Only a person a page you actually read named, with an address from that page. Never guess a profile address and never invent a person: leave the list short or empty instead. An empty list is a usable answer; a plausible-sounding name is not.

Reply with one JSON object and nothing else:
{
  "goal": "the outcome they want, one short line",
  "company": "the organisation named or clearly implied, or an empty string",
  "roles": ["job titles worth looking for, 1-5"],
  "keywords": ["the field, product or skill this is about, 2-6"],
  "place": "the city or country if the ask has one, else an empty string",
  "people": [{ "name": "", "title": "", "company": "", "url": "https://…", "why": "the one reason this person can help" }]
}`,
    ].join('\n\n'),
    prompt: `The ask, in their own words:\n\n${ask}\n\nSearch first, then answer.`,
  });

  const parsed: Ask = {
    goal: str(data.goal, 200) || ask.slice(0, 200),
    company: str(data.company, 120),
    roles: strList(data.roles, 5, 80),
    keywords: strList(data.keywords, 6, 60),
    place: str(data.place, 80),
  };

  const strangers = (Array.isArray(data.people) ? data.people : [])
    .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
    .map((x) => ({
      name: str(x.name, 120),
      company: str(x.company, 120),
      title: str(x.title, 160),
      url: str(x.url, 400),
      route: routeOf(str(x.url, 400)),
      how: str(x.why, 240),
      source: 'web' as const,
    }))
    .filter((p) => p.name && believableProfile(p.url))
    .slice(0, MAX_HITS);

  return { parsed, strangers };
}

/** Write the first message to each person, in one call. */
async function writeOpeners(
  rows: { person: BoosterPerson; warmth: 'yours' | 'web'; through: BoosterPerson | null }[],
  ask: Ask,
  raw: string,
  model: string,
): Promise<string[]> {
  const urdu = looksRomanUrdu(raw);
  const { data } = await generateJson<Record<string, unknown>>({
    model,
    what: 'The Booster openers',
    system: [
      `You write the first message to a stranger or a half-forgotten contact, on behalf of ${brandName()}'s owner. One message per person, in order.`,
      brandBlock(),
      `Rules, all of them non-negotiable:
- Short. Three sentences at the very most. A long first message is not read.
- Say who is writing, what is wanted, and make one small, easy ask. Never ask for a job outright; ask for the thing a busy person can say yes to in ten seconds.
- Use only what you are told about the person. Never claim a shared friend, a shared school or a past meeting unless the line about them says so.
- No flattery, no "I hope this finds you well", no emoji.
${urdu ? '- Write in Roman Urdu, the way the owner wrote their ask. Keep it natural, not translated.' : '- Write in plain English.'}
- Where the person is reached through somebody else, write the message to THAT person, asking who they know.

Reply with one JSON object and nothing else: { "openers": ["one message per person, same order"] }`,
    ].join('\n\n'),
    prompt: [
      `What the owner wants: ${ask.goal}`,
      '',
      'The people, in order:',
      ...rows.map((r, i) =>
        r.through
          ? `${i + 1}. Write to ${r.through.name}${r.through.title ? `, ${r.through.title}` : ''}${r.through.company ? ` at ${r.through.company}` : ''} — ${r.through.how}. Ask them who they know at ${r.person.company || 'the place in the ask'}; the person the owner is trying to reach is ${r.person.name}${r.person.title ? `, ${r.person.title}` : ''}.`
          : `${i + 1}. Write to ${r.person.name}${r.person.title ? `, ${r.person.title}` : ''}${r.person.company ? ` at ${r.person.company}` : ''}. ${r.warmth === 'yours' ? r.person.how : 'The owner does not know them.'}`,
      ),
    ].join('\n'),
  });
  return strList(data.openers, rows.length, 600);
}

// ── the callables ───────────────────────────────────────────────────────────

/**
 * Drop a LinkedIn export (or any contacts CSV) in. Replaces what was there:
 * an export is a snapshot of a network, not an addition to one, and merging two
 * snapshots leaves people who have since changed job listed at both.
 */
export const boosterImportNetwork = deskCall('any', { timeoutSeconds: 300, memory: '512MiB' }, async (req) => {
  const ctx = requireAuth(req);
  await rateLimit(ctx.uid, 'boosterImport', 10, 3600);
  const parsed = z.object({ csv: z.string().min(20).max(8_000_000) }).safeParse(req.data);
  if (!parsed.success) throw new HttpsError('invalid-argument', 'Send the contents of the CSV file.');

  const people = parseConnections(parsed.data.csv);
  if (!people.length) {
    throw new HttpsError(
      'invalid-argument',
      'That file has no contacts in it. On LinkedIn: Settings → Data privacy → Get a copy of your data → Connections, then upload the Connections.csv it emails you.',
    );
  }

  // Replace, in batches of 400 — Firestore takes 500 writes a batch and deletes count.
  const old = await peopleRef().limit(MAX_NETWORK).get();
  const chunks: (() => Promise<unknown>)[] = [];
  for (let i = 0; i < old.docs.length; i += 400) {
    const slice = old.docs.slice(i, i + 400);
    chunks.push(() => {
      const batch = db.batch();
      for (const d of slice) batch.delete(d.ref);
      return batch.commit();
    });
  }
  for (let i = 0; i < people.length; i += 400) {
    const slice = people.slice(i, i + 400);
    chunks.push(() => {
      const batch = db.batch();
      for (const p of slice) batch.set(peopleRef().doc(), p);
      return batch.commit();
    });
  }
  for (const run of chunks) await run();

  await sdb.doc('boosterNetwork/state').set(
    { people: people.length, importedAtMs: Date.now(), importedBy: ctx.uid, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  logger.info('booster: network imported', { people: people.length });
  return { ok: true, people: people.length };
});

/** Forget the imported network. Their own data, their own delete button. */
export const boosterForgetNetwork = deskCall('any', { timeoutSeconds: 300 }, async (req) => {
  requireAuth(req);
  const snap = await peopleRef().limit(MAX_NETWORK).get();
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    for (const d of snap.docs.slice(i, i + 400)) batch.delete(d.ref);
    await batch.commit();
  }
  await sdb.doc('boosterNetwork/state').set({ people: 0, importedAtMs: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true, removed: snap.size };
});

/** One search: the ask in, a short list of real people and what to say out. */
export const boosterSearch = deskCall('any', { asks: 0.03, timeoutSeconds: 540, memory: '512MiB' }, async (req) => {
  const ctx = requireAuth(req);
  // Two model calls a search, one of them a grounded search: ten an hour is a day's real use and not a runaway tab.
  await rateLimit(ctx.uid, 'boosterSearch', 10, 3600);
  const input = z.object({ ask: z.string().trim().min(8).max(600) }).safeParse(req.data);
  if (!input.success) {
    throw new HttpsError('invalid-argument', 'Say in a sentence what you want — "get me an internship at Google", "I need a packaging supplier in Lahore".');
  }
  const raw = input.data.ask;

  const { textModel } = await getSocialSettings();
  const [network, read] = await Promise.all([loadNetwork(), readAsk(raw, textModel)]);
  const { parsed, strangers } = read;

  const mine = network
    .map((person) => ({ person, score: scorePerson(person, parsed) }))
    .filter((r) => r.score >= MATCH_FLOOR && r.person.url)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_HITS);

  // The nearest door is only worth naming when the network could not answer the ask itself.
  const door = mine.length ? null : nearest(network, parsed);
  const rows: { person: BoosterPerson; warmth: 'yours' | 'web'; through: BoosterPerson | null }[] = [
    ...mine.map((r) => ({ person: r.person, warmth: 'yours' as const, through: null })),
    ...strangers.slice(0, Math.max(0, MAX_HITS - mine.length)).map((person) => ({ person, warmth: 'web' as const, through: door })),
  ];

  let openers: string[] = [];
  if (rows.length) {
    try {
      openers = await writeOpeners(rows, parsed, raw, textModel);
    } catch (e) {
      // A failed opener costs the row its draft message, not the row: the name
      // and the address are the part that took the search, and they are right.
      logger.warn('booster: the openers could not be written', { error: (e as Error).message.slice(0, 300) });
    }
  }

  const hits: BoosterHit[] = rows.map((r, i) => ({
    person: r.person,
    warmth: r.warmth,
    why: r.warmth === 'yours' ? r.person.how : r.person.how || `Publicly listed at ${r.person.company || 'the organisation'}`,
    opener: openers[i] ?? '',
    through: r.through
      ? { name: r.through.name, company: r.through.company, title: r.through.title, url: r.through.url, route: r.through.route }
      : null,
  }));

  const doc = await searchesRef().add({
    ask: raw,
    goal: parsed.goal,
    company: parsed.company,
    place: parsed.place,
    networkSize: network.length,
    hits,
    atMs: Date.now(),
    by: ctx.uid,
    createdAt: FieldValue.serverTimestamp(),
  });
  return { ok: true, id: doc.id };
});
