# The store kit

Everything a human has to paste or upload to put Vexa on both stores, in one
place. Nothing here is generated at build time; it is written to be read and
used by the person doing the submission.

| File | What it is |
|---|---|
| `listing-play.md` | Every Google Play field, ready to paste, with the content-rating and data-safety answers that fit this app |
| `listing-appstore.md` | Every App Store Connect field, plus the eleven in-app products to create |
| `review-notes.md` | What to tell each reviewer so they can get past the sign-in and test a purchase |
| `images/play/` | Icon (512×512), feature graphic (1024×500) and six phone screenshots (1242×2208) |
| `images/ios/` | Six 6.9" iPhone screenshots (1320×2868) |

The screenshots are the real app, captured from the running build at each
store's own pixel size — not mock-ups. They were taken with the desk empty,
which is what a new customer sees on their first day.

## The build

Android `.aab`, Vexa 1.0.0 (versionCode 2), built on EAS:
https://expo.dev/accounts/berreto/projects/vexa/builds/b8bb5aeb-024d-4c6c-85b7-e93fc471c487

iOS has no build yet: EAS cannot make one without an Apple sign-in, which needs
the owner's Apple ID and its two-factor code. One interactive run does it:

    cd apps/vexa
    npx eas build --platform ios --profile production

Sign in when asked, and EAS registers `com.vexavelocity.com`, makes the
distribution certificate and the provisioning profile, and keeps them for every
build after.

## Where the two consoles actually stand (2026-11-29)

### Google Play — app created, listing in, build uploaded

https://play.google.com/console/u/0/developers/8843956065978183476/app/4974376325446153494

Done: the app itself (**Vexa: Social Media Assistant**, `com.vexavelocity.com`,
App, Free); the default store listing with the name, short and full
description from this kit, the icon, the feature graphic and all six phone
screenshots — saved and *Ready to send for review*; the internal-testing
release holding `vexa-1.0.0-vc2.aab`, saved as a draft; and five of the content
declarations — privacy policy (`/vexa/privacy`), ads (none), government apps
(no), health (none), financial features (none). Data safety is answered and
saved: email, name, user id and purchase history, collected and never shared,
encrypted in transit, with `/vexa/delete-account` as the deletion link.

Setup went from 1 of 11 to **6 of 11**.

Left, and all of it waits on one thing — **a reviewer account**:
Google states plainly that it will not create an account to review an app, so
*Sign in details* needs a real Vexa login with full access. That section gates
*Target audience* and *Content rating*, and **Data safety cannot be submitted
until Target audience is answered**. Make one account, tell it to Play, and the
rest unlocks in minutes.

Two small ones left over: the app **category** (Business) under Store settings,
and the **contact email** Play publishes, which is still the open question
because business@velocityrides.app is not a live mailbox.

### App Store — bundle id registered, everything else waits on Apple's forms

Done: `com.vexavelocity.com` registered as an App ID on team Z7P2PTLM8H, and
the DSA trader declaration submitted with the address and phone from the Apple
account.

Blocked: Apple emailed a **6-digit code** to the account's address to verify
the trader contact details, and nothing else proceeds until it is entered. Then
**Edit Legal Entity**, which is what unlocks the **Paid Apps Agreement** — and
until that agreement is active no in-app purchase can exist on iOS, so the
products cannot be created. It needs bank account and tax forms.

## What is still owed by a human

1. **The in-app products**, created in both consoles with the exact ids in
   `listing-appstore.md`, and submitted with the first build. A product that
   does not exist cannot be bought, and both reviewers will try to buy one.
2. **Play Console → Setup → API access**: link this GCP project and invite the
   functions' runtime service account as a user with *View financial data*,
   or every Play purchase is refused with "We cannot reach Google Play".
3. **A support email address.** Both stores publish one, and the business@
   mailbox is not live yet.
4. **The App Store Connect app record** and the **Play Console app**, under
   `com.vexavelocity.com`.
5. The backend deploy that carries `studioIapConfirm`, `studioAppTrial` and
   `studioDeleteAccount` (PR #239), with the `allUsers` invoker binding those
   callables need.

## The first day at $0.99

On the website the first day costs a dollar. In the app it is free until a store
sells `vexa.trial.day`, so **the product is the switch**: nothing changes for
anybody before it is on sale, and taking it off sale makes the day free again.
In this order:

1. The backend that knows the product is deployed.
2. A build that knows it is in both stores. Older copies keep the free day.
3. Create `vexa.trial.day` in both consoles: one-time, $0.99, and on Google Play
   with *multi-quantity* off. Leave it inactive.
4. Take the word *free* out of the App Store listing and put this in its place:
   "YOUR FIRST DAY FOR $0.99 — the whole team for 24 hours. Nothing renews."
   `listing-play.md` says $0.99 already, so paste it at this step and not before:
   until then the app gives the day free. And in the review notes: "THE FIRST DAY is the one-time
   purchase `vexa.trial.day`, 24 hours of the full product, once per account. It
   is not offered to an account that has had its day on our website."
5. Put the product on sale.
