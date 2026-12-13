import { STUDIO_TRIAL_USD, STUDIO_YEAR_SAVING_USD, studioUsd } from '@/lib/studio';
import s from '@/app/studio/studio.module.css';
import site from './site.module.css';
import { PriceCountdown } from './PriceCountdown';
import { StudioPlans } from './StudioPlans';

/**
 * Velocity Studio's pricing and questions — the same on the homepage and on
 * /studio, so a price or an answer is changed in one place. Prices come from
 * lib/studio.ts, which the server's plan checks mirror.
 */

export const STUDIO_FAQ = [
  {
    q: 'What happens in the first hour?',
    a: 'The team reads your market: what you told us at sign-up, anything you type into the first box, and any links you add. It searches who else sells what you sell, runs a pre-launch audience test with a simulated panel of customers, then plans your month from what it found.',
  },
  {
    q: 'Do I need to know anything about marketing or tech?',
    a: 'No. You answer five questions about your business, connect your Instagram and Facebook with one sign-in — and your LinkedIn and X with one more each — and the team starts. You can tell any agent what you want in plain words.',
  },
  {
    q: 'Will it post without asking me?',
    a: 'Only if you say so. On day one you choose once: every piece waits for your Approve, or finished pieces go straight out at the time you pick. Either way you can open the calendar and change any day before it goes out.',
  },
  {
    q: 'What does the Meta Ad Expert do on its own?',
    a: 'It launches ads inside the daily limit you set, then reads the cost, the conversions and the ROAS every day. Winners keep running and get more budget, losers are paused, and a tired ad gets a fresh creative — or it asks you first, if you prefer.',
  },
  {
    q: 'Does it do my website’s SEO?',
    a: 'It audits it. Vexa reads your pages, your robots.txt and your sitemap, and hands you the exact thing to add and the exact place to add it — titles, descriptions, headings, schema, internal links, speed. It never edits your website itself: you, or your developer, paste the changes in. Nothing of yours is touched without you doing it.',
  },
  {
    q: 'And search ads — Google, Bing?',
    a: 'Same bargain. Vexa writes the search-marketing plan: the keywords worth buying, the ones to exclude, the headlines and descriptions inside each platform’s limits, which page each ad should land on, and what a sensible daily budget is. You run it in your own ad account, so your money and your account stay yours.',
  },
  {
    q: 'Which accounts can it post to?',
    a: 'Instagram (a Business or Creator account), the Facebook Page it is linked to, your LinkedIn company Page, your X account, and your YouTube and TikTok accounts. Instagram, Facebook, LinkedIn and X go out on their own — X through Buffer, X’s own partner, so there is no per-post charge; TikTok arrives ready and goes out with one tap from you, because TikTok asks for a person’s yes. The Meta Ad Expert works with your own Meta ad account.',
  },
  {
    q: 'Is the music safe to use?',
    a: 'Yes. Reels use public-domain tracks, or music you add yourself. Instagram’s own trending sounds can’t be added by any app, so the team lists them for you to add when you post.',
  },
  {
    q: 'How do I pay?',
    a: `By debit or credit card, or by bank transfer — for a month, for a year at $${STUDIO_YEAR_SAVING_USD} a month less, or one day for $${STUDIO_TRIAL_USD} to see it work first. A card starts it at once; with a transfer you send the payment and upload the screenshot, and it starts as soon as that is checked.`,
  },
  {
    q: 'Can I stop?',
    a: 'Any time. A monthly plan runs month to month: if you don’t pay for the next month, the team simply pauses and nothing is posted after that. A yearly plan runs for the year you paid for.',
  },
];

export function StudioPricing({ heading = 'Pay for what you use. Nothing else.' }: { heading?: string }) {
  return (
    <section id="pricing" className={`${site.section} ${site.light}`}>
      <div className={site.wrap}>
        <div className={`${site.sectionHead} ${site.center}`}>
          <span className={site.eyebrow}>Pricing</span>
          <h2 className={site.h2}>{heading}</h2>
          <p className={`${site.lead} ${site.center}`}>
            Every plan can start with one day for {studioUsd(STUDIO_TRIAL_USD)}. Pay monthly and stop any time, or pay
            for a year and save ${STUDIO_YEAR_SAVING_USD} every month.
          </p>
        </div>
        <PriceCountdown />
        <StudioPlans />
        {/* Cards went live on 2026-11-12; saying "bank transfer" alone sends people looking for a bank app they do not need. */}
        <p className={s.payNote}>Pay by debit or credit card, or by bank transfer.</p>
      </div>
    </section>
  );
}

export function StudioFaq() {
  return (
    <section className={site.section}>
      <div className={site.wrap}>
        <div className={`${site.sectionHead} ${site.center}`}>
          <span className={site.eyebrow}>Questions</span>
          <h2 className={site.h2}>Before you start</h2>
        </div>
        <div className={s.faq}>
          {STUDIO_FAQ.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
