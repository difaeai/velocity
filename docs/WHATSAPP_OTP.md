# Sign-in codes over WhatsApp

The mobile PIN flow requests a six-digit verification code when a rider
registers, changes devices, or resets a PIN. Returning riders enter their
three-digit PIN on a trusted installation. Riders who already have a Firebase
account keep their UID, profile, wallet and driver status.

## Releasing phone and PIN sign-in

Deploy Functions, Firestore rules and Storage rules together before releasing
the new Android and iOS binaries. The Storage rules require permission to read
Firestore for device-session checks. Secure storage and TLS pinning require a
native rebuild.

Configure a stable, high-entropy `PHONE_PIN_PEPPER` in the backend environment. The
deploy workflow reads the GitHub Actions secret `PHONE_PIN_PEPPER`. Keep a backup in
the deployment secret store. Changing it invalidates existing PIN hashes.
Configure the approved authentication template and WhatsApp credentials
described below. For local SMS delivery, the same environment block accepts
`SENDPK_API_KEY`, `SENDPK_SENDER`, and `SENDPK_OTP_TEMPLATE_ID` for an approved
SendPK template with an `otp` variable. Firebase native SMS handles reviewer
numbers and serves as the fallback when the SMS gateway is unavailable.

On a release-candidate device, verify delivery, PIN setup, the welcome screen,
profile completion, logout and PIN-only login. On a second installation, verify
that the OTP leads to the existing PIN prompt. After a reset, the first
installation should require verification again.

## Local Android device test over USB

Use a local debug client containing the native dependencies from
`apps/mobile/package.json`. The new SecureStore and TLS pinning modules
require relinking an older debug client once (`npx expo run:android --device`
from `apps/mobile`). Store submissions are separate.

1. In `backend/functions/.env.local`, set an emulator-only `PHONE_PIN_PEPPER`. From
   the repository root run `npm --prefix backend/functions run build`, then
   `firebase emulators:start --project demo-velocity --only auth,firestore,functions,storage`.
2. Connect the phone by USB with debugging enabled. In a second PowerShell
   terminal, run `5001,8080,9099,9199,8081 | ForEach-Object { adb reverse "tcp:$_" "tcp:$_" }`.
3. From `apps/mobile`, set `$env:EXPO_PUBLIC_FIREBASE_EMULATOR_HOST='127.0.0.1'`.
   Run `npx expo start --localhost` for an updated debug client, or use the
   local debug build command above in that same terminal.
4. Use a test phone number. With messaging credentials unset in the emulator,
   Firebase Auth displays the test SMS code in the emulator terminal. Check
   rider enrollment, logout and PIN-only return. From the login screen choose
   **Become a driver** and check PIN setup, reset, and driver registration.
   The same entry inside a signed-in passenger account verifies its own number.

---

## Why

Firebase bills every verification SMS it sends, per message, by destination
country. Pakistan is not one of its cheap ones — a single login is several US
cents, and it is charged again on every resend.

Meta bills an approved **AUTHENTICATION** template to a Pakistani number at
roughly **USD 0.0115** per message (Meta's own published Pakistan rate as of the
April 2026 card; verify on the live rate card before budgeting). That is on the
order of a fifth of what the same code costs as an SMS, on a business number
Velocity is already running for offline-driver alerts.

Same six digits, same phone, a fraction of the bill.

**The exact saving depends on Firebase's Pakistan tier**, which Google publishes
per-country and changes; read it off the project's own billing rather than from
this page. The direction is not in doubt — WhatsApp is several times cheaper —
but the multiple is.

---

## The thing to understand first

**WhatsApp is the cheap path, not the only path.**

An offline-driver alert that cannot be sent is a ride nobody hears about. A
sign-in code that cannot be sent is a customer locked out of the app. Those are
not the same kind of failure, and the code does not treat them the same way.

So `startWhatsAppOtp` never fails a login. Every refusal — no approved template,
admin kill switch, daily budget spent, Meta pausing the template, a number that
is not on WhatsApp at all — comes back as `{ sent: false, via: 'sms' }`, and the
app falls through to the native Play-Integrity-attested Firebase flow that was
there before and is still wired up.

With nothing configured, the feature is inert and every login goes by SMS exactly
as it used to. That is the safe default, and it is what ships until the template
below exists.

---

## What changed, and what deliberately did not

| | Before | Now |
|---|---|---|
| Who proves the number | Firebase (native SDK + Play Integrity) | **Velocity's backend**, against a code it generated |
| Where the code arrives | SMS | WhatsApp, else SMS |
| How a session is minted | `exchangePhoneSession` → custom token | `verifyWhatsAppOtp` → custom token (SMS path unchanged) |
| uid, claims, Firestore rules | — | **unchanged** |

That third row is the one to read twice. Firebase's flow had a property this one
does not: Google verified the number and the backend merely believed the result.
Now **the endpoint is the verification** — `verifyWhatsAppOtp` mints a session
for whoever presents a matching code. Every control between a stranger and
somebody else's account is in `backend/functions/src/auth/whatsappOtp.ts`:

| Control | Value | Why it is load-bearing |
|---|---|---|
| Code source | `crypto.randomInt` | `Math.random` is reconstructable from a few observed draws |
| Storage | HMAC-SHA256, never the code | A leaked snapshot must not be a list of live codes |
| Comparison | `timingSafeEqual` | A code must not be walkable digit by digit off the clock |
| Wrong guesses | **5, then the challenge is dead** | One-in-a-million only means anything because guessing stops |
| Lifetime | 5 minutes, single use | A shoulder-surfed code is worthless by the time it is typed |
| Sends per number | 5/hour | Each one costs money, and the endpoint is unauthenticated |
| Platform budget | 3,000/day, transactional | A burst of logins must not all read the same count |

**Existing accounts are untouched.** `getUserByPhoneNumber` resolves the same
E.164 number to the same uid, so a passenger who signed up through Firebase's SMS
flow comes back with the same trips, wallet, claims and role. Nothing is
migrated because nothing needs to be — only the way the number was proved has
changed.

---

## One-time setup

The token, the phone-number id and the webhook are already done if
[WHATSAPP_ALERTS.md](WHATSAPP_ALERTS.md) has been followed. This feature adds one
template and one small secret.

### 0. Which WABA — do this before anything else

There are **two WhatsApp Business Accounts on this Meta business, both named
"Velocity Rides"**, and that is the single most expensive mistake available here.
A template lives inside one WABA. A template created in the WABA your
`WHATSAPP_PHONE_NUMBER_ID` does *not* belong to does not exist as far as the API
is concerned — that is error 132001, which suppresses WhatsApp OTP for half an
hour and bills every login in that window to Firebase. A System User token scoped
to the other WABA returns `(#100)` instead, which is the error that has been
blocking the alerts template.

Two more things follow from it:

- **An "In review" WABA with no payment method cannot send paid templates at
  all**, and authentication templates are paid. Whichever WABA is the one with a
  card on file and business verification is the one to use.
- Whatever you decide, `WHATSAPP_PHONE_NUMBER_ID`, the System User token, and
  the template must all belong to **the same WABA**. Confirm the pairing before
  creating anything.

**For this feature the pairing is already settled and verified — see "What is
live" below.** Read this section when creating a NEW template or rotating the
token, not to re-derive what is already recorded there.

In WhatsApp Manager, the WABA ID is in the URL and under Account tools →
Settings. Compare it against the account that lists your
`WHATSAPP_PHONE_NUMBER_ID` under Phone numbers.

### 1. The template

WhatsApp Manager → Message templates → Create.

- **Category:** **Authentication** — not Utility, not Marketing. Meta enforces
  this: an OTP sent on a Utility template is a policy violation, and the
  authentication category is what buys the copy-code button and the
  anti-forwarding treatment.
- **Name:** `velocity_login_code` (anything, as long as it matches the env var)
- **Language:** English (`en`)

Authentication templates do not have a body you write. Meta supplies it —
`{{1}} is your verification code` — and you choose the add-ons:

| Option | Set it to | Why |
|---|---|---|
| Security disclaimer | **on** ("do not share this code") | Free, and it is the single most effective anti-social-engineering line available |
| Expiry warning | **on, 5 minutes** | Must match `CODE_TTL_SEC`, or the message promises something the server does not honour |
| Button | **Copy code** | Works on every platform and needs nothing registered |

As it arrives:

> **045912** is your verification code. For your security, do not share this code.
> This code expires in 5 minutes.
> **[ Copy code ]**

#### About the one-tap button

Meta also offers a **one-tap autofill** button, which is nicer on Android — the
code never has to be copied. It is not the default here because it must be
registered *on the template* with the app's package name and the SHA-256 of the
**Play App Signing** certificate, and registered against the wrong key it
degrades into a button that does nothing, which is worse than Copy code.

If you set it up, switch `WHATSAPP_OTP_BUTTON` to `one_tap`. **Both send the
same payload**, so this setting only documents intent — it cannot break a send.

That last sentence used to say the opposite, and the opposite was expensive.
Meta's guides describe a copy-code button as taking a `coupon_code` parameter
under `sub_type: 'copy_code'`, and this repo believed them. Meta's
authentication *builder* does not create such a button. Fetch the approved
template and look:

```jsonc
"buttons": [{
  "type": "URL",                       // ← not COPY_CODE
  "text": "Copy code",
  "url": "https://www.whatsapp.com/otp/code/?otp_type=COPY_CODE&code=otp{{1}}"
}]
```

It is a **URL button** that WhatsApp merely *renders* as `Copy code`, and the
parameter it wants is the one that fills `{{1}}` in that URL — plain text under
`sub_type: 'url'`. One-tap autofill is the same URL button with a different
`otp_type`, which is why the two are identical on the wire.

Sent as a coupon it is **`(#132018) buttons: Button at index 0 must be of type
Url`** — a 400 on every send, for every user, forever, with every login silently
billed to Firebase instead. The shape is pinned by
`src/whatsapp/__tests__/otpTemplate.test.ts`, which now asserts what the live API
accepts rather than what the guides describe.

`WHATSAPP_OTP_BUTTON=coupon_code` still sends the legacy shape, for the day Meta
approves a template whose button really does come back as `type: COPY_CODE`.
**Check the template before reaching for it** — one GET says which you have:

```bash
curl -s "https://graph.facebook.com/v21.0/<WABA_ID>/message_templates?name=velocity_login_code" \
  -H "Authorization: Bearer $WHATSAPP_TOKEN"
```

### 2. Backend secrets

Add **one new** GitHub Actions secret named `WHATSAPP_OTP_ENV`:

```
WHATSAPP_OTP_TEMPLATE_NAME=velocity_login_code
WHATSAPP_OTP_TEMPLATE_LANG=en
WHATSAPP_OTP_BUTTON=copy_code
```

Its own secret rather than three more lines inside `WHATSAPP_ENV`, for the
reason every block here is split: GitHub overwrites a secret wholesale and never
reads one back, so "just add a line" would mean retyping a permanent access
token nobody can see. `deploy-functions.yml` appends it *after* the alerts
block, so it also wins over a stale duplicate left inside one.

`WHATSAPP_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` are shared with the alerts and
must already be set there. **`WHATSAPP_OTP_TEMPLATE_NAME` is the switch**:
without it, `whatsAppOtpConfig()` returns null and every login goes by SMS.

> **The one that catches everyone, again: the language code.** `en` and `en_US`
> are different templates as far as the API is concerned, and a mismatch is error
> 132001 — which suppresses WhatsApp OTP for half an hour and quietly bills every
> login in that window to Firebase. Check the code shown in WhatsApp Manager.

Optional hardening — a fourth line in the same new secret:

```
OTP_PEPPER=any-long-random-string
```

Codes are stored as an HMAC keyed with this. Six digits fall to a brute force in
milliseconds without a key, so with the pepper a leaked database snapshot is not
a list of live codes; without it the hash is domain separation and nothing more.
It is optional on purpose — a login must not be able to break on a missing
secret — but there is no reason not to set it. Rotating it invalidates codes
issued in the previous five minutes and nothing else.

### 3. Firestore TTL

Add a TTL policy on collection `otpChallenges`, field `expireAt` (see
[HARDENING.md](HARDENING.md)). Housekeeping only — a challenge is dead five
minutes in regardless — but without it every login ever served accumulates.

### 4. What is live

Confirmed against the Graph API on **2026-09-06**, so the two-WABA question in
[WHATSAPP_ALERTS.md](WHATSAPP_ALERTS.md) is settled for this feature:

| | |
|---|---|
| WABA | `927875863241325` — review status **APPROVED**, business **verified** |
| Sender | `1371291466060575` = **+92 316 5004012**, quality **GREEN**, VERIFIED |
| Template | `velocity_login_code` (`954383491027013`) — **APPROVED**, AUTHENTICATION, `en` |
| Button | `type: URL`, rendered `Copy code`, 5-minute expiry — so `copy_code` is right |

The token that reaches this pairing is the one that must be in `WHATSAPP_ENV`.
The other WABA in the alerts notes (`1023997377126678`) answers
`(#100) does not exist, cannot be loaded due to missing permissions` for this
token — which is what a token scoped to the *other* account looks like, and is
worth remembering as the signature of that mistake.

### 5. Check the wiring

There is no separate test callable for this: use a real phone. Sign in with your
own number and watch `adminGetWhatsAppStatus` — `otp.configured` says whether the
backend can see a template, `today.otpSent` should tick up, and
`otp.suppressedUntil` names the half-hour stand-down if Meta refused.

A login that silently arrives as an SMS means WhatsApp declined; the function log
line `WhatsApp: send failed` carries Meta's code and is the only place the reason
exists.

---

## Levers

`adminSetWhatsAppOtpSettings` writes `config/whatsappOtp`. Every value is clamped
on read, so a bad edit cannot become a bad send.

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Kill switch. Off → every login goes back to SMS immediately |
| `dailyCap` | `3000` | Platform-wide codes per PKT day; spent → SMS |
| `maxSendsPerNumberPerHour` | `5` | Per-number ceiling. **Refuses rather than falling back** |
| `clearSuppression` | — | Lifts an automatic stand-down early |

`enabled` defaults **on**, unlike the alert settings which default off. The
difference is consent: alerts message people who have not asked and must be armed
deliberately, while a code only ever goes to somebody who just tapped Continue.

`maxSendsPerNumberPerHour` is the one refusal that does *not* fall back to SMS.
Handing a dearer channel to a number that has already had five codes in an hour
would reward exactly the behaviour the limit exists to stop.

### Suppression is not the alerts circuit breaker

When Meta returns an account-level refusal, WhatsApp OTP steps aside for **30
minutes** and then tries again by itself. The alerts breaker, by contrast, never
resets itself and has to be cleared by a human.

They are opposites on purpose. Sending alerts into a quality problem makes the
problem worse, so stopping is free. Here every minute switched off is a minute of
logins billed at Firebase's rate and nobody is being annoyed by a code they asked
for, so the cost of staying off is real and the cost of retrying is not. The two
features share a phone number and nothing else, and **neither can switch the
other off**.

---

## What is deliberately NOT built

- **No WhatsApp-only mode.** The SMS path stays wired up and is not behind a
  flag. Removing it would mean anybody whose SIM is not on WhatsApp cannot use
  Velocity at all, and would hand Meta an outage switch over the entire funnel.
- **No per-IP rate limiting.** Pakistani mobile carriers CGNAT heavily; a limit
  tight enough to stop a script would lock out a working-class neighbourhood
  sharing one egress address. The per-number limit and the daily cap are the
  spend controls.
- **No admin "resend a code to this user" tool.** It would be an endpoint that
  mails a live credential to a number an admin types, which is the shape of every
  account-takeover-by-support-desk story there is.
- **No code in a push notification, log line or error message.** The code exists
  in exactly two places: Meta's wire, and an HMAC in Firestore.
