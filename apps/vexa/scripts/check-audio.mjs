/**
 * The arithmetic in `src/audio.ts`, checked without a phone.
 *
 * It is here because the voice feature is silent when this is wrong rather than
 * broken: a spectrogram off by one convention still runs, and still produces a
 * voice — somebody else's. Node reads the TypeScript directly, so there is no
 * build step and no test runner to install.
 *
 *   node scripts/check-audio.mjs
 */
import { decodeWav, encodeWav, fft, resample, spectrogram } from '../src/audio.ts';

let failed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) return console.log(`  ok   ${name}`);
  failed++;
  console.log(`  FAIL ${name} ${detail}`);
};

/* a WAV written here comes back as the samples that went in */
const tone = new Float32Array(2048);
for (let i = 0; i < tone.length; i++) tone[i] = Math.sin((2 * Math.PI * 440 * i) / 22050) * 0.8;

const round = decodeWav(encodeWav(tone, 22050));
ok('a WAV round-trips its rate', round.rate === 22050, `got ${round.rate}`);
ok('a WAV round-trips its length', round.samples.length === tone.length, `got ${round.samples.length}`);
let worst = 0;
for (let i = 0; i < tone.length; i++) worst = Math.max(worst, Math.abs(round.samples[i] - tone[i]));
// Writing scales by 32767 and reading by 32768, so the worst case is a step and a half.
ok('16-bit costs under two steps', worst < 2 / 32768, `off by ${worst}`);

/* clipping, not wrapping */
const loud = decodeWav(encodeWav(new Float32Array([2, -2]), 22050)).samples;
ok('a sample over 1 clips', loud[0] > 0.99 && loud[1] < -0.99, `got ${loud[0]}, ${loud[1]}`);

/* a chunk of odd length before `data` does not shift everything after it */
const base = encodeWav(tone.slice(0, 64), 22050);
const odd = new Uint8Array(base.length + 8 + 5 + 1);
odd.set(base.slice(0, 36), 0);
const ov = new DataView(odd.buffer);
'LIST'.split('').forEach((c, i) => (odd[36 + i] = c.charCodeAt(0)));
ov.setUint32(40, 5, true);
odd.set(base.slice(36), 36 + 8 + 5 + 1);
ov.setUint32(4, odd.length - 8, true);
ok('an odd-length chunk is padded past', decodeWav(odd).samples.length === 64, 'data chunk was not found');

/* stereo averages down to one channel */
const st = encodeWav(new Float32Array([0.5, 0.5, -0.5, 0.5]), 22050);
new DataView(st.buffer).setUint16(22, 2, true);
const mono = decodeWav(st).samples;
ok('two channels average into one', mono.length === 2 && Math.abs(mono[0] - 0.5) < 1e-3 && Math.abs(mono[1]) < 1e-3,
  `got ${Array.from(mono)}`);

/* a file that is not a WAV says so */
let said = '';
try { decodeWav(new Uint8Array(64)); } catch (e) { said = e.message; }
ok('a non-WAV is refused by name', said.includes('not a WAV'), said);

/* the FFT agrees with the definition */
const n = 64;
const re = new Float32Array(n);
const im = new Float32Array(n);
for (let i = 0; i < n; i++) re[i] = Math.sin(i * 0.37) + Math.cos(i * 1.1);
const want = [];
for (let k = 0; k < n; k++) {
  let sr = 0, si = 0;
  for (let t = 0; t < n; t++) {
    sr += re[t] * Math.cos((-2 * Math.PI * k * t) / n);
    si += re[t] * Math.sin((-2 * Math.PI * k * t) / n);
  }
  want.push([sr, si]);
}
fft(re, im);
let err = 0;
for (let k = 0; k < n; k++) err = Math.max(err, Math.abs(re[k] - want[k][0]), Math.abs(im[k] - want[k][1]));
ok('the FFT matches a plain DFT', err < 1e-3, `off by ${err}`);

/* the spectrogram: VITS's own frame count, and the peak where the tone is */
const secs = new Float32Array(22050);
const bin = 50;
for (let i = 0; i < secs.length; i++) secs[i] = Math.sin((2 * Math.PI * bin * 22050 * i) / (1024 * 22050));
const spec = spectrogram(secs);
ok('513 bins', spec.bins === 513, `got ${spec.bins}`);
ok('frames follow hop and padding', spec.frames === 1 + Math.floor((22050 + 768 - 1024) / 256), `got ${spec.frames}`);
let peak = 0;
for (let b = 0; b < spec.bins; b++) {
  if (spec.data[b * spec.frames + 20] > spec.data[peak * spec.frames + 20]) peak = b;
}
ok('a pure tone peaks in its own bin', peak === bin, `peaked at ${peak}`);
let quiet = true;
for (let i = 0; i < spec.data.length; i++) if (!(spec.data[i] > 0)) quiet = false;
ok('no frame comes back as zero or NaN', quiet);

/* resampling keeps the length the ratio asks for */
const down = resample(tone, 24000, 22050);
ok('24k down to 22.05k', down.length === Math.round((2048 * 22050) / 24000), `got ${down.length}`);
ok('the same rate is not copied', resample(tone, 22050, 22050) === tone);

console.log(failed ? `\n${failed} check(s) failed` : '\nthe sound arithmetic holds');
process.exit(failed ? 1 : 0);
