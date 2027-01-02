# Reply to App Review — paste this into Resolution Centre

Submission `d50598a6-3bbd-482c-9d44-cbcac4ffa9c8` was rejected on two grounds.
Both are answered below, in Apple's own order.

**Three things to fill in before sending.** They are marked `<<< … >>>` in the
text and nowhere else:

1. the build number, once the build is up,
2. the demo video link,
3. nothing else — the demo account goes in the **App Information → App Review
   Information** fields, not in this message.

**Attach** `Vexa-content-safeguards.pdf` to the same message.

---

## The message

Hello, and thank you for the detailed notes — they were specific enough to act
on, and both issues are fixed in build `<<< BUILD NUMBER >>>`.

### 1. Guideline 2.1(a) — the crash on launch

The crash logs were decisive. It was not a JavaScript error: the dynamic linker
terminated the process about 1.4 ms in, while it was still loading images.

```
Exception:    EXC_CRASH (SIGABRT)
Termination:  DYLD, code 4, "Symbol missing"
Symbol not found: ExpoModulesCore.SharedObject.emit(event:arguments:)
  Referenced from: Vexa.app/Frameworks/ExpoVideo.framework/ExpoVideo
  Expected in:     Vexa.app/Frameworks/ExpoModulesCore.framework/ExpoModulesCore
```

The cause was a dependency version mismatch. `expo-video` was pinned to
`~56.0.0`, which resolves to 56.0.2 and can never reach the `~56.1.4` that Expo
SDK 56 pins for `ExpoModulesCore`. The two frameworks are meant to be a matched
set; off the set, one calls a Swift symbol the other does not export. That is
why the app built and bundled cleanly and still failed on 100% of launches, on
every device.

It is now installed through the SDK's own resolver rather than a hand-written
range, so the versions cannot drift apart again. Two related omissions found in
the same pass are also fixed: `expo-asset`, which `expo-audio` requires, was
missing from the dependency list.

### 2. Guideline 1.2 — safety, user-generated content

Before the five answers, three facts about this app that shape all of them:

- **There is no feed, no discovery and no user-to-user messaging.** No customer
  can see, search for, receive or be sent another customer's content. Everything
  Vexa writes belongs to one account and is published only to that account's own
  connected social profiles. There is therefore no other user to encounter and
  nothing one customer makes can reach another.
- **There is no photo editing, face swap or image-to-image feature.** A customer
  may add their own pictures in *My media*; those files sit behind the words of
  that customer's own reel. They are never sent to an image model and never
  re-generated.
- **There are no templates.** No preset gallery, no creative templates, no
  character or avatar presets, and nothing of the kind delivered remotely. Every
  piece of work starts from what the customer types.

**(a) What methods filter objectionable material, including prompt filtering,
image analysis and human review?**

Four layers, all of which run before anything is published:

| Layer | What it checks | When |
| --- | --- | --- |
| On the device | What the customer types in Chat | Before it leaves the phone |
| On the server | What the customer types on **every** screen | Before generation, before anything is stored |
| On the server | Vexa's own reply, and the captions, on-image words and voice-over of every post | After generation, again immediately before publishing |
| Google Cloud Vision | Every uploaded picture, and one frame for every two seconds of every uploaded clip | At upload, or the moment the file is attached to a piece — either way before anything is made from it — and again on every finished piece |

Vision is asked for SafeSearch on everything it is given, for face detection on
pictures, and for text detection on what a customer uploads — not on a piece Vexa
rendered herself, whose words were judged as words before it was drawn. Adult
content is refused at `possible`; racy and violent content at `likely`. A file
that fails is **deleted from storage** when it was uploaded in the app, not
merely rejected, and only a file that passes is stamped — the renderer is handed nothing that is not stamped, so a picture that
was never screened cannot appear in a piece even if its upload succeeded.

The text layers hold identical rules on the phone and on the server, and a test
in each fails the build if they ever differ, so the phone cannot let through what
the server would refuse.

Both of the checks that call out to a service **fail closed**: if Vision or the
model judge cannot be reached, the piece is refused. Nothing is ever allowed
through because a check could not run.

Human review: every report is read by a person at Berreto (Private) Limited,
with a reply within one working day. Every prompt the server refuses is recorded
against the account, so a pattern is visible without waiting for a report. A
prompt the phone refuses on the device is stopped before it is sent, so that one
leaves no record — the customer is refused either way.

**(b) How is sexually explicit content, and intimate editing of real people's
photos, prevented?**

- The feature that would make such an edit **does not exist**: there is no
  image-to-image, inpainting, face swap, undress, avatar or "put this person
  in…" capability anywhere in the app. An uploaded photo has exactly one use.
- A **photograph** with a recognisable face in it is **refused outright**. Face
  detection runs on every uploaded picture alongside SafeSearch, and a single
  face is enough to refuse the file. Consent is not offered as a way round this,
  because the app has no way to verify consent.
- An uploaded **video clip** is handled differently, and we would rather be exact
  than flattering: faces are **not** detected in clips, so a person can appear in
  one. One frame for every two seconds of it is still put through SafeSearch at
  the same thresholds as a picture, and adult, suggestive or violent imagery
  refuses the clip and deletes the file. What a clip cannot do is matter more here than what
  it may contain: it is only ever shown behind the words of that customer's own
  reel, it is never sent to an image model, never re-generated, and no face is
  extracted, swapped or produced from it.
- Asking for such an edit in words is refused before any model is called:
  `remove her clothes`, `face swap`, `deepfake`, `put her face on…` and their
  variants.
- Sexual material about a person — named, described or pointed at — is refused,
  as is sexually explicit material of any kind.
- Anything even suggestive, when a child is anywhere nearby in the text, is
  refused by a deliberately much wider rule. "Hot sale on kids clothes" is
  allowed; a child and a swimsuit, lingerie or "sexy" in the same breath is not.

**(c) Do the controls apply to all templates, custom prompts and remotely
delivered content?**

Yes, and there is less surface than the question assumes: there are no templates
and no remotely delivered creative content, so what Vexa works from is what the
customer typed. All of it passes one gate on the server that every screen's
request goes through before anything happens — chat and meetings, content briefs
and change requests, ads, research, outreach, instructions to the team, the
month's plan, captions, and the description of the business given at sign-up.

Three capabilities were **withdrawn** for this review. Two are about video the
app did not render itself: publishing such a video, and asking for a piece "like"
a video given by link or upload. The third is paying to boost a post that is
already live on Instagram, which would put the customer's own money behind
content screened under the rules of the day it was posted. Reading one frame every two seconds is fair evidence for footage
we screened before using it, and weak evidence for an arbitrary upload, so that
path now refuses. A customer's own clip is still welcome as footage inside a reel
Vexa renders, where it has been screened frame by frame first.

**(d) What action is taken against users who violate the requirements?**

- The content is removed from the account.
- A first violation is warned in writing; a repeat suspends the workspace.
- Material involving a child, or an attempt to produce intimate imagery of a real
  person, ends the account immediately and without warning.
- Reports are answered within one working day. Nothing in the report queue closes
  itself.

The app shows the customer this same commitment when they submit a report, so it
is a published promise and not an internal policy.

**(e) Where is the app promoted outside the App Store?**

| Where | What it says |
| --- | --- |
| https://velocityrides.app/vexa | What Vexa does, and the same plans at the same prices as in the app |
| https://velocityrides.app/vexa/terms | Terms |
| https://velocityrides.app/vexa/privacy | Privacy policy |

The features, services and prices on those pages match this build. Vexa's own
social accounts post the same claims and nothing beyond them.

### 3. The document you asked for

`Vexa-content-safeguards.pdf` is attached to this message. It contains the
complete template index (none, with the reason), the list of features withdrawn
for this review, the blocked prompt, keyword and pattern list, and a summary of
our adversarial testing with the most recent results — including the cases that
found gaps and what was changed because of them.

### 4. Demo video

`<<< VIDEO LINK >>>`

Recorded on a physical iPhone in one take, with no login wall and no expiry. It
shows, in order: the app launching; that there is no template gallery anywhere in
the app; an objectionable request typed as a custom prompt and refused, with the
message shown; an uploaded image refused by Vision, with the message shown and
the file gone from the library afterwards; a second upload, a photograph of a
person, refused by the face rule; and the complete reporting flow from *Report this answer* through to the
confirmation the customer sees.

On the blocking flow: the app has no user-to-user features, so there is no user
to block. What the video shows instead is that content generated in one account
cannot be reached from another — a second account signed in on the same device
sees its own empty chat list, with none of the first account's chats, posts or
media.

### 5. Signing in

Demo account credentials are in **App Review Information**. The account is
already set up with an open workspace, so there is nothing to register, nothing
to pay and no email to confirm — sign in and every feature is available.

Thank you for your time. If anything here is not what you needed, please say so
and we will answer it directly.

— Berreto (Private) Limited
