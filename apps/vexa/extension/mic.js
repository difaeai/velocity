// Chrome shows its microphone question only on a full page, never inside the side panel. The answer then covers both.
const say = document.getElementById('say');
navigator.mediaDevices.getUserMedia({ audio: true }).then(
  (stream) => {
    stream.getTracks().forEach((t) => t.stop());
    say.textContent = 'Done. Go back to your page and talk to Vexa.';
    setTimeout(close, 1200);
  },
  (e) => {
    say.textContent =
      e.name === 'NotFoundError'
        ? 'No microphone was found on this computer. Connect one and try again. You can also type to Vexa.'
        : 'The microphone is blocked. Press the icon at the left of the address bar, set Microphone to Allow, and reload this page.';
  },
);
