/**
 * Puts Vexa on the page while the user talks to her. What is seen is a frame of the extension's own (view.html), so the
 * page can neither read what is said nor press her buttons. The frame stands above the page as a popover, out of its reach:
 * cut down to its "Yes", or pushed under a hand, it would give the page a press that was not meant for her.
 */
(() => {
  // Nothing of hers goes on the page where they type their card.
  if (location.origin === 'https://checkout.stripe.com') return;
  // One without this script's mark is a dead one from before an update, or the page's own, and would keep her away.
  for (const there of document.querySelectorAll('vexa-box')) {
    if (there.hers) return;
    there.remove();
  }
  const box = document.createElement('vexa-box');
  box.hers = true;
  box.style.cssText = 'all:initial;position:fixed';
  const frame = document.createElement('iframe');
  frame.src = chrome.runtime.getURL('view.html');
  frame.title = 'Vexa';
  frame.popover = 'manual';
  // A frame whose colour scheme is not its page's loses its see-through background.
  frame.style.cssText = 'position:fixed;inset:auto 16px 16px auto;margin:0;padding:0;width:300px;height:0;max-width:calc(100vw - 32px);border:0;background:none;color-scheme:light';
  box.attachShadow({ mode: 'closed' }).append(frame);

  /**
   * A pop-up of the browser's own kind (`showModal`) makes all the rest of the page dead, her "Stop" too, so she goes into
   * it. Taken away, it takes her along: she looks again and again whether she is where she has to be.
   */
  const stand = () => {
    const home = [...document.querySelectorAll('dialog:modal')].at(-1) ?? document.documentElement;
    if (box.isConnected && box.parentNode === home) return;
    if (box.isConnected) home.moveBefore(box, null);
    else home.append(box);
    frame.hidePopover();
    frame.showPopover();
  };
  stand();
  const leave = () => {
    clearInterval(again);
    box.remove();
  };
  // Updated or uninstalled, the extension leaves its window behind with nothing in it that works.
  const again = setInterval(() => (chrome.runtime?.id ? stand() : leave()), 300);

  addEventListener('message', (e) => {
    if (e.source !== frame.contentWindow || !e.data?.vexa) return;
    if (e.data.vexa === 'off') leave();
    else frame.style.height = `${Math.min(e.data.vexa, innerHeight - 32)}px`;
  });
})();
