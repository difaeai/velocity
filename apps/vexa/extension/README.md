# Vexa in Chrome

Vexa as a browser extension. She hears Urdu and English, answers aloud, and does the work on the page that is open or on
the person's Vexa desk: posts, reels, ads, comments, their store. It signs in to the same account as the phone app, calls
the same functions and keeps the same chats, so either one can carry on from the other. The account needs a paid plan.

She first asks which language to speak, English or Urdu, and then says who she is and all she does (`INTRO` in `lines.js`). The
language can be changed at the top of her box, or by saying so. From then on it is a conversation: before she begins a job she
says how she understood it and waits for a yes, and whoever cuts in while she talks or works is heard. She falls silent, lets
them finish, and takes that up first. A yes to begin is never a yes to send, post or pay: those are asked by themselves.

* **Voice**: press Vexa beside the address bar. She sits on the page and stays there from tab to tab. **Talking mode** is one press: from then on you talk by turns, without another press, until you press it again or nobody has spoken for ten minutes.
* **Text**: "Type instead" on her box opens her at the side of the window. "What I can do" there begins a sentence for her.

She learns as the phone app does: her team watches a video, the one that is open or one from an address, and makes the next posts
the way it is built, or makes one like it; a rule ("always say that delivery is free") is kept for every piece. YouTube is watched
from its address. On any other site (Instagram, TikTok, Facebook, X) she plays the video where it is, for 90 seconds at most, and
uploads a small copy in pieces, which our server reads once and deletes; where the site forbids recording, one picture a second
without the sound. She cannot watch what does not play in the page itself: a video in a frame of another site, or a film with copy protection. She also tests an ad before money is spent,
thinks up ideas for a running one, finds buyers and writes to them, and finds the people who can help. Go Viral campaigns, My media
(own pictures and voice) and meetings with the team are in the phone app only.

In a shop she goes through the orders and takes new ones, also those that come by phone or in a message. On WhatsApp Web, when the
person has it open and linked, she reads the chats and answers. Every message is shown with the name of who gets it and waits for
a yes of its own, one chat at a time. WhatsApp allows no automatic or bulk messages, and may close an account that sends them.

Chrome's own pages (settings, downloads, history, bookmarks, extensions) she can open. Chrome lets no extension read or press
anything there, so she says what to press.

## Install it from this folder

1. Open `chrome://extensions`, switch on **Developer mode**, press **Load unpacked** and choose this folder.
2. Press the puzzle piece beside the address bar and pin Vexa.
3. Open any website, press Vexa, read the card and press **I agree**, then **Sign in to Vexa**.
   Allow the microphone, and choose a plan if the account has none.

After getting a newer version, press the round arrow on her card in `chrome://extensions` and reload the open pages.

## Where things are

| File | What it is |
| --- | --- |
| `vexa.js` | Vexa herself, in a hidden page: her ears, her voice, and one request from start to end |
| `core.js` | Her judgement: what counts as a yes, what needs one, which fields are private |
| `lines.js` | What she says by herself, in each language, and the free talk before a plan is bought |
| `page.js` | Her eyes and hands inside the page |
| `background.js` | The only part that may touch the browser's tabs |
| `box.js`, `view.*` | What is seen of her, on the page and at the side |
| `api.js` | The back end, the sign-in and the payment |

What to do next is decided by `vexaAgentStep` (`backend/functions/src/studio/agent.ts`). Work on the desk goes through
the desk's own functions (`agentDesk.ts` beside it).

## The history

Every chat is kept on our servers, for each question what she did and what came of it (`keepTurn` in `chat.ts`): "Your chats" at
the side lists them, named after what was done there, and any of them can be opened and gone on with. After an hour's rest a new
one begins by itself. The phone app and the website show the same ones. Work that ends later is written into the chat where it was
asked for, and a job that is stopped keeps what was done by then.

## A free talk, then the plans

After the sign-in she looks up the account's plan. While none runs she asks about the person's work, says what she takes over
and shows the card with the plans. This talk costs us nothing: her lines are ready-made (`lines.js`), the voices and the
listening are Chrome's, no page is read, and what is said goes to neither our server nor the model. What they said they want
done is kept in memory, and after they have paid she asks whether to begin with it.

* The plans and prices come from our website (`app/vexa/plans/route.ts`), so a new price needs no new version in the store.
* "Pay" asks `studioCardCheckout` for Stripe's page and opens it in a tab. The payment card is typed there. She is not on
  that page, and of the tab only the address is looked at. An address that is not Stripe's is not opened.
* A new customer comes back to `/studio/start` on our website, which opens the workspace; the extension never does. She starts
  as soon as the plan runs.
* While cards are switched off (`cardLive` on the Receiving accounts page), for a new customer whose email is not proved, and
  when our website does not answer, the card only links to our website. Bank transfers are always made there.
* The server has the last word (`deskCall`). When she cannot look the plan up she lets them in, and the server refuses whoever
  has not paid.

## Five hours at a time

What a person asks for themselves is counted in windows of five hours (`backend/functions/src/ai/fiveHours.ts`); the daily posts
and replies are not part of it. Under the box she shows how much of the window is used and when it is fresh again. When a request
does not fit any more the server answers 429 with `details.fitsAtMs`. She keeps the job, says so, and shows a card with credits:
bought through the same `studioCardCheckout`, and as soon as they are on the workspace the same job goes on where it stopped.
Credits bought earlier are used by themselves, and she says so each time.

## What holds whatever the model says

* Until the user presses "I agree" on the card in `view.html`, nothing is heard, read or sent. Other words on that card need a
  higher `WORDING` in `vexa.js`; she then asks everybody again.
* She asks before anything that posts, sends, deletes, orders or spends, that moves a shop’s order on, or that saves what she changed. `core.js` and `agentDesk.ts` decide that.
* Password, code and card fields are neither read nor filled in.
* What stands in a form that nobody has saved is never told as done: she is sent back to the button that saves it, and if she
  does not press it, the app itself says that it is not saved (`unsaved` in `page.js`).
* An email address nobody gave her is not written. A message to a customer is read a second time on the server (`promises` in
  `agent.ts`): a price, stock or delivery that nobody told her becomes a question to the user, not a promise to the customer.

## Good to know

* She hears herself out of the loudspeaker only where Chrome cannot take her voice out of the microphone (`echoCancellation`).
  Measured on a laptop with its own speakers: with it nothing was left of her, without it every word.
* Google Chrome only. The listening and the voices are Chrome's own, and what is said goes to Google to be written down.
* What is on the screen goes to our back end and on to the AI model. On a free Gemini key Google may use it to improve its
  products. We do not store or log it; we keep only what was said, as the phone app does.
* She sees the page itself, not the frames inside it.

## Test

`node --test "apps/vexa/extension/test/*.test.mjs"` (the page test needs Google Chrome installed)
