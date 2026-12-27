'use client';

/**
 * Vexa → Vexa Booster.
 *
 * Every other page here pushes outward. This one pulls: the owner names
 * something they want to happen — "get me an internship at Google", "mujhe
 * Lahore mein packaging supplier chahiye" — and gets back the humans who can
 * move it, where to find each one, and the first message already written.
 *
 * **One box.** The ask, the examples and the network all live in the same card,
 * because the owner's standing instruction on this console is one box rather
 * than three, and because a search box with a separate "first, import your
 * contacts" panel above it is a form, not a question.
 *
 * **Two kinds of row, and the difference is the whole point.** A row marked
 * *In your network* is somebody the owner already has a door to — it came out of
 * their own LinkedIn export or out of a conversation this desk has had. A row
 * marked *Found on the web* is a stranger whose job is the thing being asked
 * for; the page says so on the card, in those words, and where the network
 * holds somebody adjacent it names that person as the door to knock on first.
 * Nothing on this page claims a friend-of-a-friend chain, because a LinkedIn
 * export is first-degree only and inventing the second hop is the one thing
 * that would make every name here worthless.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';

import { db } from '@/lib/firebase';
import { useWorkspace } from '@/lib/workspace';
import { colors } from '@/lib/config';
import { boosterApi, type BoosterHit, type BoosterNetworkDoc, type BoosterRoute, type BoosterSearchDoc } from '@/lib/api';
import { Button, Card, glass } from '@/components/ui';
import { FX_CSS } from '@/components/social/fx';
import { EmptyState, SkeletonRows } from '@/components/states';

/** The asks that show what this is for. Pressing one fills the box. */
const EXAMPLES = [
  'Get me an internship at Google',
  'Who can introduce me to someone at Careem?',
  'I need a packaging supplier in Lahore',
  'Mujhe apne brand ke liye ek investor chahiye',
  'Find me a wedding photographer in Islamabad',
];

/** What the button on a row says, and whether it opens a chat or a profile. */
const ROUTE: Record<BoosterRoute, { open: string; brand: string }> = {
  linkedin: { open: 'Open LinkedIn profile', brand: '#0a66c2' },
  instagram: { open: 'Open Instagram profile', brand: '#c13584' },
  facebook: { open: 'Open Facebook profile', brand: '#1877f2' },
  x: { open: 'Open X profile', brand: '#111' },
  whatsapp: { open: 'Message on WhatsApp', brand: '#25d366' },
  email: { open: 'Write an email', brand: '#6f7a72' },
  web: { open: 'Open the page', brand: '#6f7a72' },
};

export default function BoosterPage() {
  const { path } = useWorkspace();
  const [ask, setAsk] = useState('');
  const [searches, setSearches] = useState<(BoosterSearchDoc & { id: string })[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [network, setNetwork] = useState<BoosterNetworkDoc | null>(null);
  const [busy, setBusy] = useState<'search' | 'import' | 'forget' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, path('boosterSearches')), orderBy('atMs', 'desc'), limit(10)),
        (snap) => {
          const rows = snap.docs.map((d) => ({ ...(d.data() as BoosterSearchDoc), id: d.id }));
          setSearches(rows);
          // The newest search opens itself: after pressing the button, the
          // answer is the only thing the owner is waiting for.
          setOpenId((open) => open ?? rows[0]?.id ?? null);
        },
        (e) => setError(e.message),
      ),
    [path],
  );

  useEffect(
    () =>
      onSnapshot(
        collection(db, path('boosterNetwork')),
        (snap) => setNetwork((snap.docs.find((d) => d.id === 'state')?.data() as BoosterNetworkDoc | undefined) ?? { people: 0, importedAtMs: null }),
        () => setNetwork({ people: 0, importedAtMs: null }),
      ),
    [path],
  );

  const open = useMemo(() => searches?.find((s) => s.id === openId) ?? null, [searches, openId]);

  async function run() {
    const text = ask.trim();
    if (text.length < 8) {
      setError('Say it in a sentence — what do you want to happen, and where?');
      return;
    }
    setBusy('search');
    setError(null);
    setNotice(null);
    try {
      const { id } = await boosterApi.search({ ask: text });
      setOpenId(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The search could not be run.');
    } finally {
      setBusy(null);
    }
  }

  /**
   * The file is read here rather than uploaded: the browser already has it, and
   * a contacts export never needs to exist in our storage to be useful.
   */
  const importFile = useCallback(async (file: File) => {
    setBusy('import');
    setError(null);
    setNotice(null);
    try {
      const csv = await file.text();
      const { people } = await boosterApi.importNetwork({ csv });
      setNotice(`${people.toLocaleString()} connections read. Ask Booster anything now.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That file could not be read.');
    } finally {
      setBusy(null);
    }
  }, []);

  async function forget() {
    if (!window.confirm('Remove your imported connections? Booster will only have the people this desk has spoken to.')) return;
    setBusy('forget');
    setError(null);
    try {
      await boosterApi.forgetNetwork({});
      setNotice('Your connections have been deleted.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove them.');
    } finally {
      setBusy(null);
    }
  }

  async function copy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1600);
    } catch {
      // A browser that refuses the clipboard is not worth an error: the message
      // is on screen and can be selected by hand.
    }
  }

  return (
    <div className="fx">
      <style>{FX_CSS + BOOST_CSS}</style>

      <header className="bo-top fx-rise">
        <span className="bo-orb" aria-hidden />
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 style={{ margin: 0, fontSize: 25, fontWeight: 900, letterSpacing: '-0.02em' }}>Vexa Booster</h1>
          <p style={{ margin: '4px 0 0', color: colors.muted, fontSize: 14, lineHeight: 1.55, maxWidth: 620 }}>
            Say what you want to happen. Booster works out who the right person is, finds the shortest way to them, and
            writes your first message.
          </p>
        </div>
      </header>

      {/* One box: the ask, the examples, and your network. */}
      <Card style={{ ...glass, padding: 18 }}>
        <label htmlFor="bo-ask" className="bo-label">
          What do you want?
        </label>
        <div className="bo-askrow">
          <textarea
            id="bo-ask"
            className="bo-input"
            rows={2}
            maxLength={600}
            placeholder="Get me an internship at Google"
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            onKeyDown={(e) => {
              // Enter searches; Shift+Enter is a new line, as every chat box does.
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void run();
              }
            }}
          />
          <Button onClick={run} disabled={busy !== null}>
            {busy === 'search' ? 'Connecting the dots…' : 'Find my way in'}
          </Button>
        </div>

        <div className="bo-chips">
          {EXAMPLES.map((e) => (
            <button key={e} type="button" className="bo-chip" onClick={() => setAsk(e)}>
              {e}
            </button>
          ))}
        </div>

        <div className="bo-net">
          <div style={{ flex: 1, minWidth: 'min(100%, 220px)' }}>
            <strong style={{ fontSize: 13.5 }}>
              {network === null
                ? 'Your network'
                : network.people
                  ? `Your LinkedIn export: ${network.people.toLocaleString()} connections`
                  : 'Your LinkedIn export is not loaded'}
            </strong>
            <p style={{ margin: '3px 0 0', fontSize: 12.5, color: colors.muted, lineHeight: 1.5 }}>
              {network?.people
                ? 'Upload a newer export any time — it replaces this one.'
                : 'LinkedIn gives nobody else access to your connection list, so you hand it over yourself: Settings → Data privacy → Get a copy of your data → Connections. LinkedIn emails you a Connections.csv; drop it here.'}
            </p>
            {/* The export is the only source the owner does any work for, so the
                other three are spelled out here — otherwise an empty export card
                reads as "Booster has nothing", which is usually untrue. */}
            <p style={{ margin: '7px 0 0', fontSize: 12, color: colors.muted, lineHeight: 1.5 }}>
              Booster also searches, with no upload needed: everyone your desk has messaged, everyone your connected
              mailbox corresponds with (who and when only — never the contents of an email), and the people who keep
              commenting on your posts. It ranks by how well you actually know someone, so the warmest door comes first.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <label className="bo-file">
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  // Cleared so choosing the same file twice still fires.
                  e.target.value = '';
                  if (file) void importFile(file);
                }}
                disabled={busy !== null}
              />
              {busy === 'import' ? 'Reading…' : network?.people ? 'Upload a newer export' : 'Add my connections'}
            </label>
            {network?.people ? (
              <Button variant="ghost" onClick={forget} disabled={busy !== null}>
                {busy === 'forget' ? 'Removing…' : 'Delete'}
              </Button>
            ) : null}
          </div>
        </div>

        {notice ? <p style={{ margin: '12px 0 0', fontSize: 13, color: colors.success }}>{notice}</p> : null}
        {error ? <p style={{ margin: '12px 0 0', fontSize: 13, color: colors.danger }}>{error}</p> : null}
      </Card>

      {/* The answer. */}
      {searches === null ? (
        <div style={{ marginTop: 18 }}>
          <SkeletonRows rows={3} />
        </div>
      ) : !searches.length ? (
        <div style={{ marginTop: 18 }}>
          <EmptyState
            title="Nothing asked yet"
            why="Type what you want in the box above, or press one of the examples. Booster takes a minute: it reads your ask, searches your own connections, then searches the web for the people whose job is the thing you are asking for."
          />
        </div>
      ) : open ? (
        <section style={{ marginTop: 18 }}>
          <div className="bo-answerhead">
            <div style={{ minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 900 }}>{open.goal || open.ask}</h2>
              <p style={{ margin: '3px 0 0', fontSize: 12.5, color: colors.muted }}>
                {open.hits.length
                  ? `${open.hits.length} ${open.hits.length === 1 ? 'person' : 'people'} · ${open.networkSize.toLocaleString()} in your network · ${new Date(open.atMs).toLocaleString()}`
                  : new Date(open.atMs).toLocaleString()}
              </p>
            </div>
            {searches.length > 1 ? (
              <select
                className="bo-pick"
                value={open.id}
                onChange={(e) => setOpenId(e.target.value)}
                aria-label="An earlier search"
              >
                {searches.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.goal || s.ask}
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          {open.hits.length ? (
            <div className="bo-hits">
              {open.hits.map((hit, i) => (
                <HitCard
                  key={`${open.id}.${i}`}
                  hit={hit}
                  copied={copied}
                  onCopy={(text) => void copy(`${open.id}.${i}`, text)}
                  copyKey={`${open.id}.${i}`}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              title="Nobody Booster would put its name to"
              why={
                open.networkSize
                  ? 'Nobody in your network matches this, and the search did not turn up a named person with a real profile. Rather than guess at one, it stopped. Try naming the company or the city, or the job title you actually need — "head of partnerships at Foodpanda" rather than "someone big".'
                  : 'Your network is empty, and the search found no named person with a real profile. Rather than guess at one, it stopped. Add your LinkedIn connections above — that is where most answers come from — then ask again.'
              }
            />
          )}
        </section>
      ) : null}
    </div>
  );
}

/** One person, and the way in. */
function HitCard({
  hit,
  copied,
  copyKey,
  onCopy,
}: {
  hit: BoosterHit;
  copied: string | null;
  copyKey: string;
  onCopy: (text: string) => void;
}) {
  const mine = hit.warmth === 'yours';
  const route = ROUTE[hit.person.route] ?? ROUTE.web;
  // Where there is a door, the message is written to the door, not to the target.
  const writeTo = hit.through ?? hit.person;
  const writeRoute = ROUTE[writeTo.route] ?? ROUTE.web;

  return (
    <Card style={{ ...glass, padding: 16 }}>
      <div className="bo-hithead">
        <div style={{ minWidth: 0, flex: 1 }}>
          <strong style={{ fontSize: 15.5, display: 'block' }}>{hit.person.name}</strong>
          <span style={{ fontSize: 13, color: colors.muted }}>
            {[hit.person.title, hit.person.company].filter(Boolean).join(' · ') || 'No title listed'}
          </span>
        </div>
        <span className={`bo-tag${mine ? ' mine' : ''}`}>{mine ? 'In your network' : 'Found on the web'}</span>
      </div>

      {hit.why ? <p className="bo-why">{hit.why}</p> : null}

      {hit.through ? (
        <p className="bo-door">
          You have no connection there yet. The nearest person you do know is <strong>{hit.through.name}</strong>
          {hit.through.company ? ` at ${hit.through.company}` : ''} — ask them who they know first.
        </p>
      ) : null}

      {hit.opener ? (
        <>
          <span className="bo-label" style={{ marginTop: 12 }}>
            {hit.through ? `What to say to ${hit.through.name.split(' ')[0]}` : 'What to say first'}
          </span>
          <p className="bo-opener">{hit.opener}</p>
        </>
      ) : null}

      <div className="bo-acts">
        {writeTo.url ? (
          <a
            className="bo-go"
            style={{ ['--brand' as string]: writeRoute.brand }}
            href={writeTo.url}
            target="_blank"
            rel="noreferrer noopener"
          >
            {hit.through ? `Message ${hit.through.name.split(' ')[0]}` : writeRoute.open}
          </a>
        ) : null}
        {hit.opener ? (
          <Button variant="ghost" onClick={() => onCopy(hit.opener)}>
            {copied === copyKey ? 'Copied' : 'Copy the message'}
          </Button>
        ) : null}
        {hit.through && hit.person.url ? (
          <a className="bo-side" href={hit.person.url} target="_blank" rel="noreferrer noopener">
            {route.open}
          </a>
        ) : null}
      </div>
    </Card>
  );
}

const BOOST_CSS = `
.bo-top { display: flex; align-items: flex-start; gap: 14px; margin-bottom: 16px; }
.bo-orb { width: 42px; height: 42px; flex: none; border-radius: 14px; background: linear-gradient(140deg, #7c3aed, #0058bb 60%, #11794c);
  box-shadow: 0 12px 26px -14px rgba(124,58,237,.65); }

.bo-label { display: block; font-size: 11px; font-weight: 900; letter-spacing: .08em; text-transform: uppercase; color: #6f7a72; margin-bottom: 6px; }

.bo-askrow { display: flex; gap: 10px; align-items: flex-start; flex-wrap: wrap; }
.bo-input { flex: 1; min-width: min(100%, 240px); resize: vertical; font: inherit; font-size: 15px; line-height: 1.5; padding: 11px 13px;
  border: 1px solid #e2e8e4; border-radius: 12px; background: #fff; color: #14321f; }
.bo-input:focus-visible { outline: 2px solid #7c3aed; outline-offset: 1px; border-color: #7c3aed; }

.bo-chips { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 11px; }
.bo-chip { border: 1px solid #e2e8e4; background: #fff; border-radius: 999px; padding: 6px 11px; font: inherit; font-size: 12.5px;
  color: #6f7a72; cursor: pointer; transition: color .18s ease, border-color .18s ease, transform .18s ease; }
.bo-chip:hover { color: #7c3aed; border-color: #c9b4f5; transform: translateY(-1px); }

.bo-net { display: flex; gap: 12px; align-items: flex-start; flex-wrap: wrap; margin-top: 16px; padding-top: 14px; border-top: 1px solid #eef2ef; }
.bo-file { position: relative; overflow: hidden; display: inline-flex; align-items: center; justify-content: center; height: 38px; padding: 0 15px;
  border-radius: 10px; background: #14321f; color: #fff; font-size: 13.5px; font-weight: 800; cursor: pointer; white-space: nowrap; }
.bo-file:hover { background: #0b2415; }
.bo-file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }

.bo-answerhead { display: flex; gap: 12px; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; margin-bottom: 12px; }
.bo-pick { max-width: 320px; height: 34px; padding: 0 9px; border: 1px solid #e2e8e4; border-radius: 10px; background: #fff; font: inherit; font-size: 13px; }

.bo-hits { display: grid; gap: 12px; }
.bo-hithead { display: flex; gap: 10px; align-items: flex-start; }
.bo-tag { flex: none; font-size: 11px; font-weight: 900; letter-spacing: .04em; text-transform: uppercase; padding: 4px 9px; border-radius: 999px;
  background: #f1f0f6; color: #6f7a72; }
.bo-tag.mine { background: #e6f6ed; color: #11794c; }

.bo-why { margin: 10px 0 0; font-size: 13.5px; line-height: 1.55; color: #14321f; }
.bo-door { margin: 10px 0 0; padding: 9px 11px; border-radius: 11px; background: #fff8e8; border: 1px solid #f6e3b8;
  font-size: 13px; line-height: 1.55; color: #6b4d00; }
.bo-opener { margin: 0; padding: 11px 13px; border-radius: 12px; background: #f7f9f8; border: 1px solid #eef2ef;
  font-size: 13.5px; line-height: 1.6; color: #14321f; white-space: pre-wrap; }

.bo-acts { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 12px; }
.bo-go { display: inline-flex; align-items: center; height: 38px; padding: 0 15px; border-radius: 10px; background: var(--brand);
  color: #fff; font-size: 13.5px; font-weight: 800; text-decoration: none; }
.bo-go:hover { filter: brightness(1.08); }
.bo-side { font-size: 13px; font-weight: 800; color: #6f7a72; text-decoration: none; }
.bo-side:hover { color: #7c3aed; text-decoration: underline; }

@media (prefers-reduced-motion: reduce) {
  .bo-chip { transition: none; }
}
`;
