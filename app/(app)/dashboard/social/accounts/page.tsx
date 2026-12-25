'use client';

/**
 * Manage social → Connected accounts.
 *
 * This is the page that decides whether somebody who has just paid for Vexa
 * ever gets any value out of it, and it used to be a stack of ten cards in no
 * order with a token field under each. So it is now a catalogue: what can be
 * plugged in, grouped by what plugging it in gets you, and how far through you
 * are.
 *
 * **Two audiences, and they must not see the same page** (owner, 2026-11-15).
 *
 *  - A *customer* presses Connect, signs in to Facebook or Google, and is done.
 *    They never see a token, an app id or a secret, because there is nothing
 *    they could usefully do with one. Where a network has no sign-in button at
 *    all — Threads and X — the honest thing is not a password box they
 *    cannot fill, it is a card that says we will connect it for you. Note that
 *    this narrows what a customer can do alone: before, the paste form was in
 *    front of everybody. LinkedIn left that group once it got a real sign-in
 *    button of its own.
 *  - *Velocity's own desk* gets the paste forms, because somebody here does
 *    have the token and has to put it somewhere.
 *
 * The credential rules have not changed and are worth repeating: whatever is
 * pasted is spent on a real call to the network before anything is stored, so a
 * typo, a missing scope or an expired token fails here rather than quietly at
 * 10am tomorrow; and what is stored is encrypted and never readable from this
 * console again.
 */

import { useEffect, useMemo, useState } from 'react';
import { collection, doc, onSnapshot } from 'firebase/firestore';

import Link from 'next/link';

import { useDraft } from '@/lib/draft';
import { db } from '@/lib/firebase';
import { useWorkspace } from '@/lib/workspace';
import { markVexaAppSheet, returnToVexaApp, vexaAppSheetTarget } from '@/lib/vexaAppSheet';
import { SUPPORT_EMAIL } from '@/lib/site';
import { colors } from '@/lib/config';
import {
  adsApi,
  socialApi,
  videoConnectApi,
  type AdsConfigDoc,
  type CloserConfigDoc,
  type ConnectSchema,
  type GatedConnector,
  type SalesSettingsDoc,
  type SocialAccountDoc,
  type SocialPlatform,
} from '@/lib/api';
import { Button, Card } from '@/components/ui';
import { PLATFORM_META } from '@/components/social/shared';
// NAV_ICON_CSS is injected once by the sidebar, which is in this page's layout.
import { NavIcon, type NavIconName } from '@/components/social/navIcons';
import { FX_CSS, Ring } from '@/components/social/fx';
import { InstagramConnect } from '@/components/social/instagramConnect';
import { InstagramOnlyConnect } from '@/components/social/instagramOnlyConnect';
import { ThreadsConnect } from '@/components/social/threadsConnect';
import { GoogleAdsConnect } from '@/components/social/googleAdsConnect';
import { VideoConnect } from '@/components/social/videoConnect';
import { StoreConnect } from '@/components/social/storeConnect';
import { LinkedInAdsConnect } from '@/components/social/linkedinAds';
import { PinterestAdsConnect } from '@/components/social/pinterestAds';
import { XAdsConnect } from '@/components/social/xAds';
import { SkeletonRows } from '@/components/states';
import { AREA_CSS, Area } from '@/components/social/dashboard';
import { HowLink, SETUP_CSS, SetupGuide, type GuideKey } from '@/components/social/setupGuide';

function SavedProfiles({ platforms, accounts }: { platforms: ConnectSchema['platforms']; accounts: Record<string, SocialAccountDoc> }) {
  const [rows, setRows] = useState<Record<string, (SocialAccountDoc & { key: string })[]>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const stops = platforms.map(({ platform }) => onSnapshot(collection(db, 'socialAccountAlternates', platform, 'profiles'), (snap) => {
      setRows((previous) => ({ ...previous, [platform]: snap.docs.map((d) => ({ ...d.data() as SocialAccountDoc, key: d.id })) }));
    }, (e) => setError(e.message)));
    return () => stops.forEach((stop) => stop());
  }, [platforms]);
  async function change(platform: SocialPlatform, key: string, action: 'activate' | 'remove', name: string) {
    if (!window.confirm(action === 'activate' ? `Use ${name} for upcoming ${platform} work, including scheduled posts?` : `Disconnect ${name} from Vexa?`)) return;
    setBusy(true); setError('');
    try { await socialApi.manageProfile({ platform, key, action }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not change the account.'); }
    finally { setBusy(false); }
  }
  return <Card style={{ marginBottom: 16 }}>
    <h2>Admin accounts</h2>
    <p>Connect another profile below to make it active. Your previous profile stays connected. The active profile receives upcoming work for that platform.</p>
    {platforms.map(({ platform, label }) => {
      const saved = rows[platform] ?? [];
      const active = accounts[platform];
      if (!saved.length && (!active || active.status === 'disconnected')) return null;
      return <section key={platform}><strong>{label} · {active?.status === 'connected' ? active.displayName : 'No working active profile'}</strong>
        {saved.map((r) => <div key={r.key} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
          <span>{r.displayName} {r.handle}</span>
          <Button variant="ghost" disabled={busy} onClick={() => change(platform, r.key, 'activate', r.displayName ?? label)}>Use this account</Button>
          <Button variant="danger" disabled={busy} onClick={() => change(platform, r.key, 'remove', r.displayName ?? label)}>Disconnect</Button>
        </div>)}
      </section>;
    })}
    {error && <p role="alert">{error}</p>}
  </Card>;
}

export default function AccountsPage() {
  const { path, includes, house } = useWorkspace();
  const [schema, setSchema] = useState<ConnectSchema | null>(null);
  const [accounts, setAccounts] = useState<Record<string, SocialAccountDoc>>({});
  const [ads, setAds] = useState<AdsConfigDoc | null>(null);
  const [wa, setWa] = useState<CloserConfigDoc | null>(null);
  const [mail, setMail] = useState<SalesSettingsDoc | null>(null);
  const [openFor, setOpenFor] = useState<SocialPlatform | null>(null);
  const [guide, setGuide] = useState<GuideKey | null | false>(false);
  const [error, setError] = useState<string | null>(null);
  const showAds = includes('ads');
  const showSales = includes('sales');
  // A campaign handed to the Ad Expert before the ad account was connected waits for it (the Ads page keeps it).
  const [handed] = useDraft('ads.handedBrief');
  const showContent = includes(['content', 'research']);

  useEffect(() => {
    socialApi
      .connectSchema({})
      .then(setSchema)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the connect form.'));
  }, []);

  // Opened from the phone app's Connect button, inside the system auth sheet.
  // The query is lost on the way back from the provider, so the mark is taken
  // once and kept for the tab; the sheet then closes itself the moment the
  // thing it was opened for lands, and nobody dismisses a web page by hand.
  useEffect(() => markVexaAppSheet(window.location.search), []);
  useEffect(() => {
    const want = vexaAppSheetTarget();
    if (!want) return;
    if (want === 'x-ads' ? Boolean(ads?.x?.accountId) : accounts[want]?.status === 'connected') returnToVexaApp();
  }, [accounts, ads]);

  useEffect(() => {
    if (!showAds) return;
    return onSnapshot(
      doc(db, path('system/socialAds')),
      (snap) => setAds(snap.exists() ? (snap.data() as AdsConfigDoc) : null),
      () => setAds(null),
    );
  }, [path, showAds]);

  // The selling half is connected on its own pages; this page is the catalogue,
  // so it reads their state and points at them rather than repeating the forms.
  useEffect(() => {
    if (!showSales) return;
    const stopWa = onSnapshot(
      doc(db, path('system/whatsapp')),
      (snap) => setWa(snap.exists() ? (snap.data() as CloserConfigDoc) : null),
      () => setWa(null),
    );
    const stopMail = onSnapshot(
      doc(db, path('system/sales')),
      (snap) => setMail(snap.exists() ? (snap.data() as SalesSettingsDoc) : null),
      () => setMail(null),
    );
    return () => {
      stopWa();
      stopMail();
    };
  }, [path, showSales]);

  useEffect(
    () =>
      onSnapshot(
        collection(db, path('socialAccounts')),
        (snap) => {
          const next: Record<string, SocialAccountDoc> = {};
          snap.docs.forEach((d) => {
            next[d.id] = { ...(d.data() as SocialAccountDoc), platform: d.id as SocialPlatform };
          });
          setAccounts(next);
        },
        (e) => setError(e.message),
      ),
    [path],
  );

  /** How far through they are — the one number that answers "am I set up?". */
  const progress = useMemo(() => {
    const on: boolean[] = [];
    if (showContent) on.push(accounts.instagram?.status === 'connected' || accounts.facebook?.status === 'connected');
    if (includes('content')) on.push(accounts.youtube?.status === 'connected', accounts.tiktok?.status === 'connected', accounts.linkedin?.status === 'connected', accounts.x?.status === 'connected');
    if (showAds) on.push(Boolean(ads?.adAccountId), Boolean(ads?.google?.customerId));
    if (showSales) on.push(Boolean(wa?.connected), Boolean(mail?.smtp));
    return { done: on.filter(Boolean).length, all: on.length };
  }, [accounts, ads, wa, mail, showContent, showAds, showSales, includes]);

  const pasteHere = house;
  // Reporting-only and token-only networks. A customer cannot connect these
  // alone, so they are offered as something we do for them rather than as a
  // password box with no password behind it.
  const tokenPlatforms = (schema?.platforms ?? []).filter(
    (p) =>
      p.platform !== 'youtube' &&
      p.platform !== 'tiktok' &&
      p.platform !== 'linkedin' &&
      p.platform !== 'x' &&
      p.platform !== 'pinterest',
  );

  return (
    <div className="fx">
      {/* FX_CSS was missing here, which is why this page's buttons and muted
          text were the only ones in the console drawn without it. */}
      <style>{FX_CSS + AREA_CSS + SETUP_CSS + ACC_CSS}</style>

      <header className="ac-top fx-rise">
        <span className="ac-orb" aria-hidden />
        <div style={{ flex: 1, minWidth: 260 }}>
          <div className="fx-eyebrow">Set up once</div>
          <h1>Connected accounts</h1>
          <p>
            Everything Vexa can plug into, and what each one gets you. Nothing goes out anywhere until the account it
            posts to is connected.
          </p>
          <button type="button" className="ac-guide" onClick={() => setGuide(null)}>
            <span aria-hidden>📖</span> Setting-up guide
          </button>
        </div>
        <div className="ac-prog">
          <Ring
            value={progress.all ? progress.done / progress.all : 0}
            size={104}
            stroke={9}
            color="#ccff00"
            track="rgba(255,255,255,.14)"
          >
            <span className="ac-prog-n">
              {progress.done}
              <i>/{progress.all}</i>
            </span>
          </Ring>
          <span className="ac-prog-k">connected</span>
        </div>
      </header>

      {error ? <p style={{ color: colors.danger, marginBottom: 14 }}>{error}</p> : null}

      {/* The one thing plugged in here that is not a social network (owner,
          2026-11-17): the customer's own website, which is what the SEO agent
          reads. It lives at the top because it needs no sign-in and no token —
          it is an address — so it is the fastest thing on the page to finish. */}
      <WebsiteCard />
      {house && schema && <SavedProfiles platforms={schema.platforms} accounts={accounts} />}


      {schema && !schema.vaultReady ? (
        <Card style={{ marginBottom: 16, borderColor: '#fab219', background: '#fab2190f' }}>
          <strong style={{ fontSize: 14 }}>The token vault is not configured</strong>
          <p style={{ fontSize: 13, color: colors.muted, margin: '6px 0 0' }}>
            {pasteHere ? (
              <>
                Accounts cannot be connected until <code>SOCIAL_TOKEN_KEY</code> exists in the backend secrets — a page
                token is a password, and storing one in the clear is not an option. Generate a key with{' '}
                <code>openssl rand -base64 32</code>, add it as a GitHub Actions secret named{' '}
                <code>SOCIAL_TOKEN_KEY</code>, and redeploy the functions.
              </>
            ) : (
              <>Connecting is turned off at our end for a moment. Nothing you have done is lost — try again shortly.</>
            )}
          </p>
        </Card>
      ) : null}

      {/* Two columns on a wide screen: what Vexa posts and sells with on the
          left, what it spends money through on the right. They are different
          jobs and different people's questions — stacked, the ads boxes sat
          below a scroll of posting tiles. One column under 1180px. */}
      <div className="ac-split">
        <div className="ac-col">
      {showContent ? (
        <Area
          n={1}
          tour="accounts-list"
          tint="#0058bb"
          title="Where you post"
          says="The accounts Vexa posts your reels, pictures and stories to, and reads the comments on."
        >
          <div className="ac-grid">
            <Tool
              i={1}
              logo={<Logos of={['instagram', 'facebook']} />}
              brand="#c13584"
              title="Instagram & Facebook"
              status={state(accounts.instagram) === 'off' ? state(accounts.facebook) : state(accounts.instagram)}
              said={line(accounts.instagram ?? accounts.facebook)}
              says="One Facebook sign-in connects both — or connect Instagram on its own if you have no Facebook Page. Reels, posts, stories and carousels go out here, and comments come back to your Comments page."
              onHow={() => setGuide('instagram')}
            >
              {/* One card, the one that would work. Both routes while nothing is
                  connected; afterwards only the route that connected it, because
                  "Reconnect with Facebook" on an Instagram-only account asks for
                  a Page the customer does not have. */}
              {accounts.instagram?.status === 'connected' && accounts.instagram.noPage ? null : (
                <Gate which="facebook" label="Facebook" live={schema?.live?.facebook} admin={pasteHere}>
                  <InstagramConnect account={accounts.instagram} multiple={house} />
                </Gate>
              )}
              {accounts.instagram?.status === 'connected' && !accounts.instagram.noPage ? null : (
                <Gate which="instagram" label="Instagram" live={schema?.live?.instagram} admin={pasteHere}>
                  <InstagramOnlyConnect account={accounts.instagram} />
                </Gate>
              )}
              {/* Its own sign-in, not a second Instagram button: Threads is a
                  separate API on a separate app id. */}
              <Gate which="threads" label="Threads" live={schema?.live?.threads} admin={pasteHere}>
                <ThreadsConnect account={accounts.threads} />
              </Gate>
            </Tool>

            {includes('content') ? (
              <Tool
                i={2}
                logo={<Logos of={['youtube']} />}
                brand="#ff0000"
                title="YouTube"
                status={state(accounts.youtube)}
                said={line(accounts.youtube)}
                says="Every reel also goes up as a Short."
                onHow={() => setGuide('youtube')}
              >
                <Gate which="youtube" label="YouTube" live={schema?.live?.youtube} admin={pasteHere}>
                  <VideoConnect provider="youtube" account={accounts.youtube} />
                </Gate>
              </Tool>
            ) : null}

            {includes('content') ? (
              <Tool
                i={3}
                logo={<Logos of={['tiktok']} />}
                brand="#010101"
                title="TikTok"
                status={state(accounts.tiktok)}
                said={line(accounts.tiktok)}
                says="Reels go up as TikTok videos."
                onHow={() => setGuide('tiktok')}
              >
                <Gate which="tiktok" label="TikTok" live={schema?.live?.tiktok} admin={pasteHere}>
                  <VideoConnect provider="tiktok" account={accounts.tiktok} />
                </Gate>
              </Tool>
            ) : null}

            {includes('content') ? (
              <Tool
                i={4}
                logo={<Logos of={['linkedin']} />}
                brand="#0a66c2"
                title="LinkedIn"
                status={state(accounts.linkedin)}
                said={line(accounts.linkedin)}
                says="The business side of each piece goes out here, from your company Page. LinkedIn allows access 60 days at a time, so it asks for a fresh sign-in twice a year."
              >
                <Gate which="linkedin" label="LinkedIn" live={schema?.live?.linkedin} admin={pasteHere}>
                  <VideoConnect provider="linkedin" account={accounts.linkedin} />
                </Gate>
              </Tool>
            ) : null}

            {includes('content') ? (
              <Tool
                i={5}
                logo={<Logos of={['x']} />}
                brand="#000000"
                title="X"
                status={state(accounts.x)}
                said={line(accounts.x)}
                says="X charges for every post made through its API, so Vexa does not make it: each piece arrives ready on Content &amp; calendar &mdash; Post on X opens X with the text in it, you attach the file and press Post, free. Signing in here only shows your account and its followers."
              >
                <Gate which="x" label="X" live={schema?.live?.x} admin={pasteHere}>
                  <VideoConnect provider="x" account={accounts.x} />
                </Gate>
              </Tool>
            ) : null}

            {includes('content') ? (
              <Tool
                i={6}
                logo={<Logos of={['pinterest']} />}
                brand="#e60023"
                title="Pinterest"
                status={state(accounts.pinterest)}
                said={line(accounts.pinterest)}
                says="Pictures and reels are pinned to the board you pick."
              >
                <Gate which="pinterest" label="Pinterest" live={schema?.live?.pinterest} admin={pasteHere}>
                  <VideoConnect provider="pinterest" account={accounts.pinterest} />
                </Gate>
              </Tool>
            ) : null}

            {!schema ? <SkeletonRows rows={3} /> : null}

            {tokenPlatforms.map((p, n) =>
              pasteHere ? (
                <AccountCard
                  key={p.platform}
                  i={7 + n}
                  meta={p}
                  account={accounts[p.platform]}
                  open={openFor === p.platform}
                  disabled={!schema?.vaultReady}
                  onHow={() => setGuide('token')}
                  onToggle={() => setOpenFor(openFor === p.platform ? null : p.platform)}
                />
              ) : (
                <WeDoIt key={p.platform} i={7 + n} platform={p.platform} label={p.label} account={accounts[p.platform]} />
              ),
            )}
          </div>
        </Area>
      ) : null}

      {showSales ? (
        <Area
          n={showContent ? 2 : 1}
          tint="#11794c"
          tour="accounts-sales"
          title="Where you sell"
          says="The two places Vexa actually talks to customers and closes them."
        >
          <div className="ac-grid">
            <Linked
              i={1}
              icon="whatsapp"
              brand="#25d366"
              title="WhatsApp"
              says="Vexa answers your WhatsApp from your own number — price, booking, following up — and hands the chat to you the moment it should be a person."
              on={Boolean(wa?.connected)}
              onText={wa?.displayNumber ? `Connected · ${wa.displayNumber}` : 'Connected'}
              href="/dashboard/social/whatsapp"
              cta={wa?.connected ? 'Open WhatsApp sales' : 'Connect your number'}
              onHow={() => setGuide('whatsapp')}
            />
            <Linked
              i={2}
              icon="email"
              brand="#0058bb"
              title="Email"
              says="Vexa writes to customers from your own address and answers what comes back."
              on={Boolean(mail?.smtp)}
              onText={mail?.smtp ? `Connected · ${mail.smtp.from}` : 'Connected'}
              href="/dashboard/social/email"
              cta={mail?.smtp ? 'Open the email agent' : 'Connect your mailbox'}
              onHow={() => setGuide('email')}
            />
          </div>
        </Area>
      ) : null}

        </div>
        <div className="ac-col">
      {showAds ? (
        <Area
          n={(showContent ? 1 : 0) + (showSales ? 1 : 0) + 1}
          tint="#b45309"
          tour="accounts-ads"
          title="Your ads"
          says="The ad accounts the Meta & Google Ad Expert runs and reports on. It spends your money on your own accounts, never ours."
        >
          {handed ? (
            <Card style={{ marginBottom: 14, borderColor: colors.secondary }}>
              <strong style={{ fontSize: 14 }}>A campaign is waiting for the Ad Expert</strong>
              <p style={{ fontSize: 13, color: colors.muted, margin: '6px 0 0', lineHeight: 1.55 }}>
                It was handed over before the ad account was connected. Connect the account below, then open the{' '}
                <Link href="/dashboard/social/ads" style={{ color: colors.secondary, fontWeight: 800 }}>
                  Meta &amp; Google Ad Expert
                </Link>{' '}
                — it starts designing from that campaign on its own.
              </p>
            </Card>
          ) : null}

          <div className="ac-grid">
            <Tool
              i={1}
              wide
              logo={<Logos of={['meta']} />}
              brand="#0081fb"
              title="Meta ads"
              status={ads?.adAccountId ? 'connected' : 'off'}
              said={ads?.adAccountId ? `Connected · ${ads.accountName ?? ads.adAccountId}` : 'Not connected'}
              says="Facebook and Instagram ads, run on your own ad account."
              onHow={() => setGuide('meta-ads')}
            >
              <Gate which="meta-ads" label="Meta ads" live={schema?.live?.['meta-ads']} admin={pasteHere}>
                <AdsAccount cfg={ads} postingPageId={accounts.facebook?.externalId ?? null} pasteHere={pasteHere} />
              </Gate>
            </Tool>
            <Tool
              i={2}
              logo={<Logos of={['google-ads']} />}
              brand="#4285f4"
              title="Google Ads"
              status={ads?.google?.customerId ? 'connected' : 'off'}
              said={ads?.google?.customerId ? 'Connected' : 'Not connected'}
              says="What your Google campaigns cost and brought in."
              onHow={() => setGuide('google-ads')}
            >
              <Gate which="google-ads" label="Google Ads" live={schema?.live?.['google-ads']} admin={pasteHere}>
                <GoogleAdsConnect link={ads?.google} />
              </Gate>
            </Tool>
            <Tool
              i={3}
              logo={<Logos of={['tiktok']} />}
              brand="#010101"
              title="TikTok Ads"
              status={ads?.tiktok?.advertiserId ? 'connected' : 'off'}
              said={ads?.tiktok?.advertiserId ? 'Connected' : 'Not connected'}
              says="The same reporting, for TikTok."
              onHow={() => setGuide('tiktok-ads')}
            >
              <Gate which="tiktok-ads" label="TikTok Ads" live={schema?.live?.['tiktok-ads']} admin={pasteHere}>
                <VideoConnect provider="tiktok-ads" link={ads?.tiktok} />
              </Gate>
            </Tool>
            <Tool
              i={4}
              logo={<Logos of={['x']} />}
              brand="#000000"
              title="X Ads"
              status={ads?.x?.accountId ? 'connected' : 'off'}
              said={ads?.x?.accountId ? ads.x.name : 'Not connected'}
              says="Put money behind a piece that is already up on X, on your own X ad account, inside your daily limit."
            >
              <Gate which="x-ads" label="X Ads" live={schema?.live?.['x-ads']} admin={pasteHere}>
                <div id="x-ads"><VideoConnect provider="x" account={accounts.x} xAds adsAuthorized={ads?.xAdsAuthorized ?? !!ads?.x?.accountId} /></div>
                <XAdsConnect link={ads?.x} xConnected={ads?.xAdsAuthorized ?? !!ads?.x?.accountId} />
              </Gate>
            </Tool>
            <Tool
              i={5}
              logo={<Logos of={['linkedin']} />}
              brand="#0a66c2"
              title="LinkedIn Ads"
              status={ads?.linkedin?.accountId ? 'connected' : 'off'}
              said={ads?.linkedin?.accountId ? ads.linkedin.name : 'Not connected'}
              says="Put money behind a piece that is already up on LinkedIn, on your own LinkedIn ad account, inside your daily limit. It uses the same sign-in as posting."
            >
              <Gate which="linkedin-ads" label="LinkedIn Ads" live={schema?.live?.['linkedin-ads']} admin={pasteHere}>
                <div id="linkedin-ads">
                  <LinkedInAdsConnect link={ads?.linkedin} connected={accounts.linkedin?.status === 'connected'} />
                </div>
              </Gate>
            </Tool>
            <Tool
              i={6}
              logo={<Logos of={['pinterest']} />}
              brand="#e60023"
              title="Pinterest Ads"
              status={ads?.pinterest?.accountId ? 'connected' : 'off'}
              said={ads?.pinterest?.accountId ? ads.pinterest.name : 'Not connected'}
              says="Put money behind a Pin that is already up, on your own Pinterest ad account, inside your daily limit. It uses the same sign-in as pinning."
            >
              <Gate which="pinterest-ads" label="Pinterest Ads" live={schema?.live?.['pinterest-ads']} admin={pasteHere}>
                <div id="pinterest-ads">
                  <PinterestAdsConnect link={ads?.pinterest} connected={accounts.pinterest?.status === 'connected'} />
                </div>
              </Gate>
            </Tool>
            <Tool
              i={7}
              logo={<NavIcon name="money" size={24} />}
              brand="#11794c"
              title="Your online shop (WooCommerce)"
              says="So the ads can be judged on orders instead of clicks. Totals only — no customer's name, phone or address is ever read in."
              onHow={() => setGuide('store')}
            >
              <StoreConnect />
            </Tool>
          </div>
        </Area>
      ) : null}

        </div>
      </div>

      {guide !== false ? (
        <SetupGuide which={guide} admin={pasteHere} onClose={() => setGuide(false)} onPick={(k) => setGuide(k ?? null)} />
      ) : null}
    </div>
  );
}

type Wired = 'connected' | 'error' | 'off';

/** The status of a posting account, in the one word the tile needs. */
const state = (a?: SocialAccountDoc): Wired =>
  a?.status === 'connected' ? 'connected' : a?.status === 'error' ? 'error' : 'off';

/** The line under a connector's name: who it is connected as, or that it is not. */
const line = (a?: SocialAccountDoc) =>
  a?.status === 'connected'
    ? `Connected${a.displayName ? ` · ${a.displayName}` : ''}${a.handle ? ` (${a.handle})` : ''}`
    : a?.status === 'error'
      ? 'Signed out — connect it again'
      : 'Not connected';

/**
 * The real logos, from `public/site/logos`. A brand is recognised before it is
 * read, which is the entire job of this page: somebody scanning for the thing
 * they already have an account with should find it without reading a word.
 * Two of them overlap where one sign-in covers both networks.
 */
function Logos({ of }: { of: string[] }) {
  return (
    <span className={`ac-logos${of.length > 1 ? ' pair' : ''}`} aria-hidden>
      {of.map((n) => (
        // eslint-disable-next-line @next/next/no-img-element -- a fixed local SVG; next/image would only add a request
        <img key={n} src={`/site/logos/${n}.svg`} alt="" />
      ))}
    </span>
  );
}

/**
 * A connector whose platform has not cleared its review yet.
 *
 * Every connector here is finished code; what holds most of them up is somebody
 * else's approval, landing on a day nobody can diary. So a customer is told
 * that in words they can act on — rather than being sent to a sign-in that
 * answers with the platform's own error, which reads as a fault in their own
 * account — and an admin gets the one tick that lets everybody in, with no
 * deploy. Velocity's own desk is never held back: connecting before approval is
 * how a reviewer is shown a working integration in the first place.
 */
function Gate({
  which,
  label,
  live,
  admin,
  children,
}: {
  which: GatedConnector;
  label: string;
  /** Undefined while the schema is still loading, or from a backend without the field. */
  live: boolean | undefined;
  admin: boolean;
  children: React.ReactNode;
}) {
  const [on, setOn] = useState<boolean | undefined>(live);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setOn(live), [live]);

  async function flip(next: boolean) {
    setBusy(true);
    setError('');
    try {
      await videoConnectApi.setPlatformLive({ action: 'platformLive', platform: which, live: next });
      setOn(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save that.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {on === false && !admin ? (
        <p style={{ margin: 0, fontSize: 13.5, color: colors.muted, lineHeight: 1.5 }}>
          <strong>Waiting on {label}.</strong> Vexa is ready for it — nothing is needed from you. It turns on here the
          day {label} clears its review.
        </p>
      ) : (
        children
      )}
      {admin ? (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', color: colors.muted, fontSize: 13, marginTop: 10 }}>
          <input
            type="checkbox"
            checked={on !== false}
            disabled={busy || on === undefined}
            onChange={(e) => void flip(e.target.checked)}
          />
          Customers can connect {label}
        </label>
      ) : null}
      {error ? (
        <p style={{ margin: '8px 0 0', fontSize: 13, color: colors.danger }} role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

/**
 * One connector: its logo, its name, whether it is on, what it gets you, the
 * thing you press, and the instructions beside it.
 *
 * Every connector on this page is this tile — before, each of the four kinds
 * drew its own head, its own status and its own card, which is why the page
 * read as a pile rather than a catalogue (owner, 2026-11-15: "it is a mess").
 */
function Tool({
  i,
  logo,
  brand,
  title,
  says,
  status = 'off',
  said,
  wide,
  onHow,
  children,
}: {
  /** The stagger: tiles rise in one after another. */
  i: number;
  logo: React.ReactNode;
  brand: string;
  title: string;
  says: string;
  status?: Wired;
  /** The line under the name. Omitted for a connector with no state of its own. */
  said?: string;
  /** Takes the whole row — the ad account, which carries a form. */
  wide?: boolean;
  /** Omitted where there is nothing to instruct. */
  onHow?: () => void;
  children: React.ReactNode;
}) {
  return (
    <article
      className={`ac-card fx-rise ${status}${wide ? ' wide' : ''}`}
      style={{ ['--i' as string]: i, ['--brand' as string]: brand } as React.CSSProperties}
    >
      <div className="ac-card-top">
        <span className="ac-logo">{logo}</span>
        <div style={{ minWidth: 0 }}>
          <strong>{title}</strong>
          {said ? <em>{said}</em> : null}
        </div>
        {status === 'connected' ? (
          <svg className="ac-tick" viewBox="0 0 24 24" aria-label="Connected" role="img">
            <path d="M5 13l4.5 4.5L19 7" />
          </svg>
        ) : null}
      </div>
      <p className="ac-says">{says}</p>
      <div className="ac-do">{children}</div>
      {onHow ? <HowLink onClick={onHow} /> : null}
    </article>
  );
}

/** A connector that lives on its own page: its state here, the work there. */
function Linked({
  i,
  icon,
  brand,
  title,
  says,
  on,
  onText,
  href,
  cta,
  onHow,
}: {
  i: number;
  icon: NavIconName;
  brand: string;
  title: string;
  says: string;
  on: boolean;
  onText: string;
  href: string;
  cta: string;
  onHow: () => void;
}) {
  return (
    <Tool
      i={i}
      logo={<NavIcon name={icon} size={24} />}
      brand={brand}
      title={title}
      says={says}
      status={on ? 'connected' : 'off'}
      said={on ? onText : 'Not connected'}
      onHow={onHow}
    >
      <Link href={href} className={`fx-btn small${on ? ' ghost' : ''}`}>
        {cta}
      </Link>
    </Tool>
  );
}

/**
 * A network with no sign-in button — Threads, X, LinkedIn. A customer cannot
 * connect one alone, so they are not shown a form they cannot fill.
 */
function WeDoIt({
  i,
  platform,
  label,
  account,
}: {
  i: number;
  platform: SocialPlatform;
  label: string;
  account?: SocialAccountDoc;
}) {
  const connected = account?.status === 'connected';
  return (
    <Tool
      i={i}
      logo={<span className="ac-glyph">{PLATFORM_META[platform].glyph}</span>}
      brand={PLATFORM_META[platform].brand}
      title={label}
      status={state(account)}
      said={line(account)}
      says={`${PLATFORM_META[platform].note} This one has no sign-in button of its own, so we connect it for you — ask and we will.`}
    >
      {connected ? (
        <span className="ac-quiet">Nothing more to do here.</span>
      ) : (
        <a
          href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Please connect my ${label}`)}`}
          className="fx-btn small ghost"
        >
          Ask us to connect it
        </a>
      )}
    </Tool>
  );
}

/**
 * The Meta Ad Expert's ad account: the Facebook sign-in (about 60 days), or a
 * System User token (never expires). No Disconnect on purpose.
 */
function AdsAccount({
  cfg,
  postingPageId,
  pasteHere,
}: {
  cfg: AdsConfigDoc | null;
  postingPageId: string | null;
  pasteHere: boolean;
}) {
  const [nowMs, setNowMs] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setNowMs(Date.now()), 0);
    return () => clearTimeout(t);
  }, []);
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState('');
  const [choices, setChoices] = useState<{ id: string; name: string; active: boolean }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const connected = Boolean(cfg?.adAccountId);
  const permanent = Boolean(cfg?.permanent);
  const daysLeft = cfg?.tokenExpiresAtMs && nowMs ? Math.floor((cfg.tokenExpiresAtMs - nowMs) / 86_400_000) : null;
  const expired = Boolean(cfg?.lastSyncStatus?.includes('expired')) || (daysLeft !== null && daysLeft < 0);

  async function send(adAccountId?: string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await adsApi.connectToken({ token: token.trim(), ...(adAccountId ? { adAccountId } : {}) });
      if (!res.ok) {
        setChoices(res.choose);
        return;
      }
      setToken('');
      setChoices(null);
      setOpen(false);
      setMessage({
        ok: true,
        text: `${res.permanent ? 'Connected for good' : 'Connected'}: ${res.accountName}.${
          res.permanent ? ' Meta confirms this token never expires.' : ' Meta did not confirm it never expires — make it again with expiry "Never".'
        }${res.pageId ? '' : ' Also give the system user your Facebook Page, so the ads can run as it.'}`,
      });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : 'That did not work.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="meta-ads">
      <p style={{ color: colors.muted, margin: '0 0 12px', fontSize: 13.5, lineHeight: 1.55 }}>
        {!connected
          ? 'Connect the ad account the Meta Ad Expert runs. Once connected it stays connected — there is no Disconnect.'
          : permanent
            ? `Connected for good to ${cfg?.accountName} (${cfg?.adAccountId}). The token never expires.`
            : expired
              ? `The Facebook sign-in for ${cfg?.accountName} has expired. Sign in again${pasteHere ? ', or paste a token that never expires below' : ''}.`
              : `Connected to ${cfg?.accountName} (${cfg?.adAccountId}) with a Facebook sign-in${
                  daysLeft !== null ? `, good for ${daysLeft} more day${daysLeft === 1 ? '' : 's'}` : ''
                }.${pasteHere ? ' Paste a System User token below and it never expires.' : ''}`}
      </p>

      {permanent ? null : (
        <InstagramConnect
          ads={{
            connectedName: expired ? null : (cfg?.accountName ?? null),
            adAccountId: cfg?.adAccountId ?? null,
            pageId: cfg?.pageId ?? postingPageId,
          }}
        />
      )}

      {/* The never-expiring token is Velocity's own tool: a customer has no
          business pasting a System User token and no way to make one. */}
      {pasteHere ? (
        <Card>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14.5, flex: 1, minWidth: 220 }}>
              {permanent ? 'Use a different ad account' : 'Never expires: a System User token'}
            </strong>
            <Button variant="ghost" onClick={() => setOpen(!open)}>
              {open ? 'Cancel' : permanent ? 'Paste another token' : 'Paste the token'}
            </Button>
          </div>
          {open ? (
            <div style={{ marginTop: 12, display: 'grid', gap: 10, fontSize: 13.5 }}>
              <ol style={{ margin: 0, paddingLeft: 18, color: colors.muted, lineHeight: 1.6 }}>
                <li>business.facebook.com → Business settings → Users → System users → Add (Admin).</li>
                <li>Add assets: your ad account (Manage) and your Facebook Page.</li>
                <li>Generate new token: pick this app, expiry Never, tick ads_management, ads_read, pages_show_list and pages_read_engagement.</li>
                <li>Paste it here. Meta shows it once, so copy it before closing.</li>
              </ol>
              <textarea
                value={token}
                onChange={(e) => setToken(e.target.value)}
                aria-label="System User token"
                rows={3}
                spellCheck={false}
                style={{ ...inputStyle, height: 'auto', padding: 10 }}
              />
              {choices ? (
                <div style={{ display: 'grid', gap: 6 }}>
                  <span style={{ fontWeight: 700 }}>This token sees several ad accounts — which one?</span>
                  {choices.map((c) => (
                    <Button key={c.id} variant="ghost" onClick={() => send(c.id)} disabled={busy}>
                      {c.name} ({c.id}){c.active ? '' : ' · not active'}
                    </Button>
                  ))}
                </div>
              ) : (
                <div>
                  <Button onClick={() => send()} disabled={busy || token.trim().length < 20}>
                    {busy ? 'Checking with Meta…' : 'Verify and connect'}
                  </Button>
                </div>
              )}
            </div>
          ) : null}
          {message ? (
            <p style={{ margin: '10px 0 0', fontSize: 13, color: message.ok ? colors.success : colors.danger }}>{message.text}</p>
          ) : null}
        </Card>
      ) : null}
    </section>
  );
}

function AccountCard({
  i,
  meta,
  account,
  open,
  disabled,
  onToggle,
  onHow,
}: {
  i: number;
  meta: ConnectSchema['platforms'][number];
  account?: SocialAccountDoc;
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  onHow: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<null | 'connect' | 'verify' | 'disconnect'>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  const status = account?.status ?? 'disconnected';
  const connected = status === 'connected';
  // An account in error still has its token stored: Check can bring it straight back.
  const stored = connected || status === 'error';

  async function run(kind: 'connect' | 'verify' | 'disconnect') {
    setBusy(kind);
    setMessage(null);
    try {
      if (kind === 'connect') {
        await socialApi.connect({
          platform: meta.platform,
          accessToken: values.accessToken ?? '',
          externalId: values.externalId || undefined,
          clientId: values.clientId || undefined,
          clientSecret: values.clientSecret || undefined,
        });
        setValues({});
        setMessage({ kind: 'ok', text: 'Connected.' });
        onToggle();
      } else if (kind === 'verify') {
        await socialApi.verify({ platform: meta.platform });
        setMessage({ kind: 'ok', text: 'Still working.' });
      } else {
        await socialApi.disconnect({ platform: meta.platform, externalId: account?.externalId ?? undefined });
        setMessage({ kind: 'ok', text: 'Disconnected. The stored token has been deleted.' });
      }
    } catch (e) {
      setMessage({ kind: 'bad', text: e instanceof Error ? e.message : 'That did not work.' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Tool
      i={i}
      logo={<span className="ac-glyph">{PLATFORM_META[meta.platform].glyph}</span>}
      brand={PLATFORM_META[meta.platform].brand}
      title={meta.label}
      status={state(account)}
      said={
        connected && account?.displayName
          ? `Connected · ${account.displayName}${
              typeof account.followers === 'number' ? ` · ${account.followers.toLocaleString('en-PK')} followers` : ''
            }${account.tokenHint ? ` · token ${account.tokenHint}` : ''}`
          : line(account)
      }
      says={`${PLATFORM_META[meta.platform].note}${meta.canPublishVideo ? '' : ' Reporting only.'}`}
      onHow={onHow}
    >
      {account?.lastError ? <p className="ac-bad">{account.lastError}</p> : null}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {stored ? (
          <>
            <Button variant="ghost" onClick={() => run('verify')} disabled={busy !== null}>
              {busy === 'verify' ? 'Checking…' : 'Check'}
            </Button>
            <Button variant="danger" onClick={() => run('disconnect')} disabled={busy !== null}>
              Disconnect
            </Button>
          </>
        ) : null}
        <Button variant={stored ? 'ghost' : 'primary'} onClick={onToggle} disabled={disabled}>
          {open ? 'Cancel' : stored ? 'Replace token' : 'Connect'}
        </Button>
      </div>

      {message ? <p className={message.kind === 'ok' ? 'ac-good' : 'ac-bad'}>{message.text}</p> : null}

      {open ? (
        <div className="ac-form">
          {meta.fields.map((f) => (
            <label key={f.key} style={{ display: 'grid', gap: 4 }}>
              <span style={{ fontSize: 13, fontWeight: 700 }}>{f.label}</span>
              <span style={{ fontSize: 12, color: colors.muted }}>{f.hint}</span>
              <input
                type={f.secret ? 'password' : 'text'}
                value={values[f.key] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                autoComplete="off"
                spellCheck={false}
                style={inputStyle}
              />
            </label>
          ))}
          <div>
            <Button onClick={() => run('connect')} disabled={busy !== null || !(values.accessToken ?? '').trim()}>
              {busy === 'connect' ? 'Checking with the network…' : 'Verify and connect'}
            </Button>
          </div>
        </div>
      ) : null}
    </Tool>
  );
}

const inputStyle: React.CSSProperties = {
  height: 40,
  borderRadius: 10,
  border: `1px solid ${colors.border}`,
  padding: '0 12px',
  fontSize: 14,
  fontFamily: 'inherit',
};

/**
 * Your website — what the SEO agent reads.
 *
 * Not a network, so there is no sign-in and no token: it is an address, typed
 * once. Saved straight away so the SEO page finds it already there, and the
 * link goes to the report rather than running an audit from here — this page
 * connects things, it does not do the work.
 */
function WebsiteCard() {
  const [url, setUrl] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    socialApi
      .getSeoReport({})
      .then((r) => {
        setSaved(r.url ?? null);
        setUrl((u) => u || r.url || '');
      })
      .catch(() => {
        /* Never connected one. The empty box IS the answer. */
      });
  }, []);

  async function save() {
    const next = url.trim();
    if (!next) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await socialApi.setSeoSite({ url: next });
      setSaved(r.url);
      setUrl(r.url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That address did not look right.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ac-card" style={{ marginBottom: 18 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center' }}>
        <span style={{ fontSize: 26 }} aria-hidden>
          🔍
        </span>
        <div style={{ flex: 1, minWidth: 240 }}>
          <b>Your website</b>
          <p style={{ margin: '2px 0 0', opacity: 0.7, fontSize: 13 }}>
            {saved
              ? 'Connected. Vexa reads it and tells your developer what to add.'
              : 'Add it and Vexa will read it for SEO — no sign-in needed.'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void save();
            }}
            placeholder="https://yourbusiness.com"
            style={{
              minWidth: 220,
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,.14)',
              background: 'rgba(0,0,0,.25)',
              color: 'inherit',
              padding: '9px 12px',
            }}
          />
          <button type="button" className="ac-guide" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : saved ? 'Update' : 'Connect'}
          </button>
          {saved ? (
            <Link className="ac-guide" href="/dashboard/social/seo">
              Open SEO
            </Link>
          ) : null}
        </div>
      </div>
      {err ? <p style={{ color: colors.danger, marginTop: 10, fontSize: 13 }}>{err}</p> : null}
    </section>
  );
}


const ACC_CSS = `
/* the band on top: the one number that answers "am I set up?" */
.ac-top { position: relative; overflow: hidden; display: flex; gap: 24px; align-items: center; flex-wrap: wrap; margin-bottom: 20px;
  border-radius: 26px; padding: 24px 26px; color: #eaf5ee;
  background: radial-gradient(120% 140% at 0% 0%, #0f5a3c 0%, #06301f 48%, #04150e 100%);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.2); }
.ac-orb { position: absolute; right: -60px; top: -80px; width: 260px; height: 260px; border-radius: 50%; background: #ccff00;
  filter: blur(70px); opacity: .16; animation: ac-drift 14s ease-in-out infinite alternate; pointer-events: none; }
@keyframes ac-drift { to { transform: translate(-40px, 30px) scale(1.2); } }
.ac-top h1 { font-size: 25px; font-weight: 900; letter-spacing: -.02em; margin: 6px 0 6px; }
.ac-top p { margin: 0; font-size: 13.5px; line-height: 1.6; color: #b9d6c6; max-width: 620px; }
.ac-guide { margin-top: 14px; display: inline-flex; align-items: center; gap: 8px; border: 1px solid rgba(255,255,255,.18);
  background: rgba(255,255,255,.07); border-radius: 11px; padding: 9px 14px; font: inherit; font-size: 13px; font-weight: 800;
  color: #eaf5ee; cursor: pointer; transition: transform .2s ease, background .2s ease, border-color .2s ease; }
.ac-guide:hover { background: rgba(204,255,0,.14); border-color: rgba(204,255,0,.45); transform: translateY(-1px); }
.ac-prog { flex: none; display: grid; justify-items: center; gap: 7px; }
.ac-prog-n { font-size: 25px; font-weight: 900; line-height: 1; font-variant-numeric: tabular-nums; color: #fff; }
.ac-prog-n i { font-style: normal; font-size: 14px; color: #8fb3a0; }
.ac-prog-k { font-size: 10.5px; font-weight: 900; letter-spacing: .09em; text-transform: uppercase; color: #8fb3a0; }

/* posting and selling on one side, the money on the other */
.ac-split { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; align-items: start; }
.ac-col { min-width: 0; }
@media (min-width: 1180px) { .ac-split { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 14px; } }

/* the catalogue: one tile per connector, two across */
.ac-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; align-items: start; }
.ac-card { position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 10px; background: #fff;
  border: 1px solid var(--line); border-radius: 20px; padding: 18px;
  transition: transform .25s cubic-bezier(.3,1,.35,1), box-shadow .25s ease, border-color .25s ease; }
.ac-card.wide { grid-column: 1 / -1; }
/* a thread of the brand's own colour down the left edge, lit when it is on */
.ac-card::before { content: ''; position: absolute; left: 0; top: 18px; bottom: 18px; width: 3px; border-radius: 0 3px 3px 0;
  background: var(--brand); opacity: .18; transition: opacity .3s ease, top .3s ease, bottom .3s ease; }
.ac-card.connected::before { opacity: 1; }
.ac-card:hover { transform: translateY(-3px); border-color: color-mix(in srgb, var(--brand) 35%, var(--line));
  box-shadow: 0 2px 4px rgba(16,40,28,.05), 0 22px 44px -22px color-mix(in srgb, var(--brand) 45%, transparent); }
.ac-card:hover::before { top: 8px; bottom: 8px; opacity: 1; }
.ac-card.error { border-color: #f3c6c6; }

.ac-card-top { display: flex; align-items: center; gap: 12px; }
.ac-logo { flex: none; width: 46px; height: 46px; border-radius: 14px; display: grid; place-items: center; position: relative;
  background: color-mix(in srgb, var(--brand) 10%, #fff); color: var(--brand);
  transition: transform .3s cubic-bezier(.3,1.5,.5,1), background .25s ease; }
.ac-card:hover .ac-logo { transform: scale(1.06) rotate(-4deg); background: color-mix(in srgb, var(--brand) 18%, #fff); }
.ac-logo img { width: 26px; height: 26px; object-fit: contain; }
.ac-logos { display: grid; place-items: center; }
/* one sign-in, two networks: the logos overlap to say so */
.ac-logos.pair { display: flex; }
.ac-logos.pair img { width: 22px; height: 22px; }
.ac-logos.pair img:last-child { margin-left: -7px; }
.ac-glyph { font-size: 19px; font-weight: 900; line-height: 1; }
.ac-card-top strong { display: block; font-size: 15px; font-weight: 900; letter-spacing: -.01em; }
.ac-card-top em { display: block; font-style: normal; font-size: 12px; color: var(--muted); margin-top: 2px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ac-card.connected .ac-card-top em { color: #047857; font-weight: 700; }
.ac-card.error .ac-card-top em { color: #ba1a1a; font-weight: 700; }
/* the tick draws itself the first time the tile paints connected */
.ac-tick { flex: none; margin-left: auto; width: 22px; height: 22px; fill: none; stroke: #19c37d; stroke-width: 2.6;
  stroke-linecap: round; stroke-linejoin: round; }
.ac-tick path { stroke-dasharray: 24; animation: ac-tick .5s cubic-bezier(.3,1,.35,1) both .25s; }
@keyframes ac-tick { from { stroke-dashoffset: 24; } }

.ac-says { margin: 0; font-size: 12.5px; line-height: 1.55; color: var(--muted); }
.ac-do { display: grid; gap: 10px; }
.ac-quiet { font-size: 12.5px; color: var(--muted); }
.ac-good { margin: 0; font-size: 13px; color: #047857; }
.ac-bad { margin: 0; font-size: 12.5px; color: #ba1a1a; }
/* the paste form, opening under the buttons */
.ac-card .sg-how { align-self: flex-start; margin-top: auto; }
/* Each connector draws its own name. Inside a tile the name is already on the
   tile, so the second one is hidden — here only, where the tile provides it. */
.ac-do h2 { display: none; }
.ac-form { display: grid; gap: 12px; padding-top: 14px; border-top: 1px solid var(--line);
  animation: ac-open .35s cubic-bezier(.2,.8,.2,1) both; }
@keyframes ac-open { from { opacity: 0; transform: translateY(-8px); } }

@media (prefers-reduced-motion: reduce) { .ac-top *, .ac-card, .ac-card *, .ac-form { animation: none !important; transition: none !important; } }
`;
