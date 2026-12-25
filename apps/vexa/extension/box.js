/**
 * Puts Vexa on the page while the user talks to her. What is seen is a frame of the extension's own (view.html), so the
 * page can neither read what is said nor press her buttons.
 */
(() => {
  // Nothing of hers goes on the page where they type their card.
  if (document.querySelector('vexa-box') || location.origin === 'https://checkout.stripe.com') return;
  const box = document.createElement('vexa-box');
  box.style.cssText = 'all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647';
  const frame = document.createElement('iframe');
  frame.src = chrome.runtime.getURL('view.html');
  frame.title = 'Vexa';
  // A frame whose colour scheme is not its page's loses its see-through background.
  frame.style.cssText = 'display:block;width:300px;height:0;max-width:calc(100vw - 32px);border:0;background:none;color-scheme:light';
  box.attachShadow({ mode: 'closed' }).append(frame);
  addEventListener('message', (e) => {
    if (e.source !== frame.contentWindow || !e.data?.vexa) return;
    if (e.data.vexa === 'off') box.remove();
    else frame.style.height = `${Math.min(e.data.vexa, innerHeight - 32)}px`;
  });
  document.documentElement.append(box);
})();
