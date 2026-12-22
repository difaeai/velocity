/**
 * Sound, as plain numbers. No native module, no library, nothing to install.
 *
 * Everything here is pure arithmetic over a `Float32Array`, which is the whole
 * reason it can be checked (`scripts/check-audio.mjs`) without a phone anywhere
 * near it. It exists because the voice models the app runs want a spectrogram
 * and hand back a waveform, and React Native gives JavaScript no way to read or
 * write a sound file at all.
 *
 * WAV is the only container understood, deliberately: the desk's own read and
 * the reference recording are both converted to one by the server, which has
 * ffmpeg. A phone has no audio decoder a script can reach, so MP3, AAC and
 * everything else is the server's problem and never this file's.
 */

export interface Pcm {
  /** One channel, every sample between -1 and 1. */
  samples: Float32Array;
  rate: number;
}

const ascii = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

/**
 * A WAV file as samples. Several channels are averaged into one, because the
 * models take one.
 *
 * Only the two encodings our own server writes are read: 16-bit integer and
 * 32-bit float. Anything else throws by name rather than returning noise.
 */
export function decodeWav(bytes: Uint8Array): Pcm {
  if (bytes.length < 44 || ascii(bytes, 0) !== 'RIFF' || ascii(bytes, 8) !== 'WAVE') {
    throw new Error('That file is not a WAV recording.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let format = 0;
  let channels = 0;
  let rate = 0;
  let bits = 0;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const id = ascii(bytes, at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ') {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      rate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
    } else if (id === 'data') {
      if (!channels || !rate) throw new Error('That WAV recording has no format in it.');
      // A streamed WAV writes 0xFFFFFFFF for the length it did not know yet.
      const len = Math.min(size, bytes.length - body);
      return { samples: toMono(view, body, len, format, bits, channels), rate };
    }
    // Chunks are padded to an even length, and an odd size without the pad byte
    // would put every later chunk one byte out.
    at = body + size + (size % 2);
  }
  throw new Error('That WAV recording has no sound in it.');
}

function toMono(view: DataView, at: number, len: number, format: number, bits: number, channels: number): Float32Array {
  const float = format === 3 && bits === 32;
  if (!float && !(format === 1 && bits === 16)) {
    throw new Error(`This app reads 16-bit or float WAV only, not ${bits}-bit format ${format}.`);
  }
  const width = bits / 8;
  const frames = Math.floor(len / (width * channels));
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      const p = at + (i * channels + c) * width;
      sum += float ? view.getFloat32(p, true) : view.getInt16(p, true) / 32768;
    }
    out[i] = sum / channels;
  }
  return out;
}

/** Samples back into a 16-bit mono WAV, ready to upload. */
export function encodeWav(samples: Float32Array, rate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const tag = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i);
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    // Clipping, not wrapping: a sample over 1 would otherwise come back as a
    // loud crack at the opposite polarity.
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  return bytes;
}

/**
 * The same sound at another sample rate.
 *
 * shortcut: straight linear interpolation, which lets a little aliasing through
 * above about 8 kHz. It is inaudible across the one ratio this app ever uses —
 * the desk's 24 kHz read down to the models' 22.05 kHz, a 9% step. Put a proper
 * windowed-sinc filter here if a phone ever has to resample music.
 */
export function resample(src: Float32Array, from: number, to: number): Float32Array {
  if (from === to || src.length === 0) return src;
  const out = new Float32Array(Math.max(1, Math.round((src.length * to) / from)));
  const step = from / to;
  for (let i = 0; i < out.length; i++) {
    const x = i * step;
    const a = Math.floor(x);
    const b = Math.min(src.length - 1, a + 1);
    out[i] = src[a] + (src[b] - src[a]) * (x - a);
  }
  return out;
}

/* ───────────────────────────── the spectrogram ───────────────────────────── */

/** Hann, periodic — the window VITS and OpenVoice both analyse with. */
function hann(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

/** In-place radix-2 FFT. `re` and `im` are a power of two long. */
export function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k];
        const ai = im[i + k];
        const br = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const bi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ar + br;
        im[i + k] = ai + bi;
        re[i + k + len / 2] = ar - br;
        im[i + k + len / 2] = ai - bi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

export interface Spectrogram {
  /** Bins down, frames across — the `[1, bins, frames]` tensor the models take. */
  data: Float32Array;
  bins: number;
  frames: number;
}

/**
 * The magnitude spectrogram both voice models read, laid out exactly as
 * VITS computes it: reflect-padded by half a window, Hann, one-sided, and the
 * magnitude taken with a floor so a silent frame is a number and not a NaN.
 *
 * The padding and the `1e-6` are not decoration. Change either and the models
 * see a different thing from the one they were trained on, and the voice that
 * comes back is somebody else's.
 */
export function spectrogram(samples: Float32Array, fftSize = 1024, hop = 256): Spectrogram {
  const pad = (fftSize - hop) / 2;
  const padded = new Float32Array(samples.length + pad * 2);
  padded.set(samples, pad);
  // Reflect, like torch's own pad: the edge sample is the mirror's axis.
  for (let i = 0; i < pad; i++) {
    padded[pad - 1 - i] = samples[Math.min(samples.length - 1, i + 1)] ?? 0;
    padded[pad + samples.length + i] = samples[Math.max(0, samples.length - 2 - i)] ?? 0;
  }

  const bins = fftSize / 2 + 1;
  const frames = Math.max(1, 1 + Math.floor((padded.length - fftSize) / hop));
  const data = new Float32Array(bins * frames);
  const w = hann(fftSize);
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);

  for (let f = 0; f < frames; f++) {
    const start = f * hop;
    for (let i = 0; i < fftSize; i++) {
      re[i] = (padded[start + i] ?? 0) * w[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let b = 0; b < bins; b++) {
      data[b * frames + f] = Math.sqrt(re[b] * re[b] + im[b] * im[b] + 1e-6);
    }
  }
  return { data, bins, frames };
}
