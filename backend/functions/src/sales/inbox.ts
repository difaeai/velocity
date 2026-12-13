/**
 * Closing the loop: reading the replies, so the agent can follow up safely and
 * answer the people who wrote back.
 *
 * The sales agent used to write once and stop, on purpose: without reading the
 * inbox there was no safe way to stop a follow-up to someone who had already
 * answered — and a follow-up to a person who said no is how a domain gets
 * blacklisted. Reading the inbox changes that, and only that, so the rules are:
 *
 * - a reply is matched to its lead by the thread first, then the address, then
 *   the company's own domain (never a free-mail one) — and that lead gets
 *   nothing automatic again;
 * - follow-ups (two at most, three and seven days on, in the same thread) go
 *   only in a pass whose inbox read succeeded, so a reply is always seen first;
 * - the answer to a reply is drafted, never sent unread.
 *
 * The mailbox is the one the owner connected for sending — same user, same app
 * password — over IMAP on the matching host. Written from RFC 3501 and
 * imapflow's documentation; not yet run against a live mailbox.
 */
import { ImapFlow, type FetchMessageObject, type MessageStructureObject } from 'imapflow';
import type { Readable } from 'node:stream';

import { textOf } from './site';

/** Addresses anybody can have: a reply from one proves nothing about a company. */
const FREE_MAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'yandex.com',
  'gmx.com',
  'mail.com',
]);

/**
 * The organisation an address belongs to, or '' when it belongs to nobody. Pure.
 *
 * The domain is the only company signal an address carries, and on a free-mail
 * address it carries none — so `ali@google.com` is worth reading as Google and
 * `ali@gmail.com` is worth reading as nothing at all. The public suffix is
 * dropped ('khanco.pk' → 'khanco') because the ask names a company, not a
 * domain. This is a reading of the address, never a claim of employment: it is
 * used for matching and is not shown as a job.
 */
export function companyFromEmail(email: string): string {
  const domain = email.trim().toLowerCase().split('@')[1] ?? '';
  if (!domain || FREE_MAIL.has(domain)) return '';
  const labels = domain.split('.').filter(Boolean);
  // Drop the suffix, and a second label for the two-part ones ('co.uk', 'com.pk').
  const keep = labels.length > 2 && labels[labels.length - 2].length <= 3 ? labels.length - 2 : labels.length - 1;
  return labels.slice(0, keep).join(' ').slice(0, 80);
}

/** The IMAP server that goes with an SMTP server, for the mailboxes people actually use. Pure. */
export function imapHostFor(smtpHost: string): string {
  const h = smtpHost.trim().toLowerCase();
  if (h === 'smtp.office365.com' || h === 'smtp-mail.outlook.com') return 'outlook.office365.com';
  if (/^smtp[.-]/.test(h)) return h.replace(/^smtp[.-]/, 'imap.');
  if (h.startsWith('mail.')) return h; // mail.example.com usually serves both
  return `imap.${h}`;
}

/** What they wrote, without the quoted thread hanging under it. Pure. */
export function freshText(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*>/.test(line)) continue;
    // Gmail and Apple Mail: "On <date>, <name> wrote:" — often wrapped onto two lines.
    if (/^\s*On\s/i.test(line) && (/wrote:\s*$/i.test(line) || /wrote:\s*$/i.test(lines[i + 1] ?? ''))) break;
    if (/^\s*-{2,}\s*Original Message\s*-{2,}/i.test(line)) break;
    // Outlook: a "From:" line followed closely by "Sent:" or "Date:".
    if (/^\s*From:\s/i.test(line) && lines.slice(i + 1, i + 4).some((l) => /^\s*(Sent|Date):\s/i.test(l))) break;
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000);
}

/** Where the readable body is: plain text by preference, HTML when that is all there is. Pure. */
export function textPart(node: MessageStructureObject | undefined): { part: string; html: boolean } | null {
  const find = (n: MessageStructureObject, type: string): string | null => {
    if (n.childNodes?.length) {
      for (const child of n.childNodes) {
        const hit = find(child, type);
        if (hit) return hit;
      }
      return null;
    }
    if (n.disposition === 'attachment') return null;
    // A message that is not multipart keeps its body in part 1.
    return n.type === type ? (n.part ?? '1') : null;
  };
  if (!node) return null;
  const plain = find(node, 'text/plain');
  if (plain) return { part: plain, html: false };
  const html = find(node, 'text/html');
  return html ? { part: html, html: true } : null;
}

export interface LeadRef {
  id: string;
  email: string;
  /** Message-IDs of everything we sent them, first email and follow-ups. */
  threadIds: string[];
}

/** Which lead a message answers: by the thread first, then the address, then the company's own domain. Pure. */
export function matchLead(msg: { from: string; inReplyTo: string }, leads: LeadRef[]): LeadRef | null {
  const from = msg.from.toLowerCase();
  if (msg.inReplyTo) {
    const thread = leads.find((l) => l.threadIds.some((t) => t && msg.inReplyTo.includes(t)));
    if (thread) return thread;
  }
  const exact = leads.find((l) => l.email.toLowerCase() === from);
  if (exact) return exact;
  const domain = from.split('@')[1] ?? '';
  if (!domain || FREE_MAIL.has(domain)) return null;
  return leads.find((l) => l.email.toLowerCase().split('@')[1] === domain) ?? null;
}

/**
 * Whether a lead that has not answered is due a follow-up, and which: the
 * first three days after the email, the second four days after that, and
 * never a third. Only ones we sent ourselves (`messageId`), because a follow-up
 * has to sit in the thread it follows. Pure.
 */
export function followUpDue(
  lead: { status: string; messageId?: string | null; followUps?: number; lastSentAtMs?: number | null; sentAtMs?: number | null },
  nowMs: number,
): 1 | 2 | null {
  if (lead.status !== 'sent' || !lead.messageId) return null;
  const n = lead.followUps ?? 0;
  if (n >= 2) return null;
  const last = lead.lastSentAtMs ?? lead.sentAtMs ?? null;
  if (!last) return null;
  return nowMs - last >= (n === 0 ? 3 : 4) * 86_400_000 ? ((n + 1) as 1 | 2) : null;
}

async function streamText(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

export interface InboxReply {
  leadId: string;
  from: string;
  messageId: string;
  atMs: number;
  text: string;
}

/** A message a person wrote to the business — not a lead's reply, not a newsletter. */
export interface InboxMail {
  from: string;
  name: string;
  subject: string;
  messageId: string;
  atMs: number;
  text: string;
}

/**
 * Whether a message was written by a person to this mailbox: not our own, not a
 * no-reply or system address, and not bulk mail (list headers, Precedence,
 * Auto-Submitted). `headers` is the raw header block. Pure.
 */
export function fromPerson(p: { from: string; own: string[]; headers: string }): boolean {
  const from = p.from.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(from) || p.own.some((o) => o.trim().toLowerCase() === from)) return false;
  const local = from.split('@')[0];
  if (/no-?reply|do-?not-?reply|^(mailer-daemon|postmaster|bounces?|notifications?|alerts?|newsletters?|news|marketing|updates?|digest|automated|system)([+._-]|$)/.test(local)) {
    return false;
  }
  return !/^(list-id|list-unsubscribe):|^precedence:\s*(bulk|list|junk)|^auto-submitted:[ \t]*(?!no\b)\S/m.test(p.headers.toLowerCase());
}

/**
 * The replies to our leads that arrived since `sinceMs` — and, only when `mail`
 * is passed (the owner turned the inbox agent on), what people wrote after
 * `mail.afterMs` that is not known yet, at most `mail.max`, oldest first.
 * Without `mail` only messages from a lead are opened at all; everything else
 * in the owner's inbox is left unread — not downloaded, not flagged, not moved.
 * The mailbox is opened read-only either way. `cursorMs` is the arrival time
 * of the last message taken when `max` cut the list short, so the next pass
 * starts there; null when everything new was taken.
 */
export async function readReplies(params: {
  host: string;
  user: string;
  pass: string;
  sinceMs: number;
  leads: LeadRef[];
  mail?: { own: string[]; afterMs: number; max: number; known: (messageId: string) => Promise<boolean> };
}): Promise<{ replies: InboxReply[]; mail: InboxMail[]; cursorMs: number | null }> {
  const client = new ImapFlow({
    host: params.host,
    port: 993,
    secure: true,
    auth: { user: params.user, pass: params.pass },
    logger: false,
  });
  await client.connect();
  const replies: InboxReply[] = [];
  const mail: InboxMail[] = [];
  let cursorMs: number | null = null;
  try {
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    try {
      const body = async (msg: FetchMessageObject): Promise<string> => {
        const where = textPart(msg.bodyStructure);
        if (!where) return '';
        const file = await client.download(String(msg.uid), where.part, { uid: true, maxBytes: 64_000 });
        const raw = file.content ? await streamText(file.content) : '';
        return where.html ? textOf(raw) : raw;
      };
      // The whole list first: imapflow cannot download while a fetch is still streaming.
      const messages = await client.fetchAll(
        { since: new Date(params.sinceMs) },
        {
          envelope: true,
          bodyStructure: true,
          uid: true,
          internalDate: true,
          ...(params.mail ? { headers: ['list-id', 'list-unsubscribe', 'precedence', 'auto-submitted'] } : {}),
        },
      );
      for (const msg of messages.slice(-300)) {
        const env = msg.envelope;
        const from = env?.from?.[0]?.address?.toLowerCase() ?? '';
        const lead = from ? matchLead({ from, inReplyTo: env?.inReplyTo ?? '' }, params.leads) : null;
        if (lead) {
          replies.push({
            leadId: lead.id,
            from,
            messageId: env?.messageId ?? '',
            atMs: env?.date ? new Date(env.date).getTime() : Date.now(),
            text: freshText(await body(msg)) || '(no text — open it in your inbox)',
          });
          continue;
        }
        const m = params.mail;
        if (!m || cursorMs !== null) continue;
        // A contact form sends from the site with the customer in Reply-To: answer them, not the form.
        const who = env?.replyTo?.[0] ?? env?.from?.[0];
        const atMs = msg.internalDate ? new Date(msg.internalDate).getTime() : 0;
        const messageId = env?.messageId ?? '';
        if (!who?.address || !messageId || atMs <= m.afterMs) continue;
        if (!fromPerson({ from: who.address, own: m.own, headers: msg.headers?.toString('utf8') ?? '' })) continue;
        if (await m.known(messageId)) continue;
        mail.push({
          from: who.address.toLowerCase(),
          name: (who.name ?? '').slice(0, 80),
          subject: (env?.subject ?? '').slice(0, 200),
          messageId,
          atMs,
          text: freshText(await body(msg)) || '(no text — open it in your inbox)',
        });
        if (mail.length >= m.max) cursorMs = atMs;
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
  return { replies, mail, cursorMs };
}

/** One person this mailbox has actually corresponded with, counted from envelopes alone. */
export interface MailContact {
  email: string;
  name: string;
  /** Messages that passed between you — the "how well do you know them" signal. */
  talks: number;
  /** The most recent of those messages. */
  lastAtMs: number;
}

/** A correspondent, folded into the tally. Pure, so the counting is tested without a mailbox. */
export function foldContact(
  into: Map<string, MailContact>,
  who: { address?: string | null; name?: string | null },
  atMs: number,
  own: string[],
): void {
  const email = (who.address ?? '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email)) return;
  if (own.some((o) => o.trim().toLowerCase() === email)) return;
  const had = into.get(email);
  into.set(email, {
    email,
    // The first name seen wins, unless we had none: a display name changes between clients.
    name: (had?.name || (who.name ?? '').trim()).slice(0, 80),
    talks: (had?.talks ?? 0) + 1,
    lastAtMs: Math.max(had?.lastAtMs ?? 0, atMs),
  });
}

/**
 * Who this mailbox talks to, how often, and when last — **from envelopes only**.
 *
 * This is Booster's second source of real people, and the reason it reads
 * headers and nothing else: the address, the display name and the date are what
 * answer "who do you know, and how well". A message body would answer nothing
 * extra and would put the owner's correspondence on our servers, so no body is
 * downloaded here — there is no `client.download` call in this function, and
 * that absence is the whole promise.
 *
 * Both directions count. The inbox says who writes to you; the Sent folder says
 * who you write to, which is the stronger signal of the two and the one a
 * contact list usually misses. The Sent folder is found by its IMAP special-use
 * flag because its name is different on every provider ("Sent", "Sent Items",
 * "[Gmail]/Sent Mail"); when the server does not flag one, the inbox alone is
 * used rather than guessing at folder names.
 *
 * Bulk mail is excluded by the same `fromPerson` test the agent uses, or a
 * network fills up with newsletters that nobody can be introduced to.
 */
export async function readContacts(params: {
  host: string;
  user: string;
  pass: string;
  /** This mailbox's own addresses, which are never contacts. */
  own: string[];
  sinceMs: number;
  /** Most contacts to return, best known first. */
  max?: number;
}): Promise<MailContact[]> {
  const client = new ImapFlow({
    host: params.host,
    port: 993,
    secure: true,
    auth: { user: params.user, pass: params.pass },
    logger: false,
  });
  await client.connect();
  const found = new Map<string, MailContact>();
  try {
    const sent = (await client.list()).find((m) => m.specialUse === '\\Sent')?.path ?? null;
    for (const box of ['INBOX', ...(sent ? [sent] : [])]) {
      const lock = await client.getMailboxLock(box, { readOnly: true });
      try {
        const messages = await client.fetchAll(
          { since: new Date(params.sinceMs) },
          { envelope: true, internalDate: true, headers: ['list-id', 'list-unsubscribe', 'precedence', 'auto-submitted'] },
        );
        // Newest first, so a mailbox too big to walk gives up its most recent correspondence.
        for (const msg of messages.slice(-4000)) {
          const atMs = msg.internalDate ? new Date(msg.internalDate).getTime() : 0;
          if (!atMs) continue;
          const headers = msg.headers?.toString('utf8') ?? '';
          if (box === 'INBOX') {
            const who = msg.envelope?.replyTo?.[0] ?? msg.envelope?.from?.[0];
            if (!who?.address) continue;
            if (!fromPerson({ from: who.address, own: params.own, headers })) continue;
            foldContact(found, who, atMs, params.own);
          } else {
            // Our own outbound: the people we chose to write to, up to a handful
            // per message so one mass mail does not look like ten friendships.
            for (const who of (msg.envelope?.to ?? []).slice(0, 5)) foldContact(found, who, atMs, params.own);
          }
        }
      } finally {
        lock.release();
      }
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
  return [...found.values()].sort((a, b) => b.talks - a.talks || b.lastAtMs - a.lastAtMs).slice(0, params.max ?? 1500);
}
