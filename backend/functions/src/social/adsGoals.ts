/**
 * What each goal of a Meta campaign needs before an ad can be bought for it.
 *
 * A chat needs a WhatsApp number on the Page, a sale needs a pixel that reports
 * purchases, a lead form needs Facebook's terms accepted and a privacy policy,
 * an install needs the app registered with Meta. Meta says so only once the
 * campaign is half made, in words nobody outside advertising understands, so it
 * is asked here first: before anything is drawn, and while the goal is still
 * being talked over.
 *
 * Nothing here writes or spends. `read` is one GET on the Marketing API.
 */
import { fetchPage } from '../sales/site';
import type { AdsConfig } from './ads';
import type { AdObjective } from './adsExpert';

export type MetaRead = <T>(path: string) => Promise<T>;

export interface GoalSetup {
  /** What is missing and what the owner does about it. Absent when an ad can be bought for this goal. */
  missing?: string;
  /** Meta's `promoted_object`: the thing the results are counted on. */
  promoted?: Record<string, string>;
  /** Lead forms are made as the Page, not as the person. */
  pageToken?: string;
  privacyUrl?: string;
  /** The Google Play listing an install ad opens. */
  storeUrl?: string;
  /** False when the app does not tell Meta about its installs: the ad is then bought, and judged, by taps. */
  counted?: boolean;
  /** Stops nothing, but the owner should know it. */
  note?: string;
}

/** The goals that need something set up; the others need a link at most. */
export const SETUP_GOALS = ['messages', 'leads', 'sales', 'installs'] as const satisfies readonly AdObjective[];

/** Which store a link opens, or null for an ordinary page. Pure. */
export function appStoreLink(url: string): 'play' | 'appstore' | null {
  const u = url.trim().toLowerCase();
  if (/^market:\/\//.test(u) || /(^|\/\/|\.)play\.google\.com\/store\//.test(u)) return 'play';
  if (/(^|\/\/|\.)(apps|itunes)\.apple\.com\//.test(u) || /^itms-apps:\/\//.test(u)) return 'appstore';
  return null;
}

/** The app a Google Play link is about, e.g. com.shop.app. Pure. */
const playId = (url: string): string | null =>
  appStoreLink(url) === 'play' ? (url.match(/[?&]id=([\w.]+)/)?.[1] ?? null) : null;

const isWebsite = (url: string): boolean => Boolean(url) && !appStoreLink(url) && !/(^|\/\/|\.)(wa\.me|whatsapp\.com)\//i.test(url);

/** The address of the privacy policy a page links to. Pure. */
export function privacyLink(html: string, base: string): string | null {
  for (const [, href, words] of html.matchAll(/<a\b[^>]{0,500}?href\s*=\s*["']([^"']{1,500})["'][^>]{0,500}>([\s\S]{0,500}?)<\/a>/gi)) {
    if (!/privacy/i.test(`${href} ${words}`)) continue;
    const url = URL.canParse(href, base) ? new URL(href, base) : null;
    if (url?.protocol === 'https:' || url?.protocol === 'http:') return url.toString();
  }
  return null;
}

/** What the lead form asks: the name and the number, which Facebook fills in itself, then the owner's own questions. Pure. */
export function formQuestions(ask: string[]): { type: string; key: string; label?: string }[] {
  const own = ask.map((label, i) => {
    // Asked for by name, these are filled in by Facebook too, so fewer people give up.
    const type = /^(your )?e-?mail( address)?\??$/i.test(label) ? 'EMAIL' : /^(your )?city\??$/i.test(label) ? 'CITY' : null;
    return type ? { type, key: type.toLowerCase() } : { type: 'CUSTOM', key: `question_${i + 1}`, label };
  });
  return [{ type: 'FULL_NAME', key: 'full_name' }, { type: 'PHONE', key: 'phone_number' }, ...own].filter(
    (q, i, all) => all.findIndex((o) => o.key === q.key) === i,
  );
}

const rows = async <T>(read: MetaRead, path: string): Promise<T[]> => (await read<{ data?: T[] }>(path)).data ?? [];

async function forMessages(read: MetaRead, cfg: AdsConfig): Promise<GoalSetup> {
  const page = await read<{ has_whatsapp_number?: boolean; has_whatsapp_business_number?: boolean }>(
    `${cfg.pageId}?fields=has_whatsapp_number,has_whatsapp_business_number`,
    // When Meta does not tell, the ad goes ahead and Meta decides.
  ).catch(() => null);
  if (page?.has_whatsapp_number === false && !page.has_whatsapp_business_number) {
    return {
      missing:
        'No WhatsApp number is linked to your Facebook Page, so nobody could message you from this ad. Link it in the Page’s settings on Facebook, under Linked accounts, and ask again.',
    };
  }
  return { promoted: { page_id: cfg.pageId! } };
}

/** Purchases a pixel reported over the last seven days, which is as far back as Meta tells. */
async function purchases(read: MetaRead, pixelId: string): Promise<number> {
  const since = Math.floor(Date.now() / 1000) - 7 * 86_400 + 600;
  return rows<{ data?: { value?: string; count?: number | string }[] }>(read, `${pixelId}/stats?aggregation=event_total_counts&start_time=${since}`).then(
    (stats) =>
      stats
        .flatMap((s) => s.data ?? [])
        .filter((e) => e.value === 'Purchase')
        .reduce((n, e) => n + Number(e.count ?? 0), 0),
    // Unreadable is not none: the ad goes ahead and Meta decides.
    () => 1,
  );
}

async function forSales(read: MetaRead, cfg: AdsConfig): Promise<GoalSetup> {
  if (!isWebsite(cfg.link)) return { missing: 'Sales are counted on your website. Write its address on the Ads page as the place the ads send people, and ask again.' };
  const pixels = (
    await rows<{ id: string; last_fired_time?: string; is_unavailable?: boolean }>(
      read,
      `${cfg.adAccountId}/adspixels?fields=id,last_fired_time,is_unavailable&limit=25`,
    )
  )
    .filter((p) => !p.is_unavailable)
    .sort((a, b) => Date.parse(b.last_fired_time ?? '') - Date.parse(a.last_fired_time ?? '') || 0)
    .slice(0, 5);
  if (!pixels.length) {
    return {
      missing:
        'Meta cannot see what is sold on your website: this ad account has no Meta pixel. Add one to the website (Shopify and WooCommerce have an official Facebook app for it), and ask again.',
    };
  }
  const sold = await Promise.all(pixels.map((p) => purchases(read, p.id)));
  const best = sold.indexOf(Math.max(...sold));
  if (!sold[best]) {
    return {
      missing:
        'Your website’s Meta pixel has not reported one purchase in the last seven days, and Meta finds buyers by learning from purchases. Make one test order on the website: if it is still not counted, the pixel is not set up for purchases.',
    };
  }
  return { promoted: { pixel_id: pixels[best].id, custom_event_type: 'PURCHASE' } };
}

async function forLeads(read: MetaRead, cfg: AdsConfig): Promise<GoalSetup> {
  const page = await read<{ access_token?: string; leadgen_tos_accepted?: boolean }>(`${cfg.pageId}?fields=access_token,leadgen_tos_accepted`);
  if (page.leadgen_tos_accepted === false) {
    return {
      missing:
        'Facebook’s terms for lead forms are not accepted for your Page yet. Open https://www.facebook.com/legal/leadgen/tos, choose the Page, read and accept them yourself, and ask again.',
    };
  }
  if (!page.access_token) {
    return { missing: 'Vexa may not make forms for your Facebook Page yet. Connect the ad account again on Connected accounts, with every permission left on.' };
  }
  const privacyUrl =
    cfg.privacyUrl ||
    (isWebsite(cfg.link)
      ? await fetchPage(cfg.link).then(
          (p) => privacyLink(p.html, p.url),
          () => null,
        )
      : null);
  if (!privacyUrl) {
    return { missing: 'A lead form collects names and numbers, so it must link to your privacy policy. Write the address of that page on the Ads page, and ask again.' };
  }
  return { promoted: { page_id: cfg.pageId! }, pageToken: page.access_token, privacyUrl };
}

async function forInstalls(read: MetaRead, cfg: AdsConfig): Promise<GoalSetup> {
  // shortcut: Google Play only. An iPhone app needs Apple's own counting (SKAdNetwork) on the campaign; add it when a customer has one.
  if (appStoreLink(cfg.link) === 'appstore') {
    return { missing: 'Installs can be the goal for Android apps on Google Play only. For an iPhone app, send people to a page on your website with the download button.' };
  }
  const apps = (
    await rows<{ id: string; name?: string; object_store_urls?: { google_play?: string }; advertisable_app_events?: string[] }>(
      read,
      `${cfg.adAccountId}/advertisable_applications?fields=id,name,object_store_urls,advertisable_app_events&limit=50`,
    )
  ).filter((a) => a.object_store_urls?.google_play);
  const wanted = playId(cfg.link);
  const found = wanted ? apps.filter((a) => playId(a.object_store_urls!.google_play!) === wanted) : apps;
  if (!found.length) {
    return {
      missing:
        'Meta does not know your app yet. At https://developers.facebook.com/apps register it, add Android with its Google Play listing, and allow this ad account to advertise it in the app’s advanced settings. Then ask again.',
    };
  }
  if (found.length > 1) {
    return { missing: `This ad account has more than one app (${found.map((a) => a.name ?? a.id).join(', ')}). Write the Google Play address of the one you mean as the link on the Ads page.` };
  }
  const [app] = found;
  const storeUrl = app.object_store_urls!.google_play!;
  // Without the Facebook SDK in it an app reports nothing, and Meta then sells taps only.
  const counted = Boolean(app.advertisable_app_events?.length);
  return {
    promoted: { application_id: app.id, object_store_url: storeUrl },
    storeUrl,
    counted,
    ...(counted ? {} : { note: 'Your app does not tell Meta when it is installed (it has no Facebook SDK), so this ad brings people to its Google Play page and counts taps, not installs.' }),
  };
}

/** What this goal needs in this account, read from Meta now. Throws only what Meta says when it cannot be asked. */
export async function goalSetup(goal: AdObjective, read: MetaRead, cfg: AdsConfig): Promise<GoalSetup> {
  switch (goal) {
    case 'messages':
      return forMessages(read, cfg);
    case 'sales':
      return forSales(read, cfg);
    case 'leads':
      return forLeads(read, cfg);
    case 'installs':
      return forInstalls(read, cfg);
    default: {
      if (!cfg.link) return { missing: NO_LINK };
      const store = goal === 'traffic' ? appStoreLink(cfg.link) : null;
      // Meta answers a store listing on a link ad with hard error 1487810, and the way it fails is the dangerous part:
      // the campaign is created and reads ACTIVE while the ad under it never runs. It cost a real run on 20 Nov 2026.
      return store
        ? {
            missing:
              `Meta will not send ad traffic to ${store === 'play' ? 'a Google Play listing' : 'an App Store listing'}: it accepts the campaign and then delivers nothing, which is worse than refusing it. ` +
              `Point the ads at a page on your own website instead — people can download from a button there — and change the address on the Ads page.${
                store === 'play' ? ' Or choose app installs as the goal.' : ''
              }`,
          }
        : {};
    }
  }
}

export const NO_LINK = 'Say where the ads should send people — your website or WhatsApp link — on the Ads page.';
