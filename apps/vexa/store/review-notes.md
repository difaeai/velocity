# Notes for the reviewers

Both stores let you send a note with the build. These are written for the
reviewer, so they can be pasted as they are.

## App Store Connect → App Review Information → Notes

```
Vexa is a social media assistant for small businesses. The same account works
on our website (velocityrides.app/vexa).

SIGNING IN
No demo account is needed: tap "New to Vexa — create an account" on the sign-in
screen and use any email address and password. Nothing is posted anywhere and
no payment method is asked for.

THE FREE DAY
After signing in, Profile or Subscription offers "Start my free day". It grants
24 hours of the full product, takes no card and no payment method, and is given
once per account. This is our own trial on our own servers, not an
introductory offer on a product.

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
No credentials are needed. Tap "New to Vexa — create an account" on the sign-in
screen and use any email address and password; the app is then fully usable.
The first day of the full product is free and asks for no payment method.
```

## If a reviewer asks about the connected accounts

Instagram, Facebook, Google, YouTube and TikTok connect through each platform's
own OAuth on the web console. Nothing is posted from the phone, and the app
asks for no social credentials.
