# App Store listing — Vexa

Paste each block into App Store Connect → your app → the version's
*App Information* and *Prepare for Submission* pages. Counts in brackets are
what is written here; the limit is Apple's.

---

## Name  (30 max)

```
Vexa: Social Media Assistant
```
[28]

## Subtitle  (30 max)

```
Your social media, run for you
```
[29]

## Promotional text  (170 max — editable any time, without a new build)

```
Your first day is free: the whole team for 24 hours, and no card asked for.
Tell her what you want in plain words and she shows you her plan before she
does anything.
```
[163]

## Description  (4000 max)

```
Vexa is your social media virtual assistant. Tell her what you want in plain
words — English or Roman Urdu — and she works out what it means, shows you her
plan, and does nothing until you say go.

WHAT SHE DOES

• Plans your month: thirty days of posts, reels and stories, made around your
  business and your customers.
• Writes and makes them — captions, reels, photos and stories, in your voice.
• Posts at your time, every day, to the accounts you connect.
• Runs your ads on Facebook, Instagram and Google, inside the daily budget you
  set, and never a rupee more.
• Answers the comments on your posts and brings you the ones that matter.
• Finds buyers, writes to each from your own mailbox, and follows up.
• Reads your market and your competitors, and tests a campaign on a simulated
  audience before you spend.

HOW IT WORKS

Say it the way you would say it to a person: "find me 60 investors on Instagram
and email them in Karachi". She shows you what she understood — who, where, how
many, which city — and you change any of it with a tap. Nothing happens until
you say go.

YOUR FIRST DAY IS FREE

The whole team for 24 hours. No card, no payment method, nothing to cancel.
When the day ends Vexa stops until you choose a plan.

PLANS

• Research Assistant — $20 a month: she reads your market and tests every
  campaign before you spend.
• Content — $26 a month: your social media team, posting every day.
• The whole team — $32 a month: research, content, Meta and Google ads, and
  sales by email and phone.

Each purchase buys one month, or one year at $3 a month less. NOTHING RENEWS BY
ITSELF — there is no subscription to cancel and you are never charged again
unless you buy again. Payment is taken by the App Store with the method already
on your iPhone.

THE SAME ACCOUNT, EVERYWHERE

Vexa on your iPhone and Vexa on the web are the same account, the same work and
the same bill. Start on one, carry on with the other.

WHO IT IS FOR

Small businesses, studios, shops and founders who need a social media team and
do not have one. Ten minutes a week is enough; Vexa runs the rest.

Terms of use: velocityrides.app/vexa/terms
Privacy policy: velocityrides.app/vexa/privacy
```

## Keywords  (100 max, commas, no spaces)

```
social,media,manager,marketing,instagram,facebook,posts,content,ads,scheduler,business,reels,assistant
```
[101 — drop `assistant` if App Store Connect refuses it; it is already in the name]

## What's New in This Version  (4000 max)

```
The first Vexa for iPhone.

• Say what you want in plain words — English or Roman Urdu — and she shows you
  her plan before she does anything.
• Your first day is free: the whole team for 24 hours, and no card asked for.
• Plans, and days of extra work, bought straight from the App Store.
```

---

## App information

| Field | Value |
|---|---|
| Bundle ID | `com.vexavelocity.com` |
| Primary category | Business |
| Secondary category | Productivity |
| Age rating | 4+ (no objectionable content; answer **None** to every question) |
| Copyright | 2026 Berreto (Private) Limited |
| Support URL | https://velocityrides.app/vexa/support |
| Marketing URL | https://velocityrides.app/vexa/support |
| Privacy Policy URL | https://velocityrides.app/vexa/privacy |
| Contact email | **OWNER TO SET** — the business@ mailbox is not live yet |

## Screenshots (in `images/ios/`)

`01-home.jpg` … `06-content.jpg`, 1320×2868 — the 6.9" iPhone size, which is the
one App Store Connect requires. Apple scales these down for the smaller iPhone
sizes, so no second set is needed. Upload them in that order.

## App privacy — what this app actually does

Answer *Yes, we collect data from this app*, then:

| Data type | Used for | Linked to the user | Tracking |
|---|---|---|---|
| Email address | App functionality (account, sign-in, receipts) | Yes | No |
| Name | App functionality (the brief Vexa works from) | Yes | No |
| Purchase history | App functionality (turning the plan on) | Yes | No |

Nothing else: no location, no contacts, no photos, no identifiers, no
analytics, no advertising SDK. Answer **No** to App Tracking Transparency —
this app does not track.

## In-app purchases to create

All eleven are **one-time** purchases, because nothing in Vexa renews by itself.
Create them under this app and submit them **with the first build**, except the
first day: that one goes on sale last ("The first day at $0.99" in `README.md`).

| Reference name | Product ID | Type | Price |
|---|---|---|---|
| Research Assistant — one month | `vexa.research.month` | Non-Renewing Subscription | $19.99 tier |
| Research Assistant — one year | `vexa.research.year` | Non-Renewing Subscription | $203.99 tier |
| Content — one month | `vexa.content.month` | Non-Renewing Subscription | $25.99 tier |
| Content — one year | `vexa.content.year` | Non-Renewing Subscription | $275.99 tier |
| The whole team — one month | `vexa.all.month` | Non-Renewing Subscription | $31.99 tier |
| The whole team — one year | `vexa.all.year` | Non-Renewing Subscription | $347.99 tier |
| 5 credit days | `vexa.credits.5` | Consumable | $4.99 tier |
| 10 credit days | `vexa.credits.10` | Consumable | $9.99 tier |
| 20 credit days | `vexa.credits.20` | Consumable | $19.99 tier |
| Go Viral campaign credits | `vexa.viral.50` | Consumable | US base price $50 |
| The whole team — one day | `vexa.trial.day` | Non-Renewing Subscription | $0.99 tier |

The product id is what the backend reads the purchase off
(`backend/functions/src/studio/iap.ts`), so it must match exactly. The price
tier is the nearest Apple sells to our own figure — the app shows whatever the
store says it will charge, so the two can never disagree on screen.
