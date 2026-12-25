// What she says without the model: the same in every language, and what the free talk answers.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LINES, freeTalk, spokenIn } from '../lines.js';

const SHOP = { lang: 'ur', plans: [{ id: 'research', month: 20 }, { id: 'all', month: 32 }], day: 1 };
const talk = (en, more) => freeTalk({ ur: '', en }, { ...SHOP, ...more });
/** The beginning of each line, as the screen shows it. */
const says = ({ lang, lines }) => lines.map((line) => (lang === 'ur' ? line.roman : line.en).split(/[:,.]/)[0]);

test('every line is there for the screen and for each voice, in its own letters', () => {
  const all = [...Object.values(LINES), ...talk('batao sab kuch kitne ka hai aur ads bhi').lines, ...talk('research, emails and my online store').lines];
  for (const { en, roman, hi, ur } of all) {
    for (const latin of [en, roman]) assert.match(latin, /^[\x20-\x7e]+$/, latin);
    assert.match(hi, /^[\u0900-\u097f\d ,:.?]+$/, hi);
    assert.match(ur, /^[\u0600-\u06ff\d ,:]+$/, ur);
  }
});

test('she says hello, asks again after a greeting, and answers in their language', () => {
  assert.deepEqual(says(talk('')), ['Assalam o alaikum']);
  for (const hello of ['Hello Vexa', 'Assalam o alaikum Vexa', 'ji haan', 'السلام علیکم']) {
    const { lang, lines, sells } = talk(hello);
    assert.deepEqual([lang, lines[0], sells], ['ur', LINES.more, false], hello);
  }
  assert.equal(talk('I have a small bakery in Lahore').lang, 'en');
  assert.equal(talk('meri bakery hai Lahore mein', { lang: 'en' }).lang, 'ur');
  assert.equal(freeTalk({ ur: 'میری بیکری ہے', en: '' }, SHOP).lang, 'ur');
  assert.equal(spokenIn({ ur: '', en: 'ok' }), undefined);
});

test('her plan begins with what they named, and what they want done is kept for after they have paid', () => {
  const plain = talk('meri bakery hai Lahore mein');
  assert.deepEqual(says(plain), ['Theek hai', 'Aap ka poora social media', 'Product hunt', 'Ads aur campaigns', 'Aap ki posts par aane wale comments', 'Aap ka online store', 'Aage barhne ke liye ek plan le lein']);
  assert.deepEqual([plain.told, plain.sells, plain.keep], [true, true, true]);
  assert.deepEqual(says(talk('daraz ki dukan ke liye product hunt karo')).slice(1, 3), ['Product hunt', 'Aap ka online store']);
  // Asked what she can do, she tells it; that is no work to begin with.
  for (const about of ['what can you do for me', 'tum kya kar sakti ho']) assert.deepEqual([talk(about).told, talk(about).keep], [true, false], about);
});

test('once she has told it all she answers what is asked, and no more', () => {
  const again = { told: true };
  assert.deepEqual(says(talk('mere comments ka jawab bhi dogi', again)), ['Aap ki posts par aane wale comments', 'Aage barhne ke liye ek plan le lein']);
  const other = talk('aaj mausam kaisa hai', again);
  assert.deepEqual([other.lines[0], other.keep], [LINES.later, false]);
});

test('the price is our website’s, and is no work either', () => {
  const { lines, told, keep, sells } = talk('How much do I have to pay you, what is the price?');
  assert.equal(lines[0].en, 'Plans start at $20 for 30 days, and the whole team is $32. One day to try me costs $1.');
  assert.deepEqual([lines.length, told, keep, sells], [2, false, false, true]);
  assert.ok(!talk('meri Facebook page chalao', { told: true }).lines.some(({ en }) => en.includes('$')));
  assert.ok(!freeTalk({ ur: 'میرا فیس بک پیج چلاؤ', en: '' }, SHOP).lines.some(({ en }) => en.includes('$')));
  // We take no cards just now: no prices are known here.
  assert.deepEqual(says(talk('kitne ka hai yeh sab', { plans: [] })).at(-1), 'Aage barhne ke liye ek plan le lein');
});
