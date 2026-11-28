# Vexa app — UI only

Expo app for the Vexa mobile client. It is **frontend only**: nothing is wired
to an API, auth or Firebase — but nothing is faked inside a screen either.

**The rule: no screen holds data.** Everything shown is derived from
`src/store.ts` — real timestamps rendered through `timeAgo()`, credits counted
out of a ledger, ad estimates worked out from your own campaign history, the
drawer ring counted from today's jobs. Every feature books its work through
one function, `record()`, which spends the credits, writes the Activity line
and raises the notification, so Activity, Usage and Notifications can never
drift from what actually happened. Ask her for content on the home screen and
the drafts really appear in the Content Team calendar; ask for ads and a draft
campaign is really waiting in Ads Expert.

What is *not* real: the outside world. She does not send a Gmail, search
Instagram or post to an account — that needs a backend and the platform
approvals that are still pending.

## The flow

```
Splash  ->  How it works (3)  ->  Sign in  ->  App shell  ->  every feature
```

* **Splash** — the mark, the name, Vexa rising, and she *says* one line out
  loud: "I am Vexa, your social media manager and Ad Expert for Facebook,
  Instagram and Google." It holds for **at least five seconds and never cuts
  her off mid-sentence** (hard cap 13s). The line also types itself out beside
  a waveform, so a muted phone loses nothing. Tap anywhere to skip.
* **How it works** — one job a page, spoken aloud as you reach it: "I create
  your content and manage your social media", "I run your ads on Facebook,
  Instagram and Google", "I answer your customers and close your sales". Each
  page is a drawn scene (`components/Scenes.tsx`) inside a glass arena, with
  the platforms she works through orbiting the rim, one short line, and a pill
  that replays her voice. Skip is top right, facing her mark; Get started is
  bottom right under it.
* **Sign in** — Continue with Google, or +92 phone then a 6-box OTP.
* **App shell** — header, tab bar (Home · Activity · Content · Profile), left
  drawer, and a pushed detail that slides in from the right.

## Her voice

`src/voice.ts` scores every system voice and always picks a **female** one.
The trap it solves: the voice list is empty on the first call and every
platform's *default* voice may be male — on this machine it is "Microsoft
George" — which is exactly how she ended up sounding male. It now waits for
the list, scores it (female names up, male names heavily down, English
preferred), and caches only a successful pick. She never goes silent: a phone
with nothing but male voices still gets her line, pitched up. On-device
(`expo-speech`), no key, nothing leaves the phone.

## The screens behind the drawer

Every row in the drawer, every tile on home and every tab goes somewhere real,
with the whole flow in place — create, read, update, delete, and the states a
real network has.

| Destination | What works |
|---|---|
| **Ask Vexa** (the home box) | Type what you want in your own words, English or Roman Urdu — "find me 60 investors on instagram and gmail se email bhejo in Karachi". She shows what she understood (who, where, how many, which city — each tappable to change), her plan, then does it: finds the people, drafts the message, sends on your word. Content, ads and research asks make real drafts, draft campaigns and briefs instead. |
| **Outreach** | Everyone she found, what state each is in, the messages she reuses, and every search she has run. Add people by hand, move them through found → written to → replied → won, turn one into an enquiry for the Sales Team. |
| **Research Team** | Ask a question → a four-step job with a progress ring → a saved brief. Open, rename, copy, delete. Market bar chart. |
| **Content Team** (also the Content tab) | Week strip, five filters, cards per piece. New/edit piece: format, accounts, caption ("Let Vexa write it"), hashtags, day, time. Approve, schedule, duplicate, delete. Posted pieces show views/likes/comments. |
| **Ads Expert** | Today's spend ring against the daily budget, blended ROAS, campaign cards with 7-day bars. Four-step build: goal → audience → budget (PKR/day) → creative, then launch. Pause, resume, edit, delete, and a "why it costs what it costs" note. **Its first load fails on purpose** so the retry path is a real screen. |
| **Sales Team** | Pipeline stats, stage filters, enquiry cards. One enquiry: call/WhatsApp, stage chips, worth, conversation with a composer, "Let Vexa reply" (typing dots), notes, mark won/lost, delete. Add an enquiry by hand. |
| **Connected Accounts** | Five platforms, a connect flow that shows the permissions first and then runs a four-step job, sync-all, per-account permissions, disconnect with a warning. **YouTube refuses the first attempt** so the failure and retry are real. |
| **Make me Learn** | What she knows (ring), train her (job), her voice and always/never chips, add a rule / link / file, edit, delete, and "try her out" — ask a question and she answers using your rules. |
| **Usage** | Credits ring and meter, per-agent breakdown, 7-day bars, price list, auto top-up switch, buy a pack. |
| **Billing** | Plan card, card list (add with validation, make primary, remove), bank transfer with the account details and an "I have paid" form, invoices, billing details. |
| **Vexa Pro / Subscription** | Monthly–yearly toggle, three plans, change plan, cancel, FAQ. |
| **Activity tab** | What she is doing now, counters, agent filters, a timeline rail, load earlier. |
| **Profile tab** | You, your business, her voice, what she may do unattended, notifications, language, look, account rows, log out, delete account. |
| **Notifications** (the bell) | Unread filter, mark read, mark all, remove, clear all; tapping one opens the screen it came from. |
| **Your plan** (the home goal box) | Say a goal → she thinks → a four-point plan you can switch on and off, what it costs, "let her start". |

## Look and motion

Apple-style glass everywhere: `components/Glass.tsx` is one frosted pane —
`expo-blur` behind, a diagonal sheen, a hairline rim. On Android that pane is
tinted but not blurred, because expo-blur only blurs there when every pane is
handed a `BlurTargetView` to sample; the sheen and the rim carry the look. `components/Backdrop.tsx`
is the slowly breathing light the glass refracts. One rule: **never wrap a
video in `Glass`** — on the web a backdrop filter over a video smears it, so
the story film has a plain bordered frame.

`components/kit.tsx` holds everything the screens are built from, and
everything in it moves: an indeterminate **loading bar**, shimmering
**skeletons**, a **slow-connection** note that appears when a wait outlasts
1.3s, a failure card with **try again**, **round progress rings** that draw
themselves, **meters** with a shimmer, **count-ups**, **bars** that grow out of
the floor, staggered list rows, spring **sheets**, a popping **dialog**, a
**toast**, **typing dots**, a pulsing **FAB** and sliding **segments**.

`src/net.ts` is the pretend network those states come from: `useLoad`,
`useAction` and `useSteps`. `src/store.ts` is the data — one module-level
object with a subscribe/commit pair, so something you add on one screen is
still there when you come back from another.

```
App.tsx                        splash -> story -> auth -> app, cross-faded
src/theme.ts                   colours, glass tokens, IS_PRO
src/anim.ts                    useEnter (fade/rise/pop), useLoop (float/breathe)
src/store.ts                   the data, the credit ledger, record(), and
                               every derived number the screens show
src/intent.ts                  what she makes of a sentence, who she finds,
                               what she writes
src/net.ts                     fake loads: loading / slow / failed / retry
src/voice.ts                   her voice — female only
src/screens/SplashScreen.tsx   the mark, the bar, and her one spoken line
src/screens/StoryScreen.tsx    Content / Ads / Sales, each spoken aloud
src/screens/AuthScreen.tsx     Google + phone OTP
src/screens/AppShell.tsx       header, tabs, drawer, pushed detail
src/screens/HomeScreen.tsx     the agent stage and the goal box
src/screens/routes.tsx         which title means which screen
src/screens/*Agent.tsx         Research / Content / Ads / Sales
src/screens/ConnectedAccounts.tsx  connect, permissions, disconnect
src/screens/MakeMeLearn.tsx    rules, training, try her out
src/screens/Usage.tsx          credits
src/screens/Billing.tsx        cards, bank transfer, invoices
src/screens/ProPlans.tsx       plans and billing period
src/screens/ActivityScreen.tsx what she did
src/screens/ProfileScreen.tsx  you, your business, her limits
src/screens/NotificationsScreen.tsx
src/screens/GoalPlan.tsx       the goal box answered with a plan
src/screens/Pane.tsx           stand-in for anything not yet designed
src/components/kit.tsx         every shared piece, all animated
src/components/Scenes.tsx      the three drawn welcome scenes
src/components/Glass.tsx       the frosted pane
src/components/VexaProgress.tsx  the drawer's live ring + bar
src/components/Backdrop.tsx    ambient light
src/components/VexaStage.tsx   pedestal, beam, rings and the floating figure
src/components/Drawer.tsx      left drawer, rows stagger in
src/components/Avatar.tsx      Vexa's face
src/components/Icons.tsx       line icons
src/components/BrandMarks.tsx  Google / Instagram / Meta / YouTube / TikTok / WhatsApp
```

## Running it

```
npm install
npm run web      # the UI in a browser via react-native-web
npm start        # Expo dev server for a device
npm run typecheck
npm run check     # typecheck + the intent reader's own cases
```

`scripts/check-intent.mjs` is the one real test: it feeds fourteen sentences
to `src/intent.ts` and asserts what she takes from each, because the words
overlap in traps ("research" contains "search", "boost my post" is an ad not a
post, "write my content" is the calendar but "write to shops" is outreach).

Metro's file watcher does not pick up edits in a git worktree on this machine —
restart the dev server after changing a file.

## On a phone

Vexa is its own app on both stores, sharing nothing with the rides app
(`com.velocityridzpk.app`). Its package name and iOS bundle id are both
**`com.vexavelocity.com`**.

```
npx eas init                       # once, by a human: mints this app's own EAS project
npx eas build --profile preview    # an APK you can sideload / an .ipa for registered devices
npx eas build --profile production # an .aab for Play and an .ipa for App Store Connect
```

The native projects are generated, never authored: `npx expo prebuild` writes
`android/` and `ios/` out of `app.json`, and both are gitignored. So anything
that has to reach `AndroidManifest.xml` or `Info.plist` — the package name, an
icon, the splash, a permission — is an edit to `app.json` and nothing else.

The app asks for **no permissions at all**: no camera, microphone, location,
contacts or photo library, so there is not a single usage-description string to
justify to a reviewer. `expo-file-system` arrives as someone else's dependency
and drags in the two external-storage permissions; `blockedPermissions` takes
them back out so the Play listing stays honest.

Still owed before a store will take it: an EAS project (`eas init`), an App
Store Connect app record and a Play Console listing, and the privacy policy URL
both stores ask for.

## Real, and not yet real

Vexa is the same product as the web console, on the same project, accounts and
documents: an account made in the app signs in on the web, and a payment made
here shows up on that Billing page. `src/api.ts` is the whole back end and
carries no library — a callable is a POST with an ID token, an ID token is a
POST, a document is a GET and a query is a POST — so nothing native has to be
rebuilt to change any of it.

**Real now.** Sign-in and sign-up (Firebase email and password, the web
console's own accounts); the email code that proves an address
(`studioSendEmailCode` / `studioVerifyEmailCode`); the three plans and their
prices, mirrored in `src/plans.ts` from the server, with this customer's own
price clock (`studioPriceClock`); the free day, which holds half a dollar on a
real card and gives it back (`studioTrialVerify` / `studioTrialStart`); paying
by card (`studioCardPay` prices it, the card goes phone-to-Stripe, the webhook
turns it on); credit days, bought the same way at a dollar a day; the workspace
that a first payment opens (`studioCreateWorkspace`); the brief Vexa works from
(`studioSaveBusiness`); the payment history, read back from `studioPayments`;
and this month's work as a share of the allowance (`studioUsage`).

**Not real yet, and not pretending to be.** The desk screens — Content, Ads,
Sales, Research, Outreach, Make me Learn, Activity, the bell, Connected
Accounts — still keep their work in `src/store.ts`. What changed is that the
invented *data* is gone: no Berreto Studio, no Hassan Zahir, no 18,400
followers, no winter-drop reel, no market reading. Those lists start empty, so
an empty screen means the feature is unfinished rather than that a demo
business is being shown. Every one of them is marked `shortcut:` with the
collection it should read. The local credit ledger is the same: the server
counts a month as a percentage and sells days, so that meter went with it.

Two things to know: the session lives in memory only, so closing the app signs
out (`expo-secure-store` is the fix, and it needs a native rebuild); and
Google and phone sign-in were removed from the sign-in screen because neither
worked — Google needs OAuth client ids for this bundle id and phone needs Play
Integrity and an APNs key.

## Paying
The card is typed **in the app** and charged there and then — nobody is sent to
a web page (owner, 2026-11-27). `components/PayCard.tsx` is the one payment
screen, opened by Billing to renew, by Plans to change plan and by Usage to buy
credits: card number, name on card, expiry, CVC, one Submit, and an answer. The
plan goes on when the answer is yes; when it is no the payment stays in the
history as **Refused** with the bank's reason, and nothing is turned on.

The card is checked on the phone first — the Luhn checksum, the month, the
expiry, the CVC length (4 digits on an Amex) — so a typo is answered at once
rather than by the bank. What is kept of a card is `Visa •••• 4242`: the brand
and the last four, never the number, which is why a payment row is safe to show
to anybody.

A bank transfer sits beside it as it does on the site: the account from `BANK`,
a transaction id, and a human who checks it inside a day.

All of it is in `store.ts` — `cardBrand`, `luhn`, `cardFault`, `chargeCard`,
`planPrice` (a year is `$3` a month less, mirroring the backend's
`YEAR_SAVING_USD`), `pkr`, `startPayment`, `approvePayment`, `refusePayment`.
`approvePayment` writes the receipt and turns on what was bought: a month on
top of days still owed, never back-dated once the plan has lapsed, never twice,
and never on a payment that was refused. `npm run check` asserts all 32 of
those rules. One history, `db.payments`, is what Billing lists — card and
transfer, approved, refused, and still being checked.

## What is real, and what it needs

A **plan** is charged for real. Submit does three things: `studioCardPay`
prices the plan on the server and makes a PaymentIntent, the card goes from the
phone straight to Stripe (`src/stripe.ts`, publishable key, two posts), and
Stripe's answer decides the screen. The money is then recorded by
`studioStripeWebhook` on `payment_intent.succeeded` — never by the phone saying
it went well — which is what keeps a patched app from granting itself a plan.
The amount is the server's for the same reason: a client that names its own
price can be told to charge a penny.

Paying needs the customer's **Velocity account**, the same email and password
as the web console, asked for in the sheet the first time. `src/api.ts` carries
no Firebase library: a callable is a POST with an ID token, and an ID token is a
POST to Google's sign-in endpoint. The token lives in memory for its hour and
is never written to disk, so closing the app signs out.

A **credit pack** is still the pretend answer (`chargeCard`), because the app's
packs — 500/1,500/5,000 credits — are not the server's credit days at $1 each.
There is nothing to charge them against until they exist in `studio/plans.ts`.

### What the customer has, in one place

`db.me.access` is `'none' | 'trial' | 'paid'`, with `renewing` beside it and
`renews` saying when it ends. Everything that used to claim the customer was on
Pro — a hardcoded `IS_PRO` in `theme.ts` — now reads it: the drawer's pill and
account row, the Billing plan card, the Plans header, and whether the free day
is offered at all. `approvePayment` is the only thing that sets it (a payment of
nothing is the free day; anything else was bought), and `cancelPlan` stops the
renewal without taking away what was paid for.

The app opens where a real customer opens: **signed up, last month lapsed**, so
the free day and the card are both in front of them. Change `access` in
`store.ts` to walk in as a paying customer instead.

### The free day

The first day is free and takes no money, but it does take a real card (owner,
2026-11-27 — it replaces the dollar the trial used to cost). `studioTrialVerify`
makes a **manual-capture** PaymentIntent, the app confirms it with the card, and
the card comes back `requires_capture`: an authorisation sitting on it. That one
answer proves more than a dollar did — the number is real, the issuer will let
it pay, and there is something on it. `studioTrialStart` then reads the hold
back from Stripe with our own key, **cancels it**, and starts 24 hours of the
whole team. Nothing is captured, so no statement ever shows a payment.

Two things worth knowing: the hold is **$0.50**, because that is Stripe's floor
for a USD authorisation — a rupee, or a cent, is not an amount it will accept —
and one free day per account, ever, kept by `trialUsedAtMs` written in the same
transaction as the record of it. A card check is never a purchase: the webhook
ignores any intent marked `kind: verify`, whatever became of the hold.

Before the first real rupee:

- `STRIPE_ENV` needs `STRIPE_PUBLISHABLE_KEY` beside the secret and webhook
  keys, and the webhook endpoint must listen for **`payment_intent.succeeded`**
  as well as `checkout.session.completed`. Both rails are then recorded once:
  a completed Checkout raises both events, so an intent is only credited when
  it carries `metadata.via = 'app'`.
- Stripe must enable **raw card data APIs** on the account — free for test
  mode, a PCI **SAQ D** for live. If live is refused, swap `src/stripe.ts` for
  `@stripe/stripe-react-native` (its `CardField` keeps the number inside the
  SDK) and nothing else moves.
- `studioCardPay` is a new callable, so after the deploy it needs the
  `allUsers` run.invoker binding or the app gets a bare 401 with no function
  log.
- **3-D Secure is not handled.** A card whose bank wants to check the payment
  comes back `requires_action`; the sheet says so and suggests another card or
  a transfer. That is the common case in Europe and will become common in
  Pakistan, so it is the next thing to build.
- An unverified email stops a payment, and now has its own step: the backend
  refuses to park a plan on an unproved address, so the sheet sends a 6-digit
  code (`studioSendEmailCode`), takes it back (`studioVerifyEmailCode`) and
  then refreshes the ID token, because the claim it just set is not in the
  token already in hand.
- The app's own plan state is still local: a real payment turns the plan on in
  `db` and on the server, but the app does not yet read `workspaces/{wid}`, so
  it cannot tell the customer what the server thinks they have.
