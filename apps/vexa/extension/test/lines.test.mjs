// What she says without the model: the same in every language, and what the free talk answers.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { INTRO, LINES, freeTalk, tongueIn } from '../lines.js';

const SHOP = { plans: [{ id: 'research', month: 20 }, { id: 'all', month: 32 }], day: 1 };
const talk = (en, more) => freeTalk({ ur: '', en }, { ...SHOP, ...more });
/** The beginning of each line, as the screen shows it. */
const says = ({ lines }) => lines.map((line) => line.roman.split(/[:,.]/)[0]);

test('every line is there for the screen and for each voice, in its own letters', () => {
  const all = [...Object.values(LINES), ...INTRO, ...talk('batao sab kuch kitne ka hai aur ads bhi').lines, ...talk('research, emails and my online store').lines];
  for (const { en, roman, hi, ur } of all) {
    for (const latin of [en, roman]) assert.match(latin, /^[\x20-\x7e]+$/, latin);
    assert.match(hi, /^[\u0900-\u097f\d ,:.?]+$/, hi);
    assert.match(ur, /^[\u0600-\u06ff\d ,:]+$/, ur);
  }
});

test('she knows when they choose a language, and does not take work for it', () => {
  for (const [en, is] of [['English', 'en'], ['Urdu', 'ur'], ['ab Urdu mein baat karo', 'ur'], ['Please speak English with me', 'en'], ['main english main comfortable hun', 'en'], ['Urdu mein post banao', null], ['find an English teacher', null], ['', null]]) {
    assert.equal(tongueIn({ ur: '', en }), is, en);
  }
  assert.equal(tongueIn({ ur: 'اردو میں بات کرو', en: 'or do my bad karo' }), 'ur');
  assert.equal(tongueIn({ ur: 'انگلش', en: '' }), 'en');
  for (const [en, is] of [['English', null], ['Urdu mein', null], ['speak English', 'en'], ['ab Urdu mein baat karo', 'ur']]) assert.equal(tongueIn({ ur: '', en }, 'ur'), is, en);
});

test('who she is names all of her work', () => {
  const all = INTRO.map(({ en }) => en).join(' ');
  for (const work of ['orders', 'new ones', 'stock', 'prices', 'refunds', 'comments', 'emails', 'WhatsApp', 'buyers', 'reels', 'stories', 'posts', 'rivals', 'campaigns', 'browser', 'forms', 'video', 'your yes']) assert.ok(all.includes(work), work);
  assert.doesNotMatch(all, /gemini|groq/i);
  // Asked for it, she tells it again. That is no work to begin with.
  for (const about of ['what can you do for me', 'tum kya kar sakti ho']) {
    const { lines, told, keep } = talk(about);
    assert.deepEqual([lines.slice(0, -1), told, keep], [INTRO.slice(1), false, false], about);
  }
});

test('she says hello, and asks again after a greeting', () => {
  assert.deepEqual(says(talk('')), ['Assalam o alaikum']);
  for (const hello of ['Hello Vexa', 'Assalam o alaikum Vexa', 'ji haan', 'السلام علیکم']) {
    const { lines, sells } = talk(hello);
    assert.deepEqual([lines[0], sells], [LINES.more, false], hello);
  }
});

test('what they want done is noted, with what they named, and kept for after they have paid', () => {
  const plain = talk('meri bakery hai Lahore mein');
  assert.deepEqual(plain.lines, [LINES.noted, LINES.choose]);
  assert.deepEqual([plain.told, plain.sells, plain.keep], [true, true, true]);
  assert.deepEqual(says(talk('daraz ki dukan ke liye product hunt karo')).slice(0, 2), ['Product hunt', 'Aap ka online store']);
  assert.match(talk('mere WhatsApp ka jawab do').lines[0].en, /WhatsApp/);
});

test('once they have told her she answers what is asked, and no more', () => {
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
