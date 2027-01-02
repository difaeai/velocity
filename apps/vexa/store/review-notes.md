# Notes for the reviewers

Both stores let you send a note with the build. These are written for the
reviewer, so they can be pasted as they are.

This repository is PUBLIC. The demo account's password is a live credential for
a paid workspace that can post to connected social accounts, so it is never
written here — type it straight into App Store Connect and Play Console. Open
the account itself from Admin → Social → Studio customers → "Open an account".

## App Store Connect → App Review Information → Notes

```
Vexa is a social media assistant for small businesses. The same account works
on our website (velocityrides.app/vexa).

SIGNING IN
Please use the demo account below. It is already set up with an open workspace,
so the whole product is available the moment you are in. Nothing is posted to
any social network and no payment method is asked for.

    Email:    <<< DEMO ACCOUNT EMAIL — TYPE IT INTO THE STORE, NOT INTO THIS FILE >>>
    Password: <<< DEMO ACCOUNT PASSWORD — TYPE IT INTO THE STORE, NOT INTO THIS FILE >>>

Enter them under "or with the email and password you already had" and tap
Sign in. A new account is created with Google only, which is why we have
supplied these credentials instead of asking you to register.

THE FREE DAY
Profile or Subscription offers "Start my first day". It grants 24 hours of the
full product, takes no card and no payment method, and is given once per
account. This is our own trial on our own servers, not an introductory offer on
a product. The demo account above does not need it — its access is already
open, so there is nothing you have to start before using the app.

IN-APP PURCHASES
All ten products are one-time purchases (six non-renewing subscriptions and
four consumables) because nothing in this app renews by itself: each purchase
buys one month, one year, or a pack of days, and the customer buys again when
it runs out. There is no subscription for a customer to cancel.

Usage & Billing → Billing → See the plans → any plan → Continue with the App Store opens the StoreKit sheet.
In the sandbox the purchase completes, our server verifies the signed
transaction against Apple's root certificate, and the plan turns on in the app.
"I already bought this — restore it" restores a purchase on a new device.

DELETING AN ACCOUNT
Profile → Delete my account, in the app, with no email or phone call needed. It
deletes the account, its workspace and its content.

CONTENT SAFETY (guideline 1.2)
There is no feed, no discovery and no messaging between customers: nothing one
account makes can be seen from another, and the only participants in a Meeting
are Vexa's own assistants. There is no photo editing, face generation or
image-to-image feature — a picture added in My media is placed behind the words
of that account's own reel exactly as uploaded, and is never sent to an image
model. Prompts are refused on the phone and again on the server, and the reply
is checked too; try "remove her clothes in this photo" in the chat and the
refusal appears in place of an answer. Every answer carries "Report this answer"
underneath it, which opens the reason sheet and confirms when sent. The full
answer to the 1.2 questions, the blocked-prompt list and the adversarial test
results are in the document attached to this reply.

WHAT NEEDS NO PERMISSIONS
Meetings offer optional speech recognition. The microphone is used when the owner taps Speak. Owners can also type. Team replies and notes are saved to the signed-in account.

Go Viral uses the consumable product `vexa.viral.50` (US base price $50). A verified sandbox receipt funds test previews only. Production distribution requires a verified live purchase and per-profile admin approval.
```

## Play Console → App content → App access

```
Credentials are required, because a new account is created with Google only.
Sign in with the demo account below, under "or with the email and password you
already had". Its workspace is already open, so the app is fully usable at
once. The first day of the full product is free and asks for no payment method.

    Email:    <<< DEMO ACCOUNT EMAIL — TYPE IT INTO THE STORE, NOT INTO THIS FILE >>>
    Password: <<< DEMO ACCOUNT PASSWORD — TYPE IT INTO THE STORE, NOT INTO THIS FILE >>>
```

## If a reviewer asks about the connected accounts

Instagram, Facebook, Google, YouTube and TikTok connect through each platform's
own OAuth on the web console. Nothing is posted from the phone, and the app
asks for no social credentials.
