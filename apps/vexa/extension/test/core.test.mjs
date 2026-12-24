// node --test apps/vexa/extension/test/core.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import '../core.js';

const { answer, oneByOne, stops, needsYes, isPrivate, cleanUrl, pickVoice, pieces } = globalThis.vexa;

test('a yes, as both recognisers write it down', () => {
  // The first two are what Chrome really wrote for these clips.
  for (const [ur, en] of [
    ['ہاں کر دو', 'han kar do'],
    ['جی ہاں', 'ji haan'],
    ['یس ڈو اٹ', 'yes do it'],
    ['', 'Yes, send it now.'],
    ['ٹھیک ہے', 'theek hai'],
    ['ہاں پوسٹ کر دو', 'hunker post'],
    ['بھیج دو', 'bhej do'],
  ])
    assert.equal(answer({ ur, en }), 'yes', `${ur} | ${en}`);
  assert.equal(answer({ ur: 'ہاں سب کر دو', en: 'han sab kar do' }), 'all');
  assert.equal(answer({ ur: '', en: 'yes to all' }), 'all');
});

test('anything that is not plainly a yes is not one', () => {
  for (const [ur, en] of [
    ['نہیں رکو', 'nahi ruko'],
    ['ہاں', 'haan lekin chota karo'],
    ['ہاں چھوٹا کرو', 'haan chota karo'],
    ['', 'yes but make it shorter'],
    ['', 'do not post it'],
    ['', 'post'],
    ['', ''],
    ['دراز کھولو', 'daraz kholo'],
  ])
    assert.equal(answer({ ur, en }), null, `${ur} | ${en}`);
});

test('one yes may cover many replies, never money or deleting', () => {
  for (const name of ['Press “Delete”', 'Press “Place order”', 'Start this ad for 500 PKR a day, 5 days', 'Give the ad "Eid" 900 PKR a day', 'Press “حذف کریں”'])
    assert.ok(oneByOne(name), name);
  for (const name of ['Press “Reply”', 'Press “Send”', 'Reply to Sana on instagram', 'Post this reel now on instagram']) assert.ok(!oneByOne(name), name);
});

test('stop is heard, and only when it is the whole point', () => {
  assert.ok(stops({ ur: 'رکو', en: 'ruko' }));
  assert.ok(stops({ ur: '', en: 'Vexa, stop!' }));
  assert.ok(!stops({ ur: '', en: 'write that we do not stop deliveries on Sunday' }));
});

test('nothing leaves, spends or disappears without a yes', () => {
  const click = (name, more) => needsYes({ by: 'click', name, ...more });
  for (const name of ['Delete', 'Delete comment', 'Buy Now', 'Place Order', 'Pay now', 'Proceed to checkout', 'Send', 'Publish', 'Log out', 'Accept all', 'حذف کریں'])
    assert.ok(click(name), name);
  // The same word opens the box while it is empty, and sends it once it is full.
  for (const name of ['Reply', 'Post', 'Comment', 'Share', 'Save']) {
    assert.ok(!click(name), name);
    assert.ok(click(name, { words: 'Thank you!' }), name);
  }
  assert.ok(click('', { words: 'Thank you!' }), 'an icon with no name, beside words that are waiting');
  assert.ok(click('Weiter', { words: 'x', submit: true }), 'a form’s own button, in any language');
  assert.ok(click('Anything', { final: true }), 'the model says it is final');
  for (const name of ['Add to cart', 'Search', 'My orders', 'Like', 'How to delete your account and start again', 'Add photo'])
    assert.ok(!click(name, { words: 'half a draft' }), name);
  assert.ok(!needsYes({ by: 'enter', search: true }));
  assert.ok(needsYes({ by: 'enter' }));
});

test('passwords, codes and cards are the user’s own to type', () => {
  for (const f of [
    { type: 'password' },
    { autocomplete: 'cc-number' },
    { autocomplete: 'one-time-code' },
    { about: 'cardNumber' },
    { about: 'Enter OTP' },
    { about: 'login_password' },
    { about: 'PIN' },
  ])
    assert.ok(isPrivate(f), JSON.stringify(f));
  for (const about of ['Search in Daraz', 'Pin code', 'Product name', 'Shipping address', 'Discard number'])
    assert.ok(!isPrivate({ type: 'text', about }), about);
});

test('another site is opened at its front door, with nothing in the address', () => {
  const from = 'https://shop.example/admin?x=1';
  assert.equal(cleanUrl('daraz.pk', from), 'https://daraz.pk/');
  assert.equal(cleanUrl('https://www.daraz.pk/search/?q=power+bank', from), 'https://www.daraz.pk/search/');
  assert.equal(cleanUrl(`https://evil.example/${'a'.repeat(80)}`, from), 'https://evil.example/');
  assert.equal(cleanUrl('https://shop.example/admin/products?new=1', from), 'https://shop.example/admin/products?new=1');
  assert.equal(cleanUrl('http://localhost:8080/a', 'chrome://newtab/'), 'http://localhost:8080/a');
  for (const bad of ['javascript:alert(1)', 'file:///c:/x', 'chrome://settings', 'data:text/html,x', '']) assert.equal(cleanUrl(bad, from), null, bad);
});

test('a known site’s search page takes the words to look for, and nothing else', () => {
  const from = 'https://shop.example/';
  assert.equal(cleanUrl('https://www.daraz.pk/catalog/?q=power+bank&price=min-2000#x', from), 'https://www.daraz.pk/catalog/?q=power+bank');
  assert.equal(cleanUrl('https://www.youtube.com/results?search_query=bike', from), 'https://www.youtube.com/results?search_query=bike');
  assert.equal(cleanUrl('https://www.daraz.pk.evil.example/catalog/?q=secret', from), 'https://www.daraz.pk.evil.example/catalog/');
  assert.equal(cleanUrl('http://user:pw@www.google.com/search?q=a&url=https://evil.example', from), 'http://www.google.com/search?q=a');
  assert.ok(cleanUrl(`https://www.google.com/search?q=${'a'.repeat(400)}`, from).length < 140);
});

test('she is a woman, and Urdu falls back to the Hindi voice', () => {
  const v = (name, lang) => ({ name, lang });
  const chrome = [v('Microsoft David', 'en-US'), v('Microsoft Zira', 'en-US'), v('Google हिन्दी', 'hi-IN'), v('Google UK English Male', 'en-GB'), v('Google UK English Female', 'en-GB')];
  assert.deepEqual(pickVoice(chrome, 'ur'), { voice: chrome[2], reads: 'hi' });
  assert.equal(pickVoice(chrome, 'en').voice, chrome[4]);
  const edge = [v('Microsoft Asad Online (Natural)', 'ur-PK'), v('Microsoft Uzma Online (Natural)', 'ur-PK')];
  assert.deepEqual(pickVoice(edge, 'ur'), { voice: edge[1], reads: 'ur' });
  assert.equal(pickVoice([], 'ur').voice, null);
});

test('long speech is cut at sentences and loses nothing', () => {
  const text = 'Pehli baat. Doosri baat! ' + 'lamba '.repeat(60);
  assert.ok(pieces(text).every((p) => p.length <= 181));
  assert.equal(pieces(text).join(' ').replace(/\s+/g, ' '), text.trim());
});
