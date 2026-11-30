# Notes for the reviewers

Both stores let you send a note with the build. These are written for the
reviewer, so they can be pasted as they are.

## App Store Connect → App Review Information → Notes

```
Vexa is a social media assistant for small businesses. The same account works
on our website (velocityrides.app/vexa).

SIGNING IN
No demo account is needed: tap "I am new — create an account" on the sign-in
screen and use any email address and password. Nothing is posted anywhere and
no payment method is asked for.

THE FREE DAY
After signing in, Profile or Subscription offers "Start my free day". It grants
24 hours of the full product, takes no card and no payment method, and is given
once per account. This is our own trial on our own servers, not an
introductory offer on a product.

IN-APP PURCHASES
All nine products are one-time purchases (six non-renewing subscriptions and
three consumables) because nothing in this app renews by itself: each purchase
buys one month, one year, or a pack of days, and the customer buys again when
it runs out. There is no subscription for a customer to cancel.

Subscription → any plan → Continue with the App Store opens the StoreKit sheet.
In the sandbox the purchase completes, our server verifies the signed
transaction against Apple's root certificate, and the plan turns on in the app.
"I already bought this — restore it" restores a purchase on a new device.

DELETING AN ACCOUNT
Profile → Delete my account, in the app, with no email or phone call needed. It
deletes the account, its workspace and its content.

WHAT NEEDS NO PERMISSIONS
The app asks for no camera, microphone, location, contacts or photo access.
```

## Play Console → App content → App access

```
No credentials are needed. Tap "I am new — create an account" on the sign-in
screen and use any email address and password; the app is then fully usable.
The first day of the full product is free and asks for no payment method.
```

## If a reviewer asks about the connected accounts

Instagram, Facebook, Google, YouTube and TikTok connect through each platform's
own OAuth on the web console. Nothing is posted from the phone, and the app
asks for no social credentials.
