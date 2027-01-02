# Vexa app

(Vexa in the browser, on the same account, is the Chrome extension in [`extension/`](extension/README.md).)

Expo app for the Vexa mobile client, on the same Firebase project, accounts,
workspaces and payments as the web console: an account made here signs in on
the web, and a plan bought here shows up on that Billing page. `src/api.ts` is
the whole back end and carries no library — a callable is a POST with an ID
token, an ID token is a POST, a document is a GET and a query is a POST — so
nothing native has to be rebuilt to change any of it.

**The rule: no screen holds data.** Everything shown is derived from the
server, or from `src/store.ts` for the parts of the desk that are still local.
Every local feature books its work through one function, `record()`, which
writes the Activity line and raises the notification, so Activity, Usage and
Notifications can never drift from what actually happened.

What is *not* real yet: the outside world. She does not send a Gmail, search
Instagram or post to an account from the phone — that is the web desk's work,
and the platform approvals for it are still pending.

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

## Your voice, on your phone (2026-12-22)

Her voice is one thing; **yours** is another. `src/myVoice.ts` teaches the
phone what makes your voice yours and then reads every reel in it, with no
paid service anywhere and nothing sent away to be made.

It runs OpenVoice v2's two tone-colour models (MIT) through
`onnxruntime-react-native`. They land on the device once — 125 MB, then never
again — and everything after that is offline:

1. **Learn.** One recording you already gave *My media* becomes 256 numbers,
   your tone colour. That is the whole profile. It is not a recording and
   nothing can be played back from it.
2. **Speak.** `vexaVoiceWork` names the pieces the desk is waiting on and where
   its own read of each line sits. The phone repaints that read in your tone
   colour and uploads it; the desk cuts the reel again with your voice under
   it, through the `voiceMissing` sweep that already existed.

What changes and what does not: the words, the pace and the accent stay the
team's. The **timbre** becomes yours — the thing that makes a voice
recognisable as a person. Measured on two real speakers, the result moves about
half the distance from the read's voice to yours. It sounds like you reading
the line, not a recording of you saying it.

Why the models take audio and give audio back matters: there is no text, no
tokeniser and no phonemiser on the phone, which is the only reason a phone can
run this at all. The server keeps making the neutral read it always made.

The arithmetic underneath — WAV in and out, the 24 kHz → 22.05 kHz resample,
and the spectrogram both models read — is `src/audio.ts`, pure and checked
without a phone by `node scripts/check-audio.mjs` (the FFT against a plain DFT,
a tone peaking in its own bin, VITS's frame count, the WAV round-trip).

A phone has no audio decoder JavaScript can reach, so the desk converts both
the reference recording and its own read to plain WAV with the ffmpeg it
already has for the reels. WAV is the only container this app understands, on
purpose.

## The screens behind the drawer

Every row in the drawer, every tile on home and every tab goes somewhere real,
with the whole flow in place — create, read, update, delete, and the states a
real network has.

| Destination | What works |
|---|---|
| **Ask Vexa** (the home box) | Type what you want in your own words, English or Roman Urdu — "find me 60 investors on instagram and gmail se email bhejo in Karachi". She shows what she understood (who, where, how many, which city — each tappable to change), her plan, then does it: finds the people, drafts the message, sends on your word. Content, ads and research asks make real drafts, draft campaigns and briefs instead. |
| **Research Team** | Your market as the launch read found it; **what is going viral** — she goes and watches the most-watched short videos in your market, takes each one apart (first three seconds, every beat, words on screen, how it cuts) and shows what she learned, which is what sets how your own reels are cut; and a campaign tested on a simulated audience for nothing. Paste a link and she studies that one. |
| **Content Team** (also the Content tab) | Everything the team has written, waiting work first. Open a piece: its cover, its hook, what it says, the caption and hashtags — then approve it, post it now, send it back with a note in your own words, or throw it away. Same `socialPosts`, same callables as the web desk. |
| **Ads Expert** | What is running, what the week cost and what it bought, each campaign's verdict and who it talks to. Fetch the latest figures, pause, start again, end for good. Designing a campaign stays on the web desk; **Campaign ideas** is the screen a new ad actually starts from. |
| **Sales Team** (also *Outreach*) | Everybody the agent found and the email it wrote to each. Read it, change the words, approve and send — or skip. Replies are shown with the answer she drafted, sent only when you press send. Mark won or lost. Nothing ever goes out unread. |
| **My media** | Your own pictures and videos out of the camera roll, and your voice: record a line and the team reads those exact words in it. Then **Vexa reads in your voice** — your phone learns your tone colour from one recording and reads every waiting piece in it, offline, with a progress meter per piece and a "forget my voice" that takes the 125 MB back. |
| **Connected Accounts** | Which platforms are connected, and the connect itself. This is one of the three things a browser is still needed for: Meta, Google and TikTok all insist their own consent screen is the one you see. |
| **Product Hunt** | What is worth selling where you are, and the vendors who stock it. Every figure is one a page stated — a price nobody published shows as “—”, and there is no sales estimate anywhere, because nobody publishes one that is real. |
| **Make me Learn** | The standing instructions your whole team reads on every job: what you want out of this, the rules, and what must never happen. Plus the three switches that matter away from a desk — does the team work each day, may it post without asking, and a story every day. |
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
src/myVoice.ts                 your voice — the two models, the profile,
                               and the read repainted on the device
src/audio.ts                   WAV, resampling and the spectrogram, pure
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

The app asks for **no permissions at all** except the one billing needs:
`expo-iap` declares `com.android.vending.BILLING` in its own manifest, which is
what lets the Play sheet open. No camera, microphone, location, contacts or
photo library, so there is not a single usage-description string to justify to
a reviewer. `expo-file-system` arrives as someone else's dependency and drags
in the two external-storage permissions; `blockedPermissions` takes them back
out so the Play listing stays honest.

**Expo Go runs everything but buying.** `expo-iap` is native, so there is no
store behind it in Expo Go: `canBuyInApp()` answers false, the sheet says so
instead of crashing, and every other screen — sign-in, the plans, the free day,
the desk — works as it will in a build. `npx expo start` is still the cheapest
way to see the app.

Still owed before a store will take it: an EAS project (`eas init`), an App
Store Connect app record and a Play Console listing, the eleven in-app products
(see *Before the first real rupee*), and the privacy policy URL both stores
ask for.

## Real, and not yet real

**Real now.** Sign-in and sign-up (Firebase email and password, the web
console's own accounts); the email code that proves an address
(`studioSendEmailCode` / `studioVerifyEmailCode`); the three plans and their
prices, mirrored in `src/plans.ts` from the server (the website's price clock
stays out: the stores sell at fixed prices); buying a plan, a year or a pack of credit
days through the app stores (`src/iap.ts` -> `studioIapConfirm`); the first
day (`studioAppTrial`, or `vexa.trial.day` once a store sells it); the workspace a first payment opens
(`studioCreateWorkspace`); the brief Vexa works from (`studioSaveBusiness`);
the payment history, read back from `studioPayments`; and this month's work as
a share of the allowance (`studioUsage`).

**The desk screens are real too (2026-12-21).** Content, Ads, Sales, Research,
Product Hunt and Make me Learn each read the same documents the web console
reads and call the same callables it calls — so a piece approved on the phone
is approved on the desk, pausing a campaign here pauses it at Meta, and an
email sent here is the email that leaves the mailbox. The six demo screens that
stood in for them (`ContentAgent`, `AdsAgent`, `SalesAgent`, `ResearchAgent`,
`Outreach`, `MakeMeLearn`), which held their work in `src/store.ts` and were
never routed, have gone with them.

**No browser opens on its own any more.** `openVexa` (now `src/web.ts`,
previously `LiveDesk.tsx`) is down to the three things a browser is genuinely
needed for: granting another company permission on its own consent screen
(Meta, Google, TikTok, Threads), a file that has to be dropped from a computer
(the LinkedIn connections export), and the public pages — terms, privacy,
support. An X campaign is the one piece of work that still finishes on the web,
and Ask Vexa now *offers* that hand-off in a line of text instead of jumping
there mid-chat.

What is still local: `src/store.ts` holds the session, the plan and the home
screen's own counters, each marked `shortcut:` with the collection it should
read.

Two things to know: the session lives in memory only, so closing the app signs
out (`expo-secure-store` is the fix, and it needs a native rebuild); and Google
and phone sign-in were removed from the sign-in screen because neither worked
— Google needs OAuth client ids for this bundle id, and phone needs Play
Integrity and an APNs key.

## Paying: the stores, not a card

Apple (3.1.1) and Google (Payments policy) both require their own billing for a
subscription used inside an app, and a Pakistan-storefront app qualifies for
neither the US link-out nor alternative billing. The owner chose to pay the
store cut (2026-11-29), so the card screen this app used to have is gone and
every purchase goes through the store's own sheet — which is still *inside*
the app: no page is left and no browser is opened.

`components/PayCard.tsx` is the one buying screen, opened by Billing to pay for
another month, by Plans to take a plan and by Usage to buy credit days. It
signs the customer in if needed, then hands over to `src/iap.ts`.

**Nothing auto-renews**, because nothing in Studio does: each purchase buys one
day, one month, one year, or a pack of days, and then stops. So all eleven are
one-time purchases — Apple non-renewing subscriptions and Play one-time
products — consumed once granted so the next month can be bought the same way.
That also means there is no store subscription to keep in step with, no renewal
notifications to receive, and nothing for the customer to cancel.

The ids are built in `src/plans.ts` and mirrored in
`backend/functions/src/studio/iap.ts`:

| Product | Id |
|---|---|
| A plan, monthly | `vexa.research.month`, `vexa.content.month`, `vexa.all.month` |
| A plan, yearly | `vexa.research.year`, `vexa.content.year`, `vexa.all.year` |
| The first day | `vexa.trial.day` |
| Credit days | `vexa.credits.5`, `vexa.credits.10`, `vexa.credits.20` |
| One reel campaign ($50 credit) | `vexa.viral.50` |

The price shown is the **store's** own (`fetchProducts`, `displayPrice`) in the
customer's currency, falling back to our USD and PKR figures only when the
store will not answer.

### What makes it real, and not the phone's word for it

`studioIapConfirm` is the only thing that grants a plan, and it believes the
store rather than the app:

- **Apple** — `purchaseToken` is the StoreKit 2 signed transaction. The
  certificate chain that signed it travels inside it, so it is verified against
  Apple's own root, which is pinned in `studio/iap.ts`. A chain that verifies
  perfectly but ends anywhere else is refused, which is exactly what a forged
  receipt looks like; there is a test for it. **No Apple credential is needed.**
- **Google** — the token is opaque, so it is read back from the Play Developer
  API with the functions' own service account.
- The product that is sold is the one the *store* named, the purchase is
  recorded as one `studioPayments` row per store order (so a replay credits
  nothing twice), and the grant runs through `decideStudioPayment` — the same
  path a card payment or a bank transfer takes.
- A purchase is never finished until the backend has granted it, so money taken
  for a plan that failed to arrive is recovered the next time the customer is
  here (`syncOwnedOnce`, from `hydrate`). There is a **Restore** button too.

A bank transfer still sits beside all this on the web, as it always did.

### The first day

24 hours of the whole team, once per account ever, wherever it was taken. The
website sells it for a dollar. In the app **the store decides**: while neither
lists `vexa.trial.day` the day is free and asks for nothing at all
(`studioAppTrial`), and from the moment one sells it, that store's own price is
asked for there. Taking the product off sale makes the day free again.

The two never meet twice. Before a day or a plan is sold, `beforePaying`
(`src/money.ts`) asks the server to open whatever this account has already paid
for, on the website or here, so nobody is charged for what they have. It also
proves the address first, because a workspace opens only on a proved one. And
should two payments meet before there is a workspace, the dearer one opens it
and the other becomes credits (`addPrepaid`, `studio/plans.ts`).

## Before the first real rupee

1. **App Store Connect** — the seven non-renewing subscriptions and four
   consumables above, under `com.vexavelocity.com`, submitted with the first
   build. A product that is not approved cannot be bought, and review will try.
2. **Play Console** — the same eleven as one-time products, plus Setup, API
   access: link this GCP project and invite the functions' runtime service
   account with *View financial data*. Until that is done `studioIapConfirm`
   refuses with "We cannot reach Google Play" and logs why — it never tells a
   paying customer their purchase was bad.
3. `studioIapConfirm` and `studioAppTrial` are new callables, so after the
   deploy they need the `allUsers` run.invoker binding or the app gets a bare
   401 with no function log.
4. **Nothing about Stripe is needed for the app any more** — no publishable
   key, no `payment_intent.succeeded`, and no "raw card data APIs" on the
   account. That rail was deleted with the card screen; the web's hosted
   Checkout is untouched.

Still open: store test purchases (Apple Sandbox, Play licence testers) are
honoured and marked `sandbox: true` on the payment row, because review buys in
sandbox and a refusal would fail it; a refund is not clawed back; and no
purchase has yet been made on a real device, because the store products do not
exist yet.
