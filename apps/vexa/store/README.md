# The store kit

Everything a human has to paste or upload to put Vexa on both stores, in one
place. Nothing here is generated at build time; it is written to be read and
used by the person doing the submission.

| File | What it is |
|---|---|
| `listing-play.md` | Every Google Play field, ready to paste, with the content-rating and data-safety answers that fit this app |
| `listing-appstore.md` | Every App Store Connect field, plus the nine in-app products to create |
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

## What is still owed by a human

1. **The nine in-app products**, created in both consoles with the exact ids in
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
