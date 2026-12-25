# Vexa in Chrome

Vexa as a browser extension. She hears Urdu and English, answers aloud, and does the work on the page that is open or on
the person's Vexa desk: posts, reels, ads, comments, their store. It signs in to the same account as the phone app, calls
the same functions and keeps the same chats, so either one can carry on from the other.

* **Voice**: press Vexa beside the address bar. She sits on the page and stays there from tab to tab.
* **Text**: "Type instead" on her box opens her at the side of the window.

## Install it from this folder

1. Open `chrome://extensions`, switch on **Developer mode**, press **Load unpacked** and choose this folder.
2. Press the puzzle piece beside the address bar and pin Vexa.
3. Open any website, press Vexa, read the card and press **I agree**, then **Sign in to Vexa**, and allow the microphone.

After getting a newer version, press the round arrow on her card in `chrome://extensions` and reload the open pages.

## Where things are

| File | What it is |
| --- | --- |
| `vexa.js` | Vexa herself, in a hidden page: her ears, her voice, and one request from start to end |
| `core.js` | Her judgement: what counts as a yes, what needs one, which fields are private |
| `page.js` | Her eyes and hands inside the page |
| `background.js` | The only part that may touch the browser's tabs |
| `box.js`, `view.*` | What is seen of her, on the page and at the side |
| `api.js` | The back end and the sign-in |

What to do next is decided by `vexaAgentStep` (`backend/functions/src/studio/agent.ts`). Work on the desk goes through
the desk's own functions (`agentDesk.ts` beside it).

## What holds whatever the model says

* Until the user presses "I agree" on the card in `view.html`, nothing is heard, read or sent. Other words on that card need a
  higher `WORDING` in `vexa.js`; she then asks everybody again.
* She asks before anything that posts, sends, deletes, orders or spends, that moves a shop’s order on, or that saves what she changed. `core.js` and `agentDesk.ts` decide that.
* Password, code and card fields are neither read nor filled in.

## Good to know

* Google Chrome only. The listening and the voices are Chrome's own, and what is said goes to Google to be written down.
* What is on the screen goes to our back end and on to the AI model. On a free Gemini key Google may use it to improve its
  products. We do not store or log it; we keep only what was said, as the phone app does.
* She sees the page itself, not the frames inside it.

## Test

`node --test "apps/vexa/extension/test/*.test.mjs"` (the page test needs Google Chrome installed)
