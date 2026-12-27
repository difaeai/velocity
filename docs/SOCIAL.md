# Velocity — The social desk

Everything behind **Manage social** in the admin console: the people you hire,
the content they plan and make, the accounts they post to, the queue you approve
everything through, and the inbox where they answer the people who reply.

Companion documents: [FEATURES](FEATURES.md) · [ADMIN](ADMIN.md) ·
[SECURITY](SECURITY.md) · [DEPLOY](DEPLOY.md)

---

## 1. It is a team you staff, not a fixed crew

Nobody is built in. **An empty desk makes nothing.** You hire people on the
Employees page, give them names, and from that moment each of them does the job
their role covers — on every run, without being asked again.

| Role | Stage they own | What they actually do |
|---|---|---|
| **Research assistant** | market read | Searches every morning: what is travelling on Pakistani feeds, what the other apps are posting, which hook shapes keep coming back. Reports the pages it read. Then reads the competitors' and peer creators' Instagram accounts through Business Discovery (`discovery.ts`, free, through our own connected account) and ranks their recent posts against each account's own median — "this did 4x their normal" with the real likes and comments. |
| **SEO expert** | search brief | Briefs the writer *before* they write: the query this piece should answer, phrases that belong in the copy, hashtags people actually search, real alt text. |
| **Content writer** | the script | The hook, the shots or slides, the voiceover, the caption. Ruthless about the first three seconds. |
| **Google SEO expert** | YouTube & Google | Writes the YouTube title, description and tags the video is posted with — used verbatim — and names the query velocityrides.app should try to own. |
| **Designer** | the pictures | Art directs each frame and chooses the words on it: the carousel slides, the post image, the story frame, or the cover a video opens on. The desk then draws them itself (see §3a) — attach your own file from the queue to replace any. |
| **Video editor** | the cut | The second-by-second edit — pacing, the pattern interrupt, the sound bed — written as a brief you shoot, edit or render from. |
| **YouTube ads expert** | campaign brief | The brief a human takes into Google Ads: objective, five-second hooks to test, targeting, budget range, what success looks like. |
| **Social media manager** | where it goes | Rewrites the caption per network, picks the targets, publishes once you approve, and drafts a reply to every comment. |

Code: [`backend/functions/src/social/`](../backend/functions/src/social).
Console: `app/(app)/dashboard/social/`.

### Hiring, sharing and gaps

- **Hire two people into the same job and they share it.** Whoever went longest
  without a job takes the next one; ties go to whoever has been here longest.
  Two writers alternate, the way two writers actually would.
- **Some jobs cover for others.** With no researcher the writer reads around the
  subject themselves; with no SEO specialist the search desk covers, and vice
  versa. The work log says "covering" when that happens.
- **Some jobs have no cover.** No designer means no pictures; no video editor
  means reels stop at the script; no ads expert means no campaign brief. The
  stage is recorded as skipped **with the reason**, and the Employees page lists
  every gap in plain words before it costs you a bad piece.
- **Nobody is deleted quietly.** Removing someone takes them off the roster, but
  every piece they worked on keeps their name — "who wrote this claim" is a
  question you may need answered next year.
- **Off duty** is a switch, not a deletion. An off-duty employee is skipped and
  their work goes to whoever else can cover it.

`adminSeedSocialTeam` ("Hire one of each") exists only so the first five minutes
are not eight name fields. It is not a hidden default team — an empty desk stays
empty until somebody presses it.

### They plan together first

Every run opens with a **standup**: one model call that argues the concept out
in the voices of everyone on shift — by name — and commits to it. Concept,
audience, hook direction, visual direction, edit direction, distribution, plus a
line per person about their part. Each stage then inherits that decision instead
of re-deciding it.

That is the difference between a team and one prompt run eight times: the
designer is not decorating a script it never saw, and the editor is not cutting
to a hook nobody chose. The plan is stored on the piece and shown in the queue,
so you can veto the idea rather than the execution.

---

## 2. A working day

```
 tick ──► automation on? ──no──► stop
      ──► right hour?     ──no──► stop
      ──► anyone hired?   ──no──► stop
      ──► today has this format already? ──yes──► stop
      │
      ├─ standup            everyone on shift agrees one concept
      ├─ market read        research assistant (grounded Google Search)
      ├─ search brief       SEO expert — before a word is written
      ├─ the script         content writer
      │    └─ the checks    free, in code — one scoped rewrite if they fail
      ├─ YouTube & Google   Google SEO expert
      ├─ the pictures       designer
      ├─ the cut           video editor            (video formats only)
      ├─ campaign brief     YouTube ads expert      (video formats only)
      ├─ where it goes      social media manager
      │
      └────────────────► THE APPROVAL QUEUE ◄──────────────────
                                 │
        approve ─► publish   ask for changes ─► back to whoever owns that stage
                             reject / delete
```

**By default, nothing publishes itself.** Every run ends at
`awaiting_approval`, because everything the team writes is a claim Velocity is
making in public, and the cost of reading one piece a day is nothing next to the
cost of the one that should not have gone out.

There is now an `autoPublish` switch for an owner who has weighed that and
decided otherwise. On, a finished piece goes straight to the connected networks
with **no quality gate in front of it** — that is what it says and it is the
whole point of it. What still holds is what lives in the writing rather than in
a check: every number comes from the FACTS block, no competitor is ever named,
and nothing promises an income. The piece is still scored and the scorecard is
still stored, so one that went out weak is findable afterwards; it is simply not
stopped. `approvedBy` is written as `auto`, because "who approved this" is a
question somebody asks a year later and "nobody did" is the honest answer.

**The owner is asked once which it is.** Until `publishModeChosen` is set, the
overview opens on one question — *ask me before posting, or post directly?* —
and the answer is `autoPublish`. After that it is the Approval box, wired to
the **Velocity Brain** on the overview. The brain takes a sentence in your own
words and lights the agent it goes to (`readIntent` in
`components/social/brain.tsx` — plain word rules, no model, and a tap
overrules it): the AI team for a piece, the Meta Ad Expert's designer (the Ads
page opens with the sentence as its first message, `?brief=`), or a new
campaign made at once. A piece made there carries a per-piece override (it
stores its own `autoPublish`, which beats the desk-wide one), and its brief
rides the revisions rail, so every stage reads it the way it reads a change
request.

Each stage writes its outcome to `socialPosts/{id}` before the next begins, so a
failure halfway through leaves a piece you can open, read and retry — never a
silent gap in the calendar. The work log is what the console renders live, with
the name of the person whose turn it is.

The tick is hourly rather than a fixed cron so the run hour can be changed from
the console without a redeploy, and the post id is **the Pakistan date plus the
format** (`2026-08-24-reel`), so a retried or duplicated tick can never produce
a duplicate.

### What stops anyone inventing figures

The prompt carries a `FACTS` block (completed trips, driver payout total,
approved drivers, last-7-day fares, commission rate) and one hard rule: every
number in the output must come from that block. The facts are stored on the
piece alongside the script, so any published claim can be traced back to the
figure it came from months later.

Two more rules nobody's own brief overrides: no competitor is ever named in
output, and no guaranteed-income language ("earn X per month").

---

## 2a. The playbook, and the checks that cost nothing

Everyone on the desk is given the same craft, and it is given to them **once, in
code**, rather than typed into the brief box every morning.

### The playbook

[`playbook.ts`](../backend/functions/src/social/playbook.ts) carries what is
actually known about getting reach on Instagram in 2026: the ranking order
(sends beat saves beat comments beat watch time, and likes are worth almost
nothing), the 26 hook formulas with the trap that ruins each one, the
125-character fold a caption lives or dies at, the five-hashtag cap, the story
frame order and which sticker does which job, the Reels safe zone in pixels, the
stock vocabulary that makes writing read as machine-written, and the triage
order for answering a thread.

It is distilled from three open MIT skill packs —
[instagram-agent-skill](https://github.com/Jakeschincariol/instagram-agent-skill),
[instagram-skills](https://github.com/sergebulaev/instagram-skills) and
[video-edit-skill](https://github.com/tenfoldmarc/video-edit-skill) — and it is
**sliced per role**. The designer never sees the hook formulas; the writer never
sees the sticker table. A block nobody in that seat will use is a block we pay
for eight times a week to no effect.

The hard rules still outrank it. A hook formula is a *shape*, never a fact:
"{N}% of {group}" is a template for a sentence, not permission to invent a
statistic, and the FACTS block remains the only place a number may come from.

### The checks

[`lint.ts`](../backend/functions/src/social/lint.ts) is the half of the same
craft that can be decided arithmetically, ported from the Python tools in the
first pack. It runs on every piece, in Cloud Functions, on plain strings:

| Check | What it catches |
|---|---|
| **The hook panel** | Length, specificity, stakes, frontloading and who it speaks to — plus the dealbreakers: a greeting, "stop scrolling", a video preamble, a hashtag or an emoji in the hook. |
| **The caption lint** | Exactly what the feed shows before "… more", a first line that gets cut mid-clause, a sixth hashtag, generic tags, two asks or none, a dead link. |
| **The voice panel** | Sentence-length variation, concreteness, stock vocabulary density, the typographic fingerprint, and the shapes models default to. |
| **The beat sheet** | Ninety words of script in a twenty-second cut, a hook that takes five seconds to say, a beat with nothing changing on screen, no loop back to the first line. |

**It is free.** A quality gate that costs a model call per piece is a gate that
doubles the bill; this one is a few milliseconds of regex. It only spends a call
when it actually found something, and then exactly one: a scoped rewrite that is
kept only if it scored better than the draft it replaced. Never a loop — an
unattended run that can call itself until it is happy is one that can spend a
month's budget overnight.

The scorecard is stored on the piece and shown in the queue, so "the hook scores
42 and there are six hashtags" is a reason to send something back without
reading it end to end first.

**What the number is not.** The pack's own measurement, repeated here because it
decides how much weight to put on it: against hooks written deliberately badly
the panel separates well (AUC 0.83); between one good writer's hits and that
same writer's misses it is close to a coin flip (AUC 0.56). It is a floor, not a
judge. Nothing that only reads text can tell you which of two good hooks will
travel.

One deliberate departure from the Python: a check that cannot judge a piece of
text — burstiness needs four sentences — is left out of the arithmetic instead
of scoring a neutral 50 that drags the verdict down. Instagram captions are
three sentences long, and a gate that flags everything is one people learn to
click past.

---

## 3. Formats

The format decides which stages run and where the piece can go.

| Format | Ratio | What is made | Who takes it |
|---|---|---|---|
| **Reel** | 9:16, ~20s | A cover-frame brief and a cut | Instagram, TikTok, Facebook, YouTube (as a Short), Threads, LinkedIn |
| **Video** | 16:9, ~30s | A cover-frame brief and a cut | YouTube, Facebook |
| **Carousel** | 4:5 ×5 | Five slide briefs, art-directed as one set | Instagram, Facebook, Threads |
| **Post** | 4:5 | One image brief | Instagram, Facebook, Threads, X, LinkedIn |
| **Story** | 9:16 | One frame brief | Instagram, Facebook |

A story is also the one format that is **not** only a rotation slot. With *A
story every day* on (the default), the desk queues one every day it runs, on top
of whatever the rotation landed on, and skips it on a day the rotation already
made one. Stories are for the people who already follow us — a ring on the
profile most days is the difference between a company somebody works at and a
logo — while a reel is what reaches the people who do not.

`PLATFORM_FORMATS` in [`types.ts`](../backend/functions/src/social/types.ts) is
the matrix everything trusts: the console greys out what an adapter cannot do,
and the pipeline filters targets through it, so a story is never quietly posted
to YouTube. Still formats skip the editing and ads stages entirely.

---

## 3a. The desk draws its own pictures

A post, a story and every carousel slide are drawn by
[`still.ts`](../backend/functions/src/social/still.ts) right after the designer
chooses the words, as a JPEG (the only format Instagram publishes): **a
photograph with the words set on it** — a fade so they read, the headline in
heavy white type (or highlighted blocks), the ask in a coloured pill. Until
2026-10-27 every card was type on flat near-black and lime, which the owner
rightly called "a black screen with green on it".

The picture comes from [`picture.ts`](../backend/functions/src/social/picture.ts),
best first: **drawn** by Gemini's image model (`gemini-nano-banana-2.1`, 1K,
about $0.034 a picture, on the AI meter) from the designer's art direction
(`direction[].picture`); else a **stock photo** from Pixabay (same free key as
the footage, searched with the frame's `stock` words); else a dark **gradient**.
The model is told never to draw words — every word on a card is one the writer
chose, in our type — and to keep people anonymous, so a made-up face is never
passed off as a real driver or customer. **Stories always use stock** (a story
lasts a day), and a capped month keeps `PICTURE_FLOOR_USD` ($1) back for the
writing, drawing from stock below it.

Three layouts (`layoutFor`, seeded by the piece id) so a week of posts does not
look like one post five times — words at the foot, at the top, or highlighted;
a story never sets words over its reply box, and a carousel keeps one layout for
every slide. Accent: lime in the house, one stable colour per customer
(`accentFor`). The designer's on-screen line wins, then the writer's frame
text, then the hook; the call to action closes a post, a story and the last
slide. A slide attached by hand is never redrawn; one the desk drew is redrawn
on a "redraw it" note.

**The drawing does not depend on a person or a model.** The designer's brief is
a model call and can fail, and a designer can be off shift; the pictures need
only the words. So they are drawn whatever happened to the brief — from the
brief's lines when there is one, from the script's when there is not — and the
same goes for the reel and the editor's cut brief. Both used to sit inside the
brief's success path, which is why a run "sometimes" came back with no picture
or no video: one refused Gemini call was enough. A render that fails says why on
the piece, and the queue offers **Make the picture / Cut the reel**.

A run killed by its own 15-minute timeout used to leave its piece "being made"
forever. `socialPublishSweep` now marks any piece untouched for longer than a
run may live as failed, with the reason, so it can be finished from the queue.

The queue is five shelves — Needs you, Being made, Going out, Live, All — one
line per piece, with the full card opening in place for the one you click and
older pieces loading thirty at a time.

## 3b. The desk cuts its own reels

A video run no longer stops at a brief. With *Cut the reel here* on (the
default), [`reel.ts`](../backend/functions/src/social/reel.ts) renders a
finished 1080x1920 MP4 from the script the writer already wrote, and attaches it
to the piece through the same storage path a hand-made file takes — so it
reaches the queue, and publishes, exactly as one always did.

**It costs nothing per video.** Every open tool that claims to automate short
video turns out to need something paid behind it: a stock-footage key, a
text-to-speech model, an image model per frame, or a rendering service. This is
ffmpeg, two OFL fonts and the script. The only cost is the CPU seconds, which is
why the run functions moved from 1GiB to 2GiB — on Cloud Functions the memory
tier is what buys the CPU.

What it makes is a **kinetic typography reel**: the hook, then one line per
beat, cut to the timings `lint.ts` already computes from the spoken script, over
real footage. When slides have been attached they become the backdrop with a
slow push-in behind a scrim; with no footage either, the reel's own drawn
picture does (below), and plain typography is the last resort.

**The first frame is the hook**, fully on screen at t=0 — it used to fade in
from nothing, so frame one (the thumbnail wherever no cover is set) was a black
screen. And every reel gets **a cover**: the designer's cover idea drawn as a
picture, the hook set on it (`reelArt` in pipeline.ts), stored as `post.cover`
(never in `media`, which would turn it into a backdrop slide) and sent to
Instagram as `cover_url`; without one, `thumb_offset` points at 1.5s.

**A reel always speaks.** The voice-over is the writer's line, or — when they
left it empty — the lines on screen (`spokenFrom`). The full speech model is
tried, then the lite one (`gemini-3.8-flash-lite-tts`); a reel whose voice still
failed is marked `voiceMissing` and the sweep cuts it again (up to three tries)
before it posts. A month over its AI budget skips the voice on purpose and is
not marked.

**Footage and music** ([`footage.ts`](../backend/functions/src/social/footage.ts)).
The backdrop is real footage, one clip per beat, cut where the line changes:
our own clips from **Automation → Our clips** (`socialClips/`) take the first
beats, and Pixabay stock (`PIXABAY_API_KEY`, free) fills the rest, searched
with the scene the writer wrote for that frame, never the same clip twice.
Under it plays a track from **Automation → Reel music** (`socialMusic/`). Each
piece starts at its own place in both libraries, so a re-cut keeps its picks.

Instagram's trending sounds cannot be attached through any API, and a
copyrighted song baked into the file gets the reel muted — so the music library
holds tracks cleared for Instagram (Meta Sound Collection, Pixabay Music), and
the morning research lists this week's trending sounds (`research.sounds`),
shown on each reel in the queue for whoever posts it by hand from the Instagram
app. No clips is typography, an empty library is silence; neither ever fails the
render. The work log says which it got.


### The captions, and why they cost nothing

How the words are *set* is [`captions.ts`](../backend/functions/src/social/captions.ts),
and it is a separate decision from what the video shows. Four looks, each a
different answer to "where do the eyes go":

| Look | What it is | When the desk picks it |
|---|---|---|
| **Kinetic** | Big display type, left-set, a line at a time, with the accent rule. | Nothing behind the words — the type *is* the video. |
| **Spotlight** | Word by word, the whole line readable, the spoken word lit in lime. | Real footage behind the words. The default over video. |
| **Subtitle** | Clean, centred, lower third, outlined, out of the way. | A landscape video, watched with the sound on, on something bigger. |
| **Boxed** | Uppercase in a solid band. | Pinned only — for a clip too bright or busy for outlined white text. |

The owner can pin one in **Automation → Captions on the videos**
(`settings.captionStyle`); left on *Let the desk choose*, `pickCaptionStyle`
decides per video from what that video turned out to be. A pin is for a brand
whose videos have to look the same as each other more than they have to look
right one at a time.

**Vexa needs no transcription, and that is the whole advantage.** Every product
in this space — Samsaam, Submagic, Captions — is handed a finished file and has
to work out what was said, so its timing is only as good as a speech model, it
pays for that model on every video, and on Urdu or Roman Urdu it mishears. This
desk *wrote the script*, and `beatSheet` already knows how long each line takes
to say. Word-level timing is therefore arithmetic over our own words
(`wordTimings`): no speech model, no per-video cost, nothing to mishear.

Words drawn one at a time cannot be laid out by ffmpeg, which centres a single
piece of text exactly and cannot lay several in a row. So each word keeps
ffmpeg's own exact centring and is *moved* by an offset `wordRow` computes from
the same character-width estimate the wrapping uses — an estimate where it does
not matter, exact where it does.

**The footage is cut, not just played.** Each beat's clip is scaled 8% past the
frame and the crop window travels across the overscan, a different direction on
each cut (`clipMove`), so four cuts in a row do not read as one static shot. A
zoom would mean `zoompan` per frame — minutes, not seconds, on the machines this
runs on, for a move nobody would name.

All four looks are rendered for real by the test suite, over footage and over
nothing, because a filter graph ffmpeg refuses is a reel that never renders and
the refusal is one line about a colon in the middle of 4,000 characters.

| Decision | Why |
|---|---|
| The hook is capped at 2.5–4s | Sharing the clock by line length gives the longest line the most time, and the longest line is the hook. Seven seconds of opening would contradict the one rule the playbook is built on. |
| Nothing is drawn in the top 240px, below y=1470, or in the right-hand column | Instagram's own interface sits there. Text placed there is text nobody reads. |
| Moving parts are `overlay`, never `drawbox` | `drawbox` reads `t` as its thickness option and leaves an animated expression frozen at frame one. It renders a bar that never moves and looks fine until you check a later frame. |
| The words go in files, not in the filter graph | A caption with an apostrophe in it is otherwise a quoting problem three layers deep. |
| Captions are timed from the script, never from the finished file | We wrote the words and we know how long each line takes to say. Transcribing our own video back would cost a speech model per render and mishear Urdu. |
| An attached video is never overwritten | If somebody shot the real thing, that is the piece. |
| A failed render is not a failed run | The brief, the script and the frames survive, and the queue still offers the upload control. |

`planReel`, `filterGraph` and everything in `captions.ts` are pure functions, so
the timings, the wrapping, the word layout and the safe zone are tested in CI.
Only the render itself spawns anything.

---

## 3b-2. "Make one like this video"

On the overview, under the brain (AI team picked), a person can hand the team
a reference video: upload a file, or paste a public YouTube / Shorts link.
Instagram and TikTok links cannot be read directly — download the video and
upload it.

`social/reference.ts` watches it **before the piece exists** (made without
having seen the video, the request would be silently ignored):

- **Gemini only.** No other engine can watch video, so it calls `geminiText`
  directly with the video and refuses plainly without `GEMINI_KEY_RESEARCH`.
- **One grounded call** takes the video apart (hook, beats, pacing, look,
  sound, why it works) *and* searches how that kind of video is doing in our
  market. If Google refuses video + search together (a 400), it reads the video
  once more without the search and says the market was not searched.
- **Uploads are shrunk first** with the same ffmpeg the reels use (640px,
  15 fps, three minutes max, sound kept) so they go inline — no Files API, no
  copy left on Google's side. Free tier: Google may use what is sent; a
  reference is public video or our own footage, never rider or driver data.
- The read is stored on the post as `reference` and handed to the team as a
  **revision** — the same rail as the person's brief — so the writer, designer
  and editor all follow it, and keep following it on every later version.
- **Structure is copied, never content.** The prompt forbids the original's
  footage, faces, logo, music and words; `dontCopy` is shown in the queue.

The reel itself is still drawn by `reel.ts`: animated text in our look, built
on the reference's hook and beats. Filmed or AI-generated footage is not part
of this — that is the own-video upload and Higgsfield work still to come.

## 3b-3. The desk watches viral reels on its own (2026-12-21)

The section above only happens when somebody hands the team a video.
[`viralStudy.ts`](../backend/functions/src/social/viralStudy.ts) is the desk
doing it for itself, weekly, and feeding the result into how every reel is cut.

- **Finding them.** `youtubeViralShorts` in `platforms.ts`: `search.list`
  (type=video, short, ordered by view count, `regionCode`, nothing older than
  45 days) then `videos.list` for the real view, like and duration figures.
  Instagram is not an option — its permalinks are behind a login, so nothing
  can watch them. Authorised by the **connected channel's own token** (the
  already-approved `youtube.force-ssl`; no new scope, so no new Google
  verification) or a plain `YOUTUBE_API_KEY`. With neither it returns nothing
  and the callable says so, rather than inventing a video id.
- **Watching them.** The same `watchReference` as above, three a run, each
  stored at `viralReels/{videoId}` with its real numbers beside the breakdown.
  A reel is studied once; past 24 on file the oldest are deleted, because last
  quarter's style is not this quarter's.
- **What is learned is arithmetic, not an opinion.** `learn()` is pure and
  tested: the **median** real length and beat count (not the mean — one
  three-minute outlier must not stretch every reel), how many of them keep
  words on screen through most of their beats, and each hook with the views it
  earned. Under three studies it claims no caption look at all.
- **Where it lands.** `draftPost` is shown the hooks and the shape
  (`viralBlock`), and `renderAndAttach` passes the measured length and caption
  look into `planReel` — `learnedSeconds` is clamped to 12–45s, and a look the
  owner pinned always wins. So a raw video dropped into **My media** is cut to
  those beats like any other footage, which is what "edit it like the ones that
  work" actually means here.
- `researchStudyViral` (also takes pasted links), `researchViralStyle` reads
  back without spending anything, and `researchViralWeekly` runs Mondays 07:00
  PKT — an hour before the competitor sweep, so the morning's team reads it.

## 3b-4. The owner's own voice, spoken by the owner's own phone (2026-12-22)

The desk could always read a line aloud in a voice that belongs to nobody, and
could use the owner's *own* recording only when the writer happened to reuse
those exact words (`sameLine`), which is almost never. Cloning a voice needs a
model, and every route to one was shut: the paid APIs cost money, and the
open-source studios' bundled weights are non-commercial. OpenVoice v2 is the
exception — MIT, and small enough for a phone.

**So the phone does it, and [`voiceClone.ts`](../backend/functions/src/social/voiceClone.ts)
is only the post box.** There is no model on the server and no new bill:

1. `vexaVoiceWork` lists the video pieces that have a line and no take yet, each
   with a signed read-only URL to **the desk's own spoken read of that line**,
   kept as a WAV beside the reel. A phone cannot pull audio out of an MP4 — it
   has no ffmpeg and no decoder JavaScript can reach — so `renderAndAttach`
   stores `social/{postId}/voice-read.wav` whenever it speaks a line in a voice
   that is not already the owner's.
2. `vexaVoiceReference` turns one of the owner's My-media recordings into a
   22.05 kHz mono WAV with the ffmpeg the reels already use. That is the one
   audio format the app has to understand, and the only reason it needs no
   decoder of its own.
3. The app (`apps/vexa/src/myVoice.ts`) runs OpenVoice's extractor and converter
   through `onnxruntime-react-native` — 125 MB once per phone, then offline
   forever — and uploads the repainted read.
4. `vexaVoiceDone` records it and sets `voiceMissing`, and the sweep cuts the
   reel again exactly as it already does for a voice that failed (`needsMedia`),
   with `renderTries` capping that at three. No new machinery.

Audio in, audio out: no text, no tokeniser, no phonemiser on the device. That is
what makes it possible at all, and it is why the server keeps producing the
neutral read it always did.

**Words, always.** A take is stamped with the line it speaks and is refused the
moment the piece says anything else — the app sends back the line it was given,
`vexaVoiceDone` compares it with the piece as it stands now, `footage.ts` checks
it again at render time, and a kept read whose words have changed is simply not
offered. A reel showing one thing while the owner's voice reads another is the
piece lying to the viewer, which is the same rule the owner's real recordings
have always been held to.

**Per piece, not in the voice library.** The library is the handful of lines the
owner actually said, capped at 60. Filling it with a machine take of every reel
would blow that cap and, worse, hand the writer synthesised lines back to reuse
as if they were real recordings.

**What it does not do.** The words, the pace and the accent stay the desk's;
only the timbre becomes the owner's. Measured on two real speakers it closes
about half the distance between the two voices. It sounds like them reading the
line, not a recording of them saying it.

> `shortcut:` the two ONNX files are somebody else's export of MIT weights and
> the export itself names no licence, so the app links to them rather than us
> redistributing them. Export from the MIT checkpoint into our own bucket before
> this reaches a customer who is not the owner. The URLs are the `MODELS`
> constant in `voiceClone.ts` — one deploy to swap.

## 3c. Reading our own page

Everything above decides what to make. [`insights.ts`](../backend/functions/src/social/insights.ts)
decides what to make **next**, from what already happened.

An hour before the team starts, it reads how our own posts actually did through
the network's own insights — which cost nothing — and ranks them by the
**multiple over this account's own median**. Raw reach is not evidence: 400,000
views is a quiet Tuesday on one account and a discovery on another, and the only
baseline that says anything about the *post* rather than the account is the
account's own normal. Sends and saves are reported per thousand reached and are
weighted ahead of likes, because that is the order the ranker itself uses.

One model call turns that into a few sentences — what to do more of, what to
stop — and the standup reads it **before** the market read, because what a
stranger's account did is a hint and what ours did is evidence. The loop is the
point: make, measure, feed it back. That is the difference between a team and a
content generator.

Once a week the same desk scores the profile out of 100 against the twelve-point
rubric in the playbook — name field, bio, pinned three, highlights, the first
nine covers, whether the account looks alive — worst item first, with the
rewrites written out rather than described. It can read the text fields but not
the pictures, and it says so rather than pretending.

Both land in `socialInsights/{latest|profile}`, admin-read-only, and are shown
on **What is working**. Zero posts yet means it says so instead of inventing a
pattern from three data points.

---

## 3d. The five-day review, and what it changes by itself

`insights.ts` says which posts travelled. [`review.ts`](../backend/functions/src/social/review.ts)
answers the only question a customer pays for an answer to: **is this working,
and if not, why not?**

Every five days per workspace — a daily schedule with a per-workspace clock, so
each one counts from its own last review — and whenever somebody presses
**Review now** on *What is working*. It reads only documents the desk already
wrote, so the dig itself costs nothing, and answers in order:

1. **Was the job done?** What the settings promised against what actually went
   out. A piece that sat in the queue for five days did not happen.
2. **Did it reach anybody, and if not, why?** A ladder of causes, each reported
   only when this account's own numbers show it: nothing published, no reels,
   weak openings (the hook panel's own median), nothing being sent or saved, a
   profile strangers do not follow, a feed that went quiet.
3. **Is the money the right size?** The window's spend against what Meta's
   learning phase actually needs (`learningBudget` per running campaign), held
   to the owner's own daily limit — under-spending is the commonest waste there
   is, because a budget too thin never leaves learning. A low tap rate says the
   creative, not the budget.
4. **Who is ahead of us?** The competitor accounts the morning read already
   pulled through Business Discovery, compared **per thousand followers**, which
   is the only way a big account and a small one compare at all.
5. **Are the leads being closed?** The WhatsApp funnel from §6c: conversations
   live, waiting on the owner, won and lost. An unanswered lead outranks every
   other finding there is.

Each finding carries the numbers it was concluded from, the fix, and whether it
is Vexa's to act on or the owner's. A score out of 100 is the weighted mean of
only the dimensions that can be judged — a new account is not marked down for
having no reach trend yet — and the last twelve scores ride in the same
document, so "are we improving" has an answer.

**The half that is not a report.** The directives the review leaves behind are
written to `settings.learned` and rendered by `crew.learnedBlock` into every
employee's system prompt on every job, under the owner's own standing
instructions, which outrank them. Nobody is asked to do anything with the
report: the next five days are simply different. One model call turns the
findings into the paragraph a person reads; with no key the same paragraph is
assembled from the findings in code.

**And it gets better at trades it has never seen.** Each review's lessons are
merged into `vexaLessons/{industry}` — shared across every workspace, which is
the point: the twentieth estate agent to sign up should not start where the
first one did. What crosses that line is enforced by `scrubLesson`, not
promised: shapes only, no client name, no handle, no URL, and nothing carrying a
run of four or more digits. `industryOf` files a business from its own sign-up
words with a keyword list rather than a model call, because the same business
must land in the same pile twice. A new workspace is seeded from its trade's
pile on day one (`launch.ts`, step *content*), so Vexa turns up to a new estate
agent already knowing what works for estate agents.

The review lands in `socialInsights/review` and is shown at the top of **What is
working**.

---

## 4. The queue — four decisions

| Action | What happens |
|---|---|
| **Approve & post** | Publishes to the ticked networks, one at a time, with the per-network caption (and the YouTube title/description/tags verbatim). The queue shows each network as it goes. |
| **Ask for changes** | Your note goes back to the team, and only the stages you tick re-run. |
| **Reject** | It never goes out. It stays readable. |
| **Delete** | Gone. |

There is no "approve and wait" any more. **Approved means it goes out**: the
approval stamps `publishQueuedAtMs`, and `socialPublishSweep` (every five
minutes) posts anything approved that is not out yet — so a closed tab or a
dropped connection mid-post no longer leaves a piece parked in `ready`, which
the overview used to count as "going out" forever. A `ready` piece approved
before the sweep existed carries no stamp and is deliberately left for a person:
it may already have been posted by hand.

Three things make posting safe to press twice:

- **A claim.** `claimForPublish` takes the piece in a transaction; a second
  publisher — a double-click, the sweep — is refused while the first is live.
- **No second copy.** A network that already has the piece is skipped, so
  **Post again** after a partial failure retries only the networks that refused.
- **No hang.** A claim older than the run's own timeout belonged to a function
  that died; the sweep marks the piece failed with "press Post again".

The console's callables for team runs, renders and posts carry a 16-minute
client timeout. The SDK's default is 70 seconds, and a reel that Instagram took
two minutes to process used to come back as an error while it was actually
going out.

**Make the picture / Cut the reel** appears beside anything missing its media.
It runs the same renderer the team run uses, and a failure says the renderer's
own last words.

The queue shows who did what, the standup concept, the hook (with the
alternatives the writer offered), the slides or the video, the search brief, the
YouTube copy, the campaign brief, the caption — editable in place — the caption
per network, the numbers, the sources, and every round of feedback so far.

### Asking for changes is scoped, and the cost is why

| You tick | Who is called back in |
|---|---|
| Just the caption | The writer, one cheap call. Your files are untouched. |
| Redraw it | The designer rewrites the brief, then the manager. Files you already attached stay put — upload a replacement to change one. |
| Recut it | The editor and the ads expert, then the manager. |
| Redo the search work | The SEO and Google SEO experts. |
| Redo the ad brief | The ads expert alone. |
| Rewrite it | A fresh standup, then most of the team. |

Rebriefing the whole team because someone wanted a different word in the caption
is how you spend a month's budget in an afternoon.

**Feedback is permanent.** Every note is stored on the piece and fed to everyone
who touches it later, so "the hook is generic, open on the hands" does not have
to be said twice.

---

## 5. Telling them things — three different scopes

| Where | Applies to | Example |
|---|---|---|
| **Employees → brief the team** | everyone, every job, forever | Five boxes: who we are, what you want from a post, what you mean by viral, how people who reply are answered, and what must never happen. Written once on the first day and read on every job after it. Each box goes only to the people it is for. |
| **Employees → standing instructions** | everyone, every job, forever | The short note box for what is true *now*: "We are recruiting drivers in Lahore this month." "Never say cheapest." |
| **Employees → an individual's card** | that person, until they leave | "Rang: street light only, no studio shots." |
| **Queue → ask for changes** | one piece | "This hook is weak, open on the hands." |

One box for all three would mean either repeating yourself every morning or
accidentally turning one piece's note into a permanent rule. Personal direction
lives on the employee record rather than in settings, so it leaves when they do.

---

## 6. The ads desk — Meta ads, run by the social media manager

**Manage social → Ads.** You say what an ad should do ("get car owners in Lahore
to sign up as drivers this week"); the desk picks the objective, the audience and
the budget, makes the picture or the reel, **shows you the finished ad before any
network has heard of it**, and once you approve it creates the campaign and reads
it every three hours against what a click should cost in Pakistan. Code: [`ads.ts`](../backend/functions/src/social/ads.ts) (Meta, the
callables, the schedule) and [`adsExpert.ts`](../backend/functions/src/social/adsExpert.ts)
(the judgement, pure and tested).

The YouTube ads expert's *brief* in the content pipeline is unchanged — that is
still for Google Ads, by hand. The paid desk is Meta only.

### It was built behind exactly the three things this section used to ask for

| | |
|---|---|
| **Its own credential** | A Facebook **user** token with `ads_management` + `ads_read` — the Marketing API does not take a Page token. Captured by the same Facebook Login as Instagram, started from the Ads page, which is the only place the ads scopes are requested (an app without the Marketing API can still connect Instagram). Sealed at `system/socialAds/secret/credentials`. Lasts about sixty days; the page warns a week before and the sync says when it has expired. |
| **Its own approval step** | Two of them, and they answer different questions. **The creative** — anything the desk draws itself is stored as a draft (`adDrafts`) with nothing created at Meta, YouTube or TikTok, and shown on the Ads page under *Waiting for you*: the picture or the reel at a size you can read, the words, who it targets, the expert's case, and what a test audience made of it. **Approve & launch** creates the campaign with that exact creative; **Not this one** takes your reason and draws another against it; **Throw it away** costs nothing, because nothing was created. A post you already published, boosted as it is, skips the draft — you have seen it. **Then the money** — `mode`, asked the first time the page opens. `ask`: a recommended pause or budget rise waits for **Apply**. `direct`: the desk applies its own pauses and raises. `mode` governs what happens after Approve; it never lets an unseen creative reach a network. |
| **Its own budget ceiling** | `dailyCap`, set by the owner before anything can be made: the most the desk's own campaigns may spend in a day **together**. Every campaign also ends after at most `maxDays`, so the worst case is the cap times the days. `clampBudget` holds every launch, resume and raise to what is left of the cap, and refuses rather than shrinking below Meta's minimum. |

### Who decides what

- **Numbers that spend money are code, never the model.** The model proposes a
  plan (objective, cities, ages, copy, a budget); `normalisePlan` clamps every
  field and `clampBudget` decides the budget against the cap.
- **The goal is settled first.** Seven can be run (`AD_GOALS`): WhatsApp chats, leads,
  website sales, app installs, visits, reach and engagement. In the browser she asks for the goal, the
  offer, the people and the money, reads the rivals' ads in Meta's public Ad Library, and
  only then draws the ad. A plan designed in conversation is drawn as agreed, not planned again.
- **A chat ad** (`messages`) opens WhatsApp with the number linked to the Facebook Page and
  needs no website. With no number linked it is refused before anything is drawn.
- **What a goal needs at Meta** is read before anything is drawn ([`adsGoals.ts`](../backend/functions/src/social/adsGoals.ts)),
  and the owner is told the step that is missing. The answers are kept on `system/socialAds` as `goals`,
  so the planner and Vexa in the browser offer only what can run (`goalsNow`, on every plan and every reading).
  - `leads`: Facebook's lead form terms accepted for the Page
    (https://www.facebook.com/legal/leadgen/tos, by the owner, never by Vexa) and a privacy policy, found on the
    website or written on the Ads page. The form asks for the name, the phone number and up to three questions of
    the owner's (`ask`). Meta keeps what people write: **Get the leads** on the campaign opens its file. Showing
    leads inside Vexa needs the `leads_retrieval` permission, which Meta grants after App Review; it is not asked for.
  - `sales`: a pixel on the ad account that reported at least one `Purchase` in the last seven days.
    Meta looks for buyers by learning from purchases; with none it only spends.
  - `installs`: the Android app registered with Meta under its Google Play listing. An app without the Facebook SDK
    reports no installs, so its ad is bought and judged by taps (`counted: false`), and the draft says so.
    iPhone apps are refused: they need Apple's SKAdNetwork on the campaign.
- **Benchmarks.** What a click, a thousand views and an engagement typically
  cost on Meta in Pakistan (rupees; a dollar account divides by a fixed rate
  that only moves the yardstick). Once the account has two campaigns with a
  hundred link clicks each, **its own median replaces the market figure** — the
  same rule as the organic desk: our history is evidence, a market average is a
  hint.
- **The budget it suggests** is what Meta's learning phase needs — about fifty
  results in the first week — because a budget below that never leaves learning
  and its numbers never settle.
- **The verdict** (`diagnose`), in the order a media buyer reads a campaign:
  not running → still learning (under 48 hours or 1,000 impressions: *leave it
  alone*) → burning money (pause, only on strong evidence) → weak click-through,
  over-priced results or a worn-out audience (make a fresh creative) → winning
  (raise by 20%, at most every 72 hours — the step that does not reset learning).
- **Campaigns made elsewhere** are read and judged, and every button works on
  them, but the desk never steers them on its own. Only `managed` campaigns —
  the ones it made — are paused or raised without a person.

### The creative

The desk draws a 4:5 typographic card, or cuts a 20-second kinetic reel, with
the same renderers as the organic desk; or reuses a piece the desk already
made; or **boosts a post already live on Instagram** — usually the cheapest
result there is, because the organic numbers already proved it.

### The numbers

Each metric is defined twice: once for the model, in `AD_NUMBERS`
([`playbook.ts`](../backend/functions/src/social/playbook.ts), carried by the Ads desk
and the YouTube ads expert), and once for people, in the Ads page's "What CPM,
CTR, CPC…" panel. Change one, change the other.

- CPM, CTR, CPC, frequency and cost per result come from Meta, for the account
  and for each campaign.
- **Cost per order and ROAS are blended, and for the whole account only.** Meta
  cannot see a ride booked in the app, so `blended()` sets the week's completed
  rides and their commission (from the `analyticsDaily` cache, the same days the
  dashboard shows) against Meta's `last_7d` spend. ROAS is commission ÷ spend,
  because the commission is Velocity's revenue, not the fare: 1.0 is break-even.
  Riders who came on their own are counted too, so it flatters the ads. No
  campaign is credited with an order, and nothing steers money on it. Orders per
  campaign need tracking in the app (Meta's SDK or the Play install referrer),
  which means an app release.
- **Conversions and ROAS per campaign, where Meta can see them** (since
  2026-10-23). A Studio customer's sales, leads, WhatsApp chats, sign-ups or
  installs come back in the Insights `actions`, with purchase value in
  `action_values`. `conversionsFrom()` counts ONE kind per campaign, best first,
  by the first name Meta reports it under — Meta lists one purchase as
  `omni_purchase`, `purchase` and the pixel's own, and adding them would count
  every sale three times. ROAS is the pixel's value ÷ spend, or conversions ×
  the owner's "one sale is worth" (`valuePerConversion`) ÷ spend. With five or
  more conversions, ROAS decides first: ≥ 2 scales, < 0.7 pauses, in between
  keeps running untouched.

### The Meta Ad Expert improves what is running

In `direct` mode a worn-out campaign (`refresh`: weak CTR or frequency above
3.5) gets a fresh creative on its own — at most every four days, three times
per campaign. The model rewrites only the words (hook, first line, headline);
audience, budget and objective are held to the old plan. The new ad goes into
the same ad set beside the old one, and the old one (`retireAdId`) is paused at
the first reading after Meta approves the new one, so the campaign never goes
dark through a review. In `ask` mode the same thing is the "Apply: make a fresh
creative" button. The plan and the daily note also read `planningResearch()` —
this morning's market read plus the launch analysis — so a new angle is one
the competition is not already running.

### Why the CPM is what it is, and where the money buys least (2026-11-01)

Every sync also reads the week cut three ways — by placement
(`publisher_platform,platform_position`), by age and gender, by region — and
every ad's `quality_ranking` / `engagement_rate_ranking` /
`conversion_rate_ranking`. These are four extra Insights calls for the whole
account, and a refused one never stops the sync. `adsCost.ts` (pure, tested)
turns them into `cost` on each campaign with 1,000+ views in the week:

- **CPM level:** high, normal or low against the yardstick.
- **Reasons, biggest first:**
  - a below-average quality ranking;
  - the dearest placement, people or region that took 25% or more of the money at 1.4x or more the cheapest;
  - frequency above 3;
  - a cheap CPM that came from Audience Network.
- **The slices themselves.**
- **The waste:** a whole platform that took 10% or more of the money and bought its results at twice the campaign's price or more (or nothing at all), while another platform still delivers.

In `direct` mode the expert stops that platform on the ad set itself
(`withoutPlatform` keeps the rest of the targeting; Messenger goes with
Facebook; Facebook or Instagram always stays). It does this at most once a week
per campaign (`trimmedAtMs`), because a targeting change restarts learning. In
`ask` mode it is a "Stop showing on …" button (`adminAdAction` `trim`). The
daily note reads the reasons and the waste too.

### Real sales from the owner's store (WooCommerce, 2026-11-01)

Meta counts a sale only through a pixel, and most shops here have none, so
ROAS was conversions × `valuePerConversion`. `store.ts` gives it real orders:

- **Ads are tagged.** Every desk-made ad's link carries `url_tags`:
  `utm_source={{site_source_name}}&utm_medium=paid_social&utm_campaign={{campaign.id}}&utm_content={{ad.id}}`.
  Meta fills these in.
- **WooCommerce records the source.** Since WooCommerce 8.5 every order stores its UTM attribution in
  `_wc_order_attribution_*` meta.
- **Connecting** (Connected accounts → *Connect WooCommerce*) is WooCommerce's own
  `/wc-auth/v1/authorize` flow:
  - `storeStartConnect` makes a one-use `storeConnectStates/{state}` (30 minutes) and sends the owner to approve a **read-only** key on their own store.
  - WooCommerce POSTs the key to `storeWooCallback` (`acceptWooKey`).
  - The key is accepted only against that state, once. It is proved with one orders call, then sealed at `system/store/secret/credentials`.
  - The store must be https and public (`assertPublicUrl`).
- **Hourly read** (`storeSalesSync`, and *Read orders now*): the month's orders, paid ones only (processing, completed, on-hold).
  - Summed by `attribute()` into week/month totals, per Meta campaign id, and by source.
  - **Only totals are stored, never a customer's details.**
- **In the Ad Expert:** the sync folds a campaign's store orders into its week (`withStoreSales`) only when Meta saw no conversions of its own, so a sale is never counted twice. ROAS and the pause/scale decisions then run on real money.

Shopify and Daraz are not built: Shopify needs a public app review, Daraz developer access.

### It does not wait to be asked

When none of the desk's own campaigns is running or waiting for an Approve, the
expert proposes one itself — at most once a week (`proposeIfIdle`, from the
three-hourly sync): it **boosts our best recent Instagram post** (one that
reached at least 1.5x our normal on its own, from the page read), or with none,
the month plan's first paid idea. `ask` mode creates it paused for Approve, so
nothing is spent until a person says so; `direct` launches it inside the daily
limit. Every rupee still goes through `clampBudget`. A campaign the desk draws
itself uses the same photo cards as the posts, and a video ad gets footage,
music and a voice like the organic reels.

### Before it can run (console, not code)

1. The Meta app needs the **Marketing API** product added, and the person
   connecting must be an admin of the ad account. App-role users get the ads
   permissions without App Review.
2. Ads → **Connect the Meta ad account** → allow the ads permissions → pick the
   ad account and the Page.
3. Answer the two questions: the daily limit, and ask-first or direct.

A traffic campaign has run on a live account (20 November 2026). WhatsApp chats, leads, sales and
installs have not: their calls follow Meta's guides, so the first of each is the real test. Start it
in `ask` mode with a small limit.

## 6a. A Studio workspace's launch, and the calendar made ahead

`social/launch.ts`. Five steps, run in order by `socialLaunchSweep` (every 10
minutes, every live workspace) and started by the console the first time the
owner lands: **market analysis** (the owner's notes and links, a grounded
search, and an audience test — a simulated panel of ten customers built from
the read, verdict decided in code by `verdictFor()`), **content setup** (the
analysis fills only the EMPTY brief fields and competitors, this month and the
next are planned, `makeAheadDays` set to 30), **execute** (the desk switches
itself on once an account is connected and "ask me / post directly" is
answered), **sales funnel** (offer, stages, the Meta Ad Expert's first campaign
— created the moment the ad account, limit and mode exist — and the sales
agent's targets, again only where empty), **lead close** (needs the mailbox). A
step waiting on the owner (`needs_you`) lets the next one go ahead, so a
customer still waiting on Meta's App Review still gets a funnel. Studio only:
the house never has a `socialLaunch/state`, so the sweep skips it.

### The plans, and the Research Assistant (2026-11-01)

Three plans are sold (`studio/plans.ts`, mirrored in `lib/studio.ts`): the
**Research Assistant for Social Media** ($20, `research`), **Content** ($26,
`content`) and the **Social Media Manager + Meta & Google Ad Expert** ($32,
`all` — research, content, ads, and the sales, calling and email agents). The
old Sales agents ($17, `sales`) and ads-only (`ads`) plans are no longer sold
but stay in `PLANS`, so a workspace already on one keeps working. A page two
plans share takes several needs (`deskCall(['content', 'research'], …)`, a
`NEED_OF` array): Analytics (the page read and the profile audit) is the
content team's and the Research Assistant's both.

The Research Assistant's own job is the **dummy campaign** (`dummyCampaign` in
`ads.ts`, `researchDummyCampaign` callable, the Research page): the campaign is
planned the way the Ad Expert would (`planAd`), shown to the simulated panel and
rewritten once if weak (`pretestAd`), and priced (`forecast`) — nothing is made
at Meta and nothing is spent, so no daily limit applies. Each run is kept at
`researchTests/{id}`. Its results reach the **Social Media Manager** two ways:
`planContext` puts the owner's five latest dummies in front of every campaign the
manager plans, and every real campaign's own pretest is kept there too
(`by: 'manager'`), so the Research page shows what was tested before Meta saw it.
"Hand to the Social Media Manager" opens the Ad Expert's designer with the tested
campaign as its brief.

**Competitor ads** (`competitorAds.ts`, Research page). Two limits shape the design:

- Meta's Ad Library API returns commercial ads only for ads shown in the EU. For Pakistan it returns political ads alone.
- Scraping the Library website breaks Meta's terms.

So the owner brings the ads:

1. "Open their ads in the Ad Library" links to the competitor's live ads (country PK).
2. The owner pastes an ad's card or adds a screenshot of it.
3. A screenshot is read by our own Tesseract OCR (`readImageText`, no AI bill) and then deleted.
4. `readLibraryCard` reads the card's own lines: when the ad started running, how many versions run, and the Library ID (one doc per Library ad).
5. One model call says the hook, offer, angle and the lesson. It gives the pattern, never the words.

Ads are ranked by days running, because an ad that runs for weeks is paying for itself. Spend is never shown, because Meta does not publish it.

`competitorAdsBlock` puts the five strongest ads in front of every campaign the manager plans.

**Fetched automatically (`adLibrary.ts`, since 2026-11-01).** SearchApi's `meta_ad_library` engine reads the Library as a service:

- **The search:** `country=PK`, `active_status=active`, `sort_by=impressions_high_to_low`. "Fetch their live ads" returns a competitor's live ads, the most impressions first.
  - `fromLibrary` keeps only the competitor's own Page when it is among the keyword results.
  - It ranks them as `impressionsRank` and counts days running.
  - One model call reads the whole list.
- **Refresh:** a new fetch replaces that competitor's last one. Pasted ads stay. `competitorAdsWeekly` (Monday 08:00 PKT) refreshes up to five watched competitors.
- **Order:** the list and the manager's block sort by `byStrength`: impressions rank, then days running.
- **What is never involved:** no one's Meta account, and no spend figure, because Meta does not publish one.
- **The key:** Velocity's admin pastes the SearchApi key once on the house Research page (`adminSetAdLibraryKey`). It is proved with one search, sealed at the root `system/adLibrary/secret/credentials`, and shared by every workspace. `SEARCHAPI_KEY` in the deploy secrets is the fallback.
- **Budget:** each workspace gets `MONTHLY_SEARCHES` (40) searches a month (house 300), counted at `system/adLibraryUsage`.

**A campaign handed to the Ad Expert before the ad account is connected waits.**

1. The Ads page takes `?brief=` (from the overview's brain or the Research Assistant) into a `useDraft('ads.handedBrief')`. It survives the redirect to Connected accounts and a reload.
2. Connected accounts says a campaign is waiting.
3. The designer sends it as its first message once the account is connected, then lets it go.

**Velocity's own desk is day by day since 2026-10-28** (`makeAheadDays` default 0):
the owner found the 30-day batch meant a month written before a single morning's
research, and wanted the cost a day at a time. The 10am run reads the market and
makes that day's pieces. A Studio customer's launch still sets 30 (`launch.ts`).
See [RESEARCH_AUDIT.md](RESEARCH_AUDIT.md).

**Made in batches, posted on its day.** With `makeAheadDays > 0` the calendar
is made **in batches** (`makeAhead` + the pure `batchStep` in `pipeline.ts`):
the next 30 days — every planned piece *and every day's story* — are made in
one go, two pieces an hour, and then **nothing is made at all** until the made
calendar has fewer than `REFILL_DAYS` (3) days left; then the next 30 are made.
Between batches the desk only posts, replies and steers ads. The state is two
settings fields: `batchUntil` (a batch in progress, and the day it fills to) and
`calendarUntil` (the day the finished calendar reaches). This replaced a rolling
window on 2026-10-27: once the month was full it made one new day every day,
which kept the AI busy daily for a calendar that was already made — the owner
saw it on the Gemini usage page and asked for batches instead. A capped
workspace's batch stops at `BATCH_SHARE` (85%) of its month, keeping the rest for
comment replies and change requests.

**On the $1 trial day only the first 3 days are made** (`TRIAL_DAYS_AHEAD` in
`studio/plans.ts`, 2026-12-25). In 24 hours a batch makes up to 46 pieces, about
$1 to $1.50 of Gemini by estimate, and Stripe leaves about 67 cents of the dollar.
The batch waits after those days, still open, so once a plan is paid for the next
hour goes on with it to the usual 30.

A piece approved before its own Pakistan day is `scheduled`: the publish sweep
holds it until `dueAtMs(date, runHour)`, worked out from the hour as it is then,
so moving the posting time moves the month. Today's pieces, and anything
approved on or after its day, go out at once. Research is keyed to the day the
work happens, never the piece's date — so a batch is written in front of the
market as it was on the day the batch was made.

Only a model makes ahead — the local writer's piece would just wait for
approval. A month the model cannot plan is never left empty: `ensureMonthPlan`
lays the rotation over it and stores that, so the calendar shows every day;
"Plan the month" replaces it with the team's own plan. The plan only uses the
formats the owner chose (`settings.formats`): the model is told so, and
`normalisePlan` / `plannedSlots` drop any other.

## 6a-2. Product Hunt — what to sell, and where to buy it

**Vexa → Product Hunt** (`research` plan). Every other page assumes the business
already has something to sell. This one runs before that: pick a category (or
type what you are drawn to), say which country, and get back real products with
the evidence that people buy them, what they retail for there, what they cost to
source there, and the vendors to buy from — with links and prices.
Code: [`productHunt.ts`](../backend/functions/src/social/productHunt.ts).

### What it will not print, and why that is the feature

Jungle Scout and its kind show an **estimated monthly sales** figure beside every
product. That number comes from Amazon's Best Sellers Rank through a proprietary
model fitted on seller-reported data. We have neither the rank feed nor the
model. A plausible-looking "1,400 units a month" from us would be the single most
damaging thing on this desk, because it is precisely the number somebody bets
their savings against. So there isn't one.

What there is instead is only ever what a page actually stated:

| | |
|---|---|
| **rating + reviews** | a star average **and** the number of ratings it is from. One without the other is dropped — a rating with no count is a rumour. 4.6 from 12,000 reviews is proof of volume that needs no model behind it. |
| **retail / cost** | what it sells for in the owner's country, and the cheapest source price found there, both in that country's currency. |
| **sellers** | how many distinct sellers the search actually counted. |
| **vendors** | real, openable listing or supplier pages — local first, imports marked. `believableListing` drops anything that is not a page somebody can read a price on, including the model handing back its own search query. |

### Who decides what

Same split as the ads desk, for the same reason. **The model searches and
reports; `scoreProduct` scores, and it is plain arithmetic in that file, tested.**
A model asked to rank products will rank them confidently whether or not it found
anything.

Four checks, each worth the same, **each scored only when something real is
behind it**: proof people buy it (review count on a log scale, qualified by the
rating), the margin between the two prices, room to get in (and *nobody* selling
it scores low — in a real market an unsold product usually has a reason), and how
many pages back any of it. The score is the mean of the checks that could be
made, and `known` — how many of four — is printed beside it, because 80 from one
check and 80 from four are different answers and only the owner can tell them
apart. `gaps` says in words what the score is blind to.

A hunt is **one grounded search**, and with no engine that can search it refuses
rather than composing a product list out of the model's memory. Ten an hour per
user on top of the workspace's AI month.

### The workflow, which is the page

Pick → the ranked short list (best-*evidenced* first, not highest-scoring) → open
one for its vendors, its risks and its sources → hand it on. Every product
carries **Plan an ad for it** and **Make content for it**, which write the
product's own brief into `?brief=` for the Ads page and the overview's one box.
A product nobody can act on is a bookmark.

The one box hears it too: "what should I sell", "winning product", "kya bechun",
"supplier", "dropship" route to Product Hunt (`readIntent`, `HUNT`) before the ad
words are tried — somebody asking what to sell has nothing to advertise yet.

---

## 6b. The sales agent closes

`sales/inbox.ts` reads the mailbox the owner connected for sending (IMAP on the
matching host, read-only, `BODY.PEEK` — nothing in their inbox is marked read),
every 15 minutes, before anything is sent. A reply is matched by thread, then
address, then company domain (never a free-mail one); it stops everything
automatic for that lead and gets an answer drafted that waits for the owner's
Send. "Not interested" closes the lead; "stop" also suppresses the address.
Follow-ups: two at most, three and seven days after the first email, in its
thread, and only in a pass whose inbox read worked. `imapflow` is pinned at
2.3.0 (its releases were weeks apart before a burst of six in three days).
Written from the RFCs and imapflow's docs; not yet run against a live mailbox.

### The email agent (2026-11-07)

Same mailbox, page `/dashboard/social/email`, the Brain's fourth agent, and the
Gmail node on its ring. Two jobs:

- **Inbox** — opt-in (`inboxAgent`, off by default, because the inbox read used
  to promise it opened nothing but lead replies). On, the same read also takes
  mail a person wrote (`fromPerson`: not our own address, not no-reply/system
  senders, no List-*/Precedence/Auto-Submitted headers; Reply-To wins, for
  contact forms), ten a pass, oldest first, from two days back on the first
  pass. Each gets a kind, a one-line summary and a drafted answer stating only
  `mailKnowledge` as fact (`mailInbox/{sha1(Message-ID)}`). Answers go only on
  the owner's Send, in the thread, with a sign-off rather than the opt-out
  footer. "Stop emailing me" suppresses the address; a pitch to us is filed as
  needing nothing; anyone else joins the customer list.
- **Every customer** — `mailCustomers/{emailHash}`, from the inbox and from a
  pasted list. "Tell every customer this" (`campaign`) writes each their own
  email (name, note, what they last wrote), eight at once and ten a sweep
  after; `sendMode: 'direct'` approves drafts that passed the checks. Sent
  within the sales agent's daily cap, with its footer and suppression list.

An inbox agent that is on keeps `salesSweep` awake (`salesHasWork`).

---

## 6c. The closer — leads answered on WhatsApp, from the client's own number

[`closer.ts`](../backend/functions/src/social/closer.ts). Everything above
brings strangers to the door. This is the half that was missing: the ad runs,
the reel travels, somebody writes "price?" — and nothing happens until a human
notices. Most small businesses lose the lead there, not at the ad.

**The number is the client's own.** They register their WhatsApp Cloud API
phone-number id and a token on `/dashboard/social/whatsapp`; the pair is proved
against Meta before anything is stored, the token is sealed with
`SOCIAL_TOKEN_KEY` like every other one, and `vexaNumbers/{phoneNumberId}` maps
it to the workspace. Every inbound message still arrives at the one webhook in
`whatsapp/index.ts` — one Meta app can carry many WhatsApp Business accounts —
and `phone_number_id` is the only thing on the payload that says whose number it
is, so it is what routes the message. A number that belongs to no workspace
falls through to Velocity's own driver handling exactly as before. Worth saying
out loud on the page, and it is: a Cloud API number is a business platform
number, and whether the client can keep using it in the WhatsApp app at the same
time depends on Meta's coexistence being available to them.

**Four rules that are not style preferences.**

- **Short, or it is not read.** `trimReply` cuts every outbound to two sentences
  and 300 characters *in code*, because a model asked for "brief" writes six
  lines about a quarter of the time.
- **Their language, not ours.** `languageOf` reads what they typed — English,
  Roman Urdu, Urdu script — using the desk's own detector, and a message that is
  not decisive ("ok", "2", "thanks") leaves the conversation in whatever
  language it was already in.
- **A person who writes in is always answered; a conversation the business
  starts is rationed.** Meta allows free-form replies for 24 hours after their
  last message, and only an approved template outside it. So replies are never
  capped and outreach always is (`sendBudget`, the client's own per-day number,
  never above 1,000, nothing between 21:00 and 09:00 PKT).
- **Stop means stop, and a sheet is not consent.** One "stop", "band karo" or
  "بند" blocks the number for good, without waiting for a model. Uploading a
  list requires the client to state that those people asked to be contacted, and
  the claim is stored with the batch, because the number that gets reported is
  theirs.

**What it does.** One model call per inbound writes the reply in their language,
moves the stage (`new → talking → qualified → pitched → won | lost`), and keeps a
one-line summary and next step for the console. It hands over — and says nothing
itself — the moment somebody asks for a person, or the message reads as a
complaint, a refund or anything legal (`wantsHuman`). A lead who goes quiet gets
at most two nudges, twenty hours apart. A sheet row is opened with the approved
template and then talked to like anybody else. A plan that has run out keeps the
lead and stops the talking.

Every message both ways is appended with `arrayUnion`, never a
read-modify-write: two messages seconds apart are ordinary, and a customer's own
words are the last thing this desk may lose.

A comment that is a lead now gets the door too: `engagement.ts` classifies
`lead` as its own intent and answers it in public with the WhatsApp number, and
`holdReason` no longer holds a reply for carrying *our own* number — only
somebody else's.

---

## 7. Connecting an account

### Instagram and Facebook: one button

Instagram connects through **Facebook Login**, not a paste —
`backend/functions/src/social/meta.ts` and `components/social/instagramConnect.tsx`.
Press *Continue with Facebook*, sign in as whoever manages the Velocity Rides
Page, tick the Page, done. The backend then does what the paste flow asked a
human to do by hand:

1. `adminStartMetaConnect` mints a one-time `state` and returns the dialog URL.
2. Facebook redirects to `/connect/instagram` — a public page on our own domain
   whose only job is to hand the authorization code back to the console window
   and close. It is allowed to be public because a code cannot be spent without
   the app secret, which never leaves Cloud Functions.
3. `adminFinishMetaConnect` exchanges the code for a short-lived user token,
   exchanges **that** for a long-lived one, and reads `/me/accounts`. The order
   matters: Page tokens minted from a long-lived user token do not expire, and
   doing it the other way round gives you a desk that silently stops publishing
   about two months later.
4. `adminChooseMetaPage` stores the Page the admin picked — both the Facebook
   Page and the Instagram Business account attached to it, since they share one
   Page token.

Both end up in `connectVerifiedAccount`, the same function a pasted token goes
through, so there is exactly one path that writes a credential.

**Connect once, stay connected.** A failed publish, comment read or reply marks
the account broken only when its own credential then fails the profile read
(`flagIfDead`). Meta answers "…missing permissions, or does not support this
operation" about one story or deleted post too; on 2026-10-24 that reply about
a story flagged a healthy 157k Instagram account and every post after it
skipped Instagram. Stories are no longer asked for comments at all, and the
hourly `healAccounts()` re-checks every account in `error` with its stored token
and puts it back to connected when it answers. The **Check** button works on an
account in error too.

Setup is once, in the Meta console: add **Facebook Login** to the app that owns
the Page, whitelist `https://velocityrides.app/connect/instagram` as a valid
OAuth redirect URI, and paste the App ID and App Secret into the accounts page.
The secret is proved with a client-credentials call before it is stored, sealed
under `SOCIAL_TOKEN_KEY` at `system/socialMetaApp/secret/credentials`. If
`META_APP_ID`/`META_APP_SECRET` are in the function environment they win; failing
both, the `WHATSAPP_APP_ID`/`WHATSAPP_APP_SECRET` pair already deployed for the
WhatsApp Cloud API is used, because it belongs to the same Meta app.

### Google Ads: one button, read only (2026-10-28)

`googleAds.ts`, the same handshake as Meta's: an admin stores the app once on
Connected accounts → Google Ads (an OAuth Web client from velocity-fe379, where
the Google Ads API is on, and the manager id only if the ads account is reachable
solely through one), then "Continue with Google"
→ `/connect/google-ads` → pick the account. The refresh token is sealed at
`system/socialAds/secret/google` (never in Meta's `secret/credentials`, which
Meta's connect overwrites); the account's name sits on the ads config as
`google`, which is what the Brain lights.

It **reads**: the last 30 days and the ten biggest campaigns on Connected
accounts, and the last 7 days' spend added to blended ROAS (converted PKR⇄USD,
left out for any other currency). It **never creates or changes a campaign** —
that spends money and nothing here has met a live account yet.

**No developer token.** Google sunset them on 2026-09-09: the header is ignored
and a later major version will reject calls that send one, so none is stored or
sent. Access comes from the Cloud project that owns the OAuth client — Test
(test accounts only), Explorer (real accounts, 2,880 operations a day, applied
for on Cloud Console → Google Ads API → Overview), Basic, Standard. A Test
project reading a real account gets `CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`
(v25+), which the console turns into "Explorer access has to be approved first".
API version is one constant, `GOOGLE_ADS_API` (v26 on 2026-10-28; Google sunsets
each about a year after release).

### Everything else: a paste

For the networks Meta does not own, connecting is a **paste, not a redirect**.
You give the desk a token; the backend immediately spends it on a read call
against that network. If a profile comes back, the credential is real and is
stored sealed. If it doesn't, nothing is written and you see the network's own
error — `(#200) requires pages_manage_posts` tells you what to fix in a way
"connection failed" never would.

An OAuth button per network needs a reviewed app per network before it can
request publishing scopes, which is why Meta, YouTube and TikTok have buttons
and the rest are still a paste. The stored shape is identical either way.

| Network | Paste | Scopes worth double-checking |
|---|---|---|
| Facebook Page | long-lived Page token + Page ID | `pages_manage_posts`, `pages_read_engagement` |
| Instagram | *(use the button above)* — or the same Page token + IG Business account ID | `instagram_content_publish`, `instagram_manage_comments` |
| YouTube | *(Continue with Google, below)* | `youtube.upload`, `youtube.force-ssl` (for replies) |
| TikTok | *(Continue with TikTok, below)* | `user.info.basic`, `video.publish` |
| Threads | Threads access token | `threads_content_publish`, `threads_manage_replies` |
| X | OAuth 2.0 user token | `tweet.write`, `media.write` |
| LinkedIn | access token (+ optional organization URN) | `w_member_social` |

YouTube is the odd one out twice over: its access tokens last an hour, so what is
stored is a refresh token and the OAuth client that issued it; and it is one of
three networks that will not fetch a file itself, so the video is streamed
through the backend on a resumable upload. X and LinkedIn want the image bytes
for the same reason.

### YouTube, TikTok and TikTok Ads: a button

`videoConnect.ts` + `components/social/videoConnect.tsx`. All three come back to
one public page, `https://velocityrides.app/connect/video`, and the mark on the
front of the state (`yt.` `tt.` `ta.`) says whose sign-in it was. Finishing a
YouTube connect also adds it to the networks the team posts to. TikTok never joins
that list: each post goes through the Post to TikTok screen.

| Connection | App it signs in with | Set up once |
|---|---|---|
| YouTube | the Google OAuth client saved for Google Ads | YouTube Data API v3 on in that Cloud project; the address above added to the client's redirect URIs; consent screen **In production** (in Testing, Google kills refresh tokens after 7 days) |
| TikTok | developers.tiktok.com app, Login Kit + Content Posting API | the address above under Login Kit; Client key and secret pasted on the TikTok card |
| TikTok Ads | business-api.tiktok.com Marketing API app | the address above as the Advertiser redirect URL; App ID and Secret pasted on the TikTok Ads card |

**TikTok rules that shape this.** Each refresh replaces the refresh token and
kills the old one, so `rotate` stores the new one immediately. Until TikTok has
audited the app it can post only as `SELF_ONLY`, only to private accounts, for at
most 5 users a day. The audit is at
<https://developers.tiktok.com/application/content-posting-api>; TikTok's
guidelines refuse tools only for your own accounts, and require, per post, the
creator's name, a privacy choice with no default, interaction switches that start
off, the commercial-content switch, the music declaration and the user's express
consent. All of that is `components/social/tiktokPost.tsx`, on each piece in Content &
calendar, posting through `adminPostToTikTok`. Do not default a choice to save a tap.

**Ads.** The Brain's New campaign agent runs on Facebook & Instagram, YouTube or
TikTok (`videoAds.ts`), under the same `dailyCap`, `maxDays` and `ask`/`direct`
mode as Meta, with a new reel every time. YouTube is a Demand Gen campaign with
only the YouTube channels on, and needs both Google Ads and the channel connected;
the reel goes up unlisted first. TikTok is Pakistan-wide. Neither has run against a
live account. Both can be launched, paused and ended, and their numbers are read
every three hours, but unlike Meta they are not steered on their own.

### Where the tokens live

`socialAccounts/{platform}` holds the profile — name, handle, follower count,
status — and the console reads it live.

`socialAccounts/{platform}/secret/credentials` holds the token, encrypted with
AES-256-GCM under `SOCIAL_TOKEN_KEY`. **Every client read of that subcollection
is denied, admins included** (see `firestore.rules`). A Facebook page token is a
password that can post as Velocity to the whole audience; only Cloud Functions
has any business holding one.

`socialOAuthStates/{state}` holds the few minutes between *Connect* being
pressed and a Page being chosen — including the Page tokens Facebook just
returned, sealed with the same key. Unlike every other social record it is
**closed to the console as well**, because nothing client-side ever needs it:
the `state` string travels through the redirect, and the callables look the
document up with the Admin SDK.

This is the single backend secret that **fails closed**. With no
`SOCIAL_TOKEN_KEY`, accounts simply cannot be connected, because the alternative
is storing publishing credentials in the clear.

---

## 8. Comments

Every two hours, whoever holds the social-manager job reads the comments under
everything published in the last fortnight, classifies each one, and drafts a
reply in their own name. Whether that reply is *sent* is a separate switch
(`autoReply`), off by default. With nobody hired into that job, nothing is
drafted at all — an unanswered comment is better than one answered by a system
with no name against it.

Three things it will not do, whatever the settings say:

- **Never auto-answers a safety comment.** Anything about a crash, harassment, a
  woman feeling unsafe or the police is marked `escalated` and left for a person.
- **Never argues.** Complaints get an acknowledgement and a route to support.
- **Never invents a fact.** Same FACTS rule as the writer.

Spam is closed without a reply. Comment reading works on Facebook, Instagram,
Threads and YouTube; TikTok, X and LinkedIn are publish-only here.

---

## 9. Secrets

Each is its own GitHub Actions secret, assembled into the functions `.env` by
`.github/workflows/deploy-functions.yml`. None of them goes in the
`PAYMENTS_GATEWAY_ENV` block — that block is overwritten wholesale and cannot be
read back, so anything appended to it has to be retyped from memory.

| Secret | Without it |
|---|---|
| `SOCIAL_TOKEN_KEY` (`openssl rand -base64 32`) | accounts cannot be connected; nothing publishes |
| `ANTHROPIC_API_KEY` | the desk drops to the next engine it has — Gemini, free, then local |
| `GEMINI_KEY_RESEARCH` | with no Anthropic key either, there is **no market read**: the two engines below cannot search |
| `FREE_MODEL_ENV` | with neither key above, the desk writes locally: plainer, and no market read |

Only one of these is a hard stop. `SOCIAL_TOKEN_KEY` is: a page token is a
password and storing one in the clear is not an option, so with no vault there
is nowhere to post. `ANTHROPIC_API_KEY` used to be, and is not any more.

⚠️ Rotating `SOCIAL_TOKEN_KEY` makes every stored token unreadable. Reconnect
each account afterwards.

### Four engines, in order

`engine.ts` is the one door every stage knocks on. It picks, in this order:

| | Engine | Turned on by | What it cannot do |
|---|---|---|---|
| 1 | **Claude** | `ANTHROPIC_API_KEY` | — (the only paid one) |
| 2 | **Gemini, free tier** | `GEMINI_KEY_RESEARCH` | render a picture; be relied on for privacy (see below) |
| 3 | **A free model** | `FREE_MODEL_KEY` | search the web, so no market read |
| 4 | **Local** | nothing | search, read a change request, or audit the profile |

Whichever comes first answers *everything* that day — the desk is deliberately
not split by task. One exception, since 2026-10-24: an engine whose account
refuses for money or quota (402, 429, "credits", "quota", "billing" —
`outOfCredit()`) sits out for an hour and the next one answers the same request.
Gemini's "prepayment credits are depleted" had stopped the whole desk that day. A deployment where Claude writes and Gemini searches would
save a few cents a month and would cost the one property that file exists to
keep: one engine, named in one place, answered every stage of a piece.

Stages ask `modelReady()` and take their local branch when it is false. They do
**not** ask which engine answered — a stage that behaves differently per vendor
is a stage that will be wrong for the next one. The console says which is
running; the post carries an `engine` stamp; `shouldAutoPublish` asks only
whether something *thought* about the piece.

### Gemini's free tier: the one free engine that can search

`src/social/gemini.ts`. It was added for one hole: with no paid key there was no
market read at all, because neither of the engines below it can search and both
say so rather than inventing one. Google's free tier can, and their pricing page
is the whole business case — *grounding with Google Search: free of charge, up to
500 RPD* on `gemini-2.5-flash-lite`. The desk uses one read a morning.

One bare key, not a block: AI Studio hands you a key and that is the entire
configuration. Four things in that file are deliberate:

- **It speaks the Interactions API**, not `generateContent`: one POST to
  `/v1beta/interactions` with `model`, `system_instruction` and `input`, the key
  in an `x-goog-api-key` header. The reply is a list of *steps* — the searches,
  their results, then the answer — so it is walked, and **only** the
  `model_output` step becomes the post. A walker that scooped up every step with
  text in it would publish a thought summary.
- **A grounded call goes to `GROUNDED_GEMINI_MODELS`**, the first and then the
  second. Text is free on every current Flash; free *grounding* is 2.5 Flash-Lite
  only — "not available" on the free tier for everything newer — and 2.5 is
  closed to new projects, so a new paid key searches on 3.5 Flash-Lite. A better
  writer can be typed into the console's model box without the morning read
  quietly following it. (2.5 Flash, which did both, was retired on 1 December
  2026, and until this list every search on the free key was refused.)
- **JSON mode is never asked for**: the bare shape is refused with a 400, and
  every prompt already asks for one JSON object.
- **What Google says about our key stays with us.** "Your prepayment credits are
  depleted" on a customer's post reads as if they had to pay Google. `forReader`
  (`engine.ts`) gives a customer plain words; the house still reads the reason,
  there and on the AI usage page.
- **`store: false` on every call**, so Google keeps no copy of the thread. Be
  plain about the rest: on the **free** tier Google may use what is sent to
  improve their products. What is sent is brand material, a competitor list and
  public figures — no rider or driver data reaches this engine, and nothing in
  it reads the database. That trade was made knowingly; `ANTHROPIC_API_KEY`
  takes precedence the moment it exists.

The sources stored next to the script are the model's own `url_citation`
annotations — the pages it actually read. Nothing is scraped and nobody's app is
read.

### The third engine: any OpenAI-compatible endpoint

`src/social/freeModel.ts` speaks the dialect nearly every provider speaks —
`POST {base}/chat/completions` with `messages` — so the provider is three
environment variables inside `FREE_MODEL_ENV` rather than a file:

```
FREE_MODEL_KEY=...                              turns the engine on
FREE_MODEL_URL=https://api.groq.com/openai/v1   optional, this is the default
FREE_MODEL_ID=openai/gpt-oss-120b               optional, this is the default (Llama 3.3 70B was shut down 2026-08-16)
```

Free tiers change their limits, their models and their terms, and the provider
we are on today is not the one we will be on in a year. Changing it is a secret
change, not a deploy. The default is Groq because of the limits — about 30
calls a minute and 1,000 a day against a desk that needs fifteen — no card, and
no training on what is sent.

Three behaviours in that file are deliberate and must survive a rewrite:

- **A grounded request is refused outright**, before any call is made. No free
  endpoint can search, and the danger is not a failed market read — `research.ts`
  has always handled that — it is a model answering the research prompt anyway,
  from nothing, and a composed market read reaching the standup looking exactly
  like a real one.
- **JSON mode is asked for and dropped on the first 400 that mentions it**, for
  the life of the instance. A smaller model is markedly steadier with it, and
  `extractJson` was always the real net.
- **Daily quota refusals are not retried.** Waiting fifty seconds to be refused
  again burns the clock of a run that has one; a per-minute refusal is waited
  out, a per-day one is reported.

### The last engine: writing with no key

`src/social/local/` is a writer that needs no key, no network and no quota. It
is reached by one check — `if (!modelReady())` — at the top of every stage, so
the pipeline, the console and the queue are unchanged and any model key
appearing later switches everything back with no migration.

It works by inverting something the desk already owned. `lint.ts` is 900 lines
of deterministic critic: it scores a hook on length, specificity, stakes,
frontloading and whether the viewer is addressed; it lints a caption against the
fold, the five-tag cap and the one-ask rule; it times a voiceover at 165 words a
minute and faults a beat over four seconds. All of it was built to mark the
model's homework. Pointed the other way it is a fitness function — so the local
engine generates every piece its material allows, scores them all, and keeps the
one the critic has nothing left to say about.

| | `claude.ts` | `local/` |
|---|---|---|
| Hook, caption, script | written | composed from `material.ts`, then selected |
| Numbers | instructed to use FACTS only | **cannot** name a figure whose fact is absent |
| Market read | live web search | none — says so, never invents a trend |
| Per-network captions | asked to respect limits | applies them exactly |
| Page lessons | describes the numbers | computes them (better) |
| Profile audit | yes | no local equivalent |
| Change requests | read and applied | cannot be read; the caller says so |
| Cost / failure modes | per call; refusals, quota, timeouts | none |

The honest limit is that the ceiling is the material. It will never write a
sentence nobody wrote down, never notice that today is different, and over a
long run the feed reads as a family of shapes. Variety is rotation plus
selection, which is not the same as having an idea — so a real model still
wins whenever a key exists, and the console says which engine ran.

Two things to know before editing `material.ts`:

- **Every line that names a figure declares the fact it needs.** A line whose
  fact is zero or missing is dropped before scoring. That is HARD_RULES #1
  enforced in code, and it matters more here than it did with a model, because
  a template will happily print "Rs 0" where a model would have hesitated.
- **The timer ignores a proper noun at the start of a sentence** (its regex is
  `(?!^)`), so "Velocity Rides checks the papers" counts as having nothing
  checkable in it and "The Velocity Rides check covers the papers" does not.
  Spoken lines are written around that, and the tests enforce it.

### Pictures, voice and the month's ceiling

**Superseded 2026-10-27.** The same `GEMINI_KEY_RESEARCH` now draws pictures
(`geminiImage`, `gemini-nano-banana-2.1` at 1K, priced per picture on the meter)
and reads the voice-overs (`geminiSpeech`, with the lite TTS behind it). Video is
still never generated — reels are cut with ffmpeg over stock footage — because
Veo was by far the largest line on the old bill.

Everything that reaches Gemini checks the workspace's month first — the engine
for text, `pictureFor` for pictures, `voiceOver` for the voice, `watchReference`
for a reference video — and `overBudget` stops `CAP_RESERVE_USD` ($0.10) short of
the cap, so the call that would cross it is never made (each instance's view of
the spend can be a minute old). The month's ceiling is the plan's `aiUsd` — $3
the Research Assistant and Content, $5 the whole team (and the legacy ads-only
plan) — plus credit days bought.
AI phone calls are recorded with `apart: true`: they stay on the meter's total
(`usd`) but also land in `apartUsd`, which `allowanceUsd` subtracts, because the
agent package pays for them and they must never use up the content month.
Claude is the house's engine only — the meter cannot price it, so it never
writes for a customer. A free model (if configured) carries a spent customer on
at no cost.

### The model id is a setting, not code

`textModel` is editable on the Employees page, so a rename is a settings change
and not a redeploy. It is **one box shared by all three model engines**, and
whichever one is running corrects a value belonging to another rather than
sending it to an API that will refuse it: Claude takes only `claude-…`, Gemini
only `gemini-…`, and the free engine ignores both prefixes. So a desk that
changes engines keeps working with the old id still sitting in the field, which
is the normal state rather than a mistake — the console says when it is doing
that.

The one value in that box that is *overridden* rather than corrected is a Gemini
id on a grounded call: the market read searches with its own models, whatever
is typed. See the Gemini section above.

| | Default | Used by |
|---|---|---|
| Text (Claude) | `claude-opus-5` | standup, research, writing, SEO, search, ads, captions, briefs, replies |
| Text (Gemini) | `gemini-3.5-flash-lite` | the same, when Gemini is the engine |
| Grounded (Gemini) | `gemini-3.5-flash-lite`, then `gemini-2.5-flash-lite` | every web search — a paid key is answered by the first, a free one by the second |

---

## 10. Before the first live post

The API adapters were written from each platform's public documentation, the way
the payments adapter was. Meta, TikTok, X, LinkedIn and YouTube all gate
publishing behind app review and scopes that only exist on an approved app, so
**the first successful post from a new app is the real test**. Work through it in
this order:

1. Add `SOCIAL_TOKEN_KEY`, redeploy, and connect **one** account.
2. Hire a team — one of each is fine to start; rename them to whatever you like.
3. Leave automation off. Press **Make one now** on the overview and pick
   **Post** — the cheapest format: one frame to make.
4. Read what comes back in the queue, including who did what. Try **ask for
   changes** on the caption once; that is the cheapest way to see the loop work
   end to end.
5. Publish that one piece by hand, to one network.
6. Brief a **reel** and read the cut. It is the brief you shoot or render from
   somewhere else; attach the file and publish that one by hand too.
7. Only then set a run hour and turn automation on.
8. Turn the comment inbox on. Read a few dozen drafted replies before you even
   consider `autoReply`.

### Steps 7 and 8 are one button

**Start the desk** on the overview writes `enabled`, `dailyStory`,
`autoRenderVideo`, `learnFromOwnPage` and `engagementEnabled` in a single
`adminUpdateSocialSettings` call, and the card above it names all five in
words first. They used to be four checkboxes across three cards on the
Automation page behind a Save button, which is a fair part of why the desk sat
paused with everything else in place for weeks.

What it deliberately does **not** write is `autoPublish`. That one publishes
under Velocity Rides' own name with nothing in front of it, so it is its own
question — asked once on the overview, then a button on the desk card. **Pause the desk** writes
`enabled: false` and nothing else: a stop, not a reset.

---

## 11. Data model

| Path | What |
|---|---|
| `socialEmployees/{id}` | one person: name, role, title, personal direction, status, and what they have worked on |
| `socialAccounts/{platform}` | profile + status; admin-readable |
| `socialAccounts/{platform}/secret/credentials` | sealed token; **no client access** |
| `socialPosts/{YYYY-MM-DD-format}` | the team snapshot, the work log, the plan, script, SEO, search and ads packs, media, captions, targets, results and feedback history |
| `socialResearch/{YYYY-MM-DD}` | the day's market read and the pages it came from |
| `socialInsights/latest` | how our own posts did, ranked against our own median |
| `socialInsights/profile` | the profile, scored out of 100, with the rewrites |
| `socialInsights/review` | the five-day review: the score and the last twelve, delivery, reach, spend, the competitor gap, the funnel, the findings and the directives |
| `salesChats/{waId}` | one lead's WhatsApp conversation: every message both ways, the stage, the language, the summary and whose turn it is |
| `system/whatsapp` | the client's own WhatsApp number, its template, the daily ration and today's count |
| `system/whatsapp/secret/credentials` | the sealed WhatsApp token; **no client access** |
| `vexaNumbers/{phoneNumberId}` | which workspace a connected number belongs to, so the one webhook can route an inbound. Root level, **no client access** |
| `vexaLessons/{industry}` | what the desk has learned about one kind of business, pooled across every workspace: shapes only, no name, handle or figure |
| `socialAds/{campaignId}` | every Meta campaign in the ad account: status, budget, this week and lifetime numbers, the verdict, and — for the desk's own — the plan, the preview and every action taken |
| `adDrafts/{id}` | a campaign worked out and drawn in full with **nothing created on any network**: the plan, the rendered picture and reel, the budget already held to the limit, the forecast and the test panel. Deleted when it is approved, redrawn or thrown away |
| `productHunts/{id}` | one Product Hunt search: the products, their ratings, review counts and prices, the local vendors with links, the risks, the score (computed, never the model's) and every page it read |
| `system/socialAds` | the ad account, the owner's limit and mode, the account's week and daily series, and the expert's note |
| `system/socialAds/secret/credentials` | the sealed ads user token; **no client access** |
| `socialComments/{platform}_{commentId}` | one comment, its reading, and the reply |
| `system/socialAutomation` | the settings the scheduler and everyone reads |
| `viralReels/{videoId}` | one short video the research desk watched for itself: its real view, like and duration figures from YouTube beside the breakdown of how it is built. Backend-written only |

A piece carries two voice fields, each with the **words it speaks**:
`voiceRead` is the desk's own read of the line, kept so the phone has something
it can repaint; `clonedVoice` is the take the phone sent back. Both are dropped
the moment the line changes. The take lands in Storage under
`socialVoiceClone/{postId}.wav`, and the reference the phone learns from at
`socialVoiceClone/reference.wav`.

`system/` rather than `config/` for the settings: `config/{doc}` is readable by
every signed-in user because fares and ride settings live there, and the
marketing brief does not belong in the mobile app's cache.

Media lands in Cloud Storage under `social/{postId}/` — `video.mp4`, `cover.png`,
`slide-1.jpg`…. An attached image is re-encoded as JPEG whatever was uploaded,
because that is the only image format Instagram publishes; posts before
2026-10-20 still carry `slide-N.png`. Instagram, Facebook, Threads and TikTok all *pull* files from a
URL rather than accepting an upload, so each is served over a time-limited signed
URL — falling back to a public object if the bucket cannot sign, which is
unremarkable for media that is about to be posted publicly anyway.

Posts made before formats existed carry a single `video` field and no `media`
array. One shim (`postMedia`) reads both; there is no migration, because those
documents are a calendar archive and rewriting history to make an old post look
like a new one buys nothing.

---

## 12. Callables

| Function | What it does |
|---|---|
| `researchStudyViral` | watch the market's most-viewed short videos (or links you paste) and read back everything learned |
| `vexaVoiceWork` | which pieces are waiting for the owner's voice, where the desk's read of each sits, and which models to run |
| `vexaVoiceReference` | one of the owner's own recordings as a plain 22.05 kHz WAV, for the phone to learn from |
| `vexaVoiceDone` | record the take the phone made and have the reel cut again |
| `vexaVoiceForget` | drop the take; the reel goes back to the desk's own read on its next cut |
| `researchViralStyle` | read back what was learned, without watching anything new |
| `adminGetSocialRoles` | the jobs you can hire for, and what each would do |
| `adminHireSocialEmployee` | hire someone, with a name |
| `adminUpdateSocialEmployee` | rename, retitle, re-brief, or send off duty |
| `adminFireSocialEmployee` | remove from the roster (their credits stay) |
| `adminSeedSocialTeam` | hire one of each, for a first run |
| `adminGetSocialConnectSchema` | what the connect form should ask for, per network |
| `adminConnectSocialAccount` | verify a pasted credential, then seal and store it |
| `adminGetMetaConnectState` | whether one-click Instagram is possible, and the redirect URI to whitelist |
| `adminSetMetaApp` | prove a Meta App ID + Secret against Facebook, then seal the secret |
| `adminStartMetaConnect` | mint the one-time `state` and the Facebook dialog URL |
| `adminFinishMetaConnect` | spend the code, and report the Pages the grant reached |
| `adminChooseMetaPage` | store the chosen Page and its Instagram Business account |
| `adminVerifySocialAccount` | re-check a stored credential |
| `adminDisconnectSocialAccount` | delete the credential; keep the profile row |
| `adminGetSocialSettings` | settings, which keys are configured, and what the roster cannot do |
| `adminUpdateSocialSettings` | validated write |
| `adminSelfReview` | run the five-day review now, and apply what it decides |
| `vexaCloserState` | the connected WhatsApp number, the ration left today, and the funnel by stage |
| `vexaConnectWhatsApp` | prove a phone-number id and token against Meta, seal the token, claim the number for this workspace |
| `vexaDisconnectWhatsApp` | release the number and delete the token |
| `vexaSetCloserSettings` | the daily ration, the template, and whether Vexa sends by itself or waits |
| `vexaUploadSheet` | queue a pasted list of numbers, with the client's statement that they asked to be contacted |
| `vexaSendMessage` | the owner's own words into a live conversation, inside the 24-hour window |
| `vexaChatAction` | take a conversation over, give it back, mark it won or lost, or never message that number again |
| `vexaRunOutreach` | open what is queued and nudge who went quiet, now |
| `adminGenerateSocialPost` | put the team on a piece, for a date and format |
| `adminRequestSocialChanges` | send a piece back with feedback; re-runs only the scoped stages |
| `adminReviewSocialPost` | approve / reject, optionally publish |
| `adminPublishSocialPost` | publish, or retry the networks that failed |
| `adminScheduleOwnReel` | book a person's own finished reel for one exact minute; approved by that press, no team and no model |
| `adminWriteReelScripts` | write the day's checked scripts for the owner's reel machine, a program on their own PC that draws and voices them for nothing |
| `adminAttachSocialMedia` | attach a video or slide made outside the pipeline |
| `adminDeleteSocialPost` | remove a piece |
| `adminRenderSocialPost` | draw the pictures, or cut the reel, for a piece that has none |
| `adminSetAdsSettings` | the daily limit, the longest campaign, the link, ask-first or direct |
| `adminDraftAd` | a brief in, a finished ad out — planned, drawn, tested and stored for the owner to look at. **Nothing on any network**, so this one cannot spend |
| `adminDiscardAdDraft` | throw a draft away; there is nothing to undo |
| `adminCreateAd` | a brief in, a campaign at Meta out — launched or waiting, held to the limit. Handed `source: { kind: 'draft' }` it re-uses the creative the owner approved rather than drawing a new one |
| `adminAdAction` | launch, pause, resume, set budget, apply the recommendation, end |
| `adminSyncAds` | read the ad account now and judge every campaign |
| `productHuntSearch` | one grounded search for products worth selling in a country, with their real ratings, prices, local vendors and risks |
| `productHuntForget` | throw a hunt away |
| `adminSyncSocialComments` | read the comments now, and draft replies |
| `adminReplySocialComment` | send one reply |
| `adminSetCommentStatus` | close a comment without answering it |
| `adminReadOwnPage` | read our own numbers now and rank them |
| `adminAuditProfile` | score the profile now |
| `socialDailyContent` | the hourly scheduler tick (not callable) |
| `socialPageRead` | the daily read of our own page, an hour before the team starts (not callable) |
| `socialProfileAudit` | the weekly profile score (not callable) |
| `socialEngagement` | the two-hourly comment pass (not callable) |
| `socialPublishSweep` | every five minutes: post what was approved, free what got stuck (not callable) |
| `socialAdsSync` | every three hours: read, judge and — in direct mode — steer the desk's own campaigns (not callable) |
