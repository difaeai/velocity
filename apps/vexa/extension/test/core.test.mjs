// node --test apps/vexa/extension/test/core.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import '../core.js';

const { answer, oneByOne, stops, cutsIn, asksToStart, holdsBack, onlyTalk, givesUp, takesForSaved, madeUp, leftOut, needsYes, isPrivate, runsUntil, cleanUrl, pickVoice, pieces } = globalThis.vexa;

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
  assert.ok(oneByOne('Send to Sana Khan on WhatsApp'));
  for (const name of ['Press “Delete”', 'Press “Place order”', 'Start this ad for 500 PKR a day, 5 days', 'Give the ad "Eid" 900 PKR a day', 'Press “حذف کریں”', 'Press “Cancel items”', 'Press “Mark as paid”', 'Press “Reject”'])
    assert.ok(oneByOne(name), name);
  assert.ok(oneByOne('Let the team post everything without asking first') && oneByOne('Delete this rule of the team'));
  for (const name of ['Press “Reply”', 'Press “Send”', 'Reply to Sana on instagram', 'Post this reel now on instagram', 'Press “Mark as fulfilled”', 'Press “Ready to Ship”']) assert.ok(!oneByOne(name), name);
});

test('she may be cut in on, but not by a nod, nor by her own voice', () => {
  const own = 'Samajh gayi. Main aap ki dukaan ke naye order dekhti hun.';
  const cut = (en, ur = '', whole = false) => cutsIn({ ur, en }, own, whole);
  for (const said of ['nahi pehle wala dikhao', 'ruko', 'stop', 'aur stock bhi dekho']) assert.ok(cut(said), said);
  for (const said of ['haan', 'achha theek hai', 'okay great', 'main aapki dukan ke naye', 'price']) assert.ok(!cut(said), said);
  assert.ok(cut('price', '', true));
  assert.ok(cut('', 'پہلے والا دکھاؤ'));
  assert.ok(!cut('Han G', 'ہاں جی'));
});

test('a job begins on their yes; a look around, and a move that asks for itself, need none', () => {
  const asks = (en, ...actions) => asksToStart({ ur: '', en }, actions);
  const click = { do: 'click', id: 1 };
  assert.ok(asks('mere naye order dekho aur jawab do', { do: 'open', url: 'https://a.example' }));
  assert.ok(asks('reel banao', { do: 'desk', call: 'make' }));
  assert.ok(asks('order complete karo', click));
  assert.ok(!asks('Daraz kholo', { do: 'open', url: 'https://a.example' }));
  assert.ok(!asks('post number 2 publish kar do', { do: 'desk', call: 'publish', ask: true }));
  assert.ok(!asks('kuch bhi karo jaldi se abhi', { do: 'desk', call: '' }));
  for (const go of ['haan shuru karo', 'start', 'shuru karein', 'karo', 'ji shuru kar do']) assert.equal(answer({ ur: '', en: go }), 'yes', go);
  assert.equal(answer({ ur: 'شروع کرو', en: '' }), 'yes');
});

test('stop is heard, and only when it is the whole point', () => {
  assert.ok(stops({ ur: 'رکو', en: 'ruko' }));
  assert.ok(stops({ ur: '', en: 'Vexa, stop!' }));
  assert.ok(!stops({ ur: '', en: 'write that we do not stop deliveries on Sunday' }));
});

test('what they said must not go out does not', () => {
  for (const [ur, en] of [
    ['', 'pehle comment ka jawab likho, bhejna nahi'],
    ['پہلے کمنٹ کا جواب لکھو بھیجنا نہیں', 'pehle comment ka jawab likho'],
    ['', 'description bhi likh do. Save mat karna.'],
    ['', 'caption likho lekin post nahi karna'],
    ['', "Write a reply but don't send it"],
    ['', 'jwab likh do bhejna nhi'],
    ['', 'caption likho post nhi krna'],
    ['', 'fill in the form without submitting'],
    ['پوسٹ مت کرنا', ''],
    ['جواب لکھ دو پوسٹ ابھی مت کرنا', ''],
    ['', 'jawab likh do, post abhi mat karna'],
  ])
    assert.ok(holdsBack({ ur, en }, 'Press “Post”'), `${ur} | ${en}`);
  for (const [ur, en] of [
    ['بھیج دو', 'bhej do'],
    ['', 'jawab likho aur post kar do na'],
    ['', 'kal wali reel post nahi hui, ab post kar do'],
    ['', 'Reply that we do not deliver on Sunday and send it'],
    ['', 'jo comment nahi bheja wo bhej do'],
    ['', 'order material for the shoes'],
  ])
    assert.ok(!holdsBack({ ur, en }, 'Press “Post”'), `${ur} | ${en}`);
  for (const [en, title, held] of [
    ['description bhi likh do, save mat karna', 'Press “Save”', true],
    ['description bhi likh do, save mat karna', 'Press “Publish”', true],
    ['yaad rakhna, siyasat par kabhi post mat karna', 'Keep this rule for the team', false],
    ['never post about politics', 'Let the team post everything without asking first', true],
    ['post mat karna aur save bhi mat karna', 'Press “Save draft”', true],
    ["Save it as a draft, don't publish it", 'Press “Save”', false],
    ['draft save kar do, post mat karna', 'Press “Save draft”', false],
    ['28 ke liye schedule kar do, abhi post mat karna', 'Press “Schedule post”', false],
    ['28 ke liye approve kar do, abhi post mat karna', 'Approve this reel for 2026-12-28 on instagram', false],
    ['abhi post mat karna', 'Post this reel now on instagram', true],
    ['ye post mat karna, delete kar do', 'Press “Delete”', false],
  ])
    assert.equal(holdsBack({ ur: '', en }, title), held, `${en} | ${title}`);
});

test('says she is doing it, or did it: only talk when no step shows it', () => {
  const add = ['Pressed link "Add a product"', 'Now on the page "Error response", http://shop.example/listing'];
  const box = ['Pressed button "Reply"', 'Wrote "Shukriya!" in text box "Write a reply"'];
  for (const [say, steps = []] of [
    // What the live model said, with nothing done.
    ["Writing the details for Handmade Leather Wallet, but I won't save it as requested."],
    ['Handmade Leather Wallet ka draft likh diya hai, lekin save nahi kiya.'],
    ['Main ne Handmade Leather Wallet ke liye product listing tayyar kar di hai. Save nahi kiya hai.', add],
    ['I have prepared the new product draft for you.'],
    ['Main comments dekh rahi hoon.', ['Scrolled down']],
    ["I'll open the page."],
    ['Ok, now opening Daraz.'],
    ['Jawab bhej diya hai.', box],
  ])
    assert.ok(onlyTalk(say, steps), say);
  for (const [say, steps = []] of [
    ['Is safhay par sab se oopar likha hai: Lahore.'],
    ['Nothing is waiting for your yes.'],
    ['Team ne is comment ka jawab likh diya hai.'],
    ['Main sun rahi hun. Kya karna hai?'],
    ['I will not type a password. Please type it yourself.'],
    ['Open the link and press Approve yourself.'],
    ['Do power bank mile: Xiaomi Rs 999 ka aur J Cell Rs 1,799 ka.', ['Opened https://www.daraz.pk/']],
    ['Pehle comment ka jawab likh diya hai, lekin bheja nahi hai.', box],
    ['Main ne product ki tafseel tayyar kar di hai.', [...add, 'Wrote "2499" in number box "Price"']],
    ['Daraz khol diya hai.', ['Opened https://www.daraz.pk/']],
    ['Jawab bhej diya hai.', [...box, 'Pressed button "Post"']],
    ['Theek hai, main ye nahi bhej rahi hun.'],
    // A second reel, or a second question after a no, would be worse than a slip.
    ['Main reel bana rahi hun, chand minute lagenge.', ['Started: Make a reel: "Eid sale". It goes on by itself, and you will be told when it ends']],
    ['Main dobara bhej rahi hun.', [...box, 'They did not say yes to "Press “Post”", so it was not done. What they said instead is in heard']],
  ])
    assert.ok(!onlyTalk(say, steps), say);
});

test('what has started has not failed before its end is told', () => {
  // The first is what the live model said while the team was watching.
  for (const say of ['Instagram is asking to sign in, so my team cannot watch the video.', 'Instagram sign in maang raha hai, is liye meri team yeh video nahi dekh sakti.', "I couldn't open it."]) assert.ok(givesUp(say), say);
  for (const say of ['My team is watching it, and I tell you when they are done.', 'Meri team video dekh rahi hai.', 'Yeh video abhi nahi dekhi gayi.']) assert.ok(!givesUp(say), say);
});

test('what still stands in the form is not done, and an address nobody gave is made up', () => {
  // The first is what the live model said in a real shop, before "Create" was pressed.
  for (const say of ['The new order for Hina Shah has been added for two Dew lamps, totaling Rs 4,900 with cash on delivery.', 'Hina ka order bana diya hai.', 'Order le liya hai.', 'Your order is saved.'])
    assert.ok(takesForSaved(say), say);
  for (const say of ['The form is filled in. Check it and press Create.', 'It is filled in, but not saved yet.', 'Shall I press Create, now that it is all entered?', 'Form bhar diya hai, abhi save nahi kiya.', 'Two orders are waiting.'])
    assert.ok(!takesForSaved(say), say);
  const said = 'Take a new order: Hina Shah, phone 0301 1111111, Lahore';
  assert.equal(madeUp('hinashah@example.com', 'Ali Raza ali@example.com', said), 'hinashah@example.com');
  assert.equal(madeUp('Ali@example.com', 'Ali Raza ali@example.com.', said), undefined);
  assert.equal(madeUp('hina@gmail.com', '', 'hina at gmail dot com'), undefined);
  assert.equal(madeUp('Two lamps @ 2,450', '', said), undefined);
  // Their number stands nowhere yet: whose order would that be?
  assert.equal(leftOut(said, 'Pressed option "Dew lamp (#10)" Wrote "2" in text box "1"'), 'the phone number 0301 1111111');
  assert.equal(leftOut(said, 'Wrote "+92 301 1111111" in text box "Phone"'), '');
  // The form offers it, and something else is chosen.
  assert.equal(leftOut('Two Dew lamps, cash on delivery', '', ['Cash on delivery', 'Other']), 'the payment "Cash on delivery"');
  assert.equal(leftOut('Two Dew lamps, cash on delivery', '', ['Bank transfer', 'Other']), '');
  assert.equal(leftOut('Two Dew lamps for Rs 4,900, order 1041', '', ['Cash on delivery']), '');
});

test('nothing leaves, spends or disappears without a yes', () => {
  const click = (name, more) => needsYes({ by: 'click', name, ...more });
  // One press, and it is out in public, paid for, or rings at somebody's.
  for (const name of ['Share now', 'Share now (Public)', 'Repost', 'Repost instantly', 'Subscribe', 'Upgrade to Pro', 'Start free trial', 'Book now', 'Place bid', 'Start a voice call'])
    assert.ok(click(name), name);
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
  for (const name of ['Add to cart', 'Search', 'My orders', 'Like', 'Add photo'])
    assert.ok(!click(name, { words: 'half a draft' }), name);
  // A long name counts from its beginning on: not a chat whose last message says "send", nor an article.
  for (const name of ['Send this answer to the customer and close the order', 'Confirm and pay Rs 2,499 now', 'Yes, delete this listing and its photos'])
    assert.ok(click(name, { kind: 'button' }), name);
  assert.ok(!click('Sana Khan: please send me the price 2h', { kind: 'button', words: 'half a draft' }));
  assert.ok(!click('How to delete your account and start again', { kind: 'link', words: 'half a draft' }));
  assert.ok(!needsYes({ by: 'enter', search: true }));
  assert.ok(needsYes({ by: 'enter' }));
});

test('running a shop: she asks before goods, money or the customer are touched, and not to look around', () => {
  const click = (name, more) => needsYes({ by: 'click', name, ...more });
  for (const name of [
    'Fulfill items', 'Fulfil order', 'Mark as fulfilled', 'Mark 3 orders as fulfilled', 'Mark as paid', 'Mark as completed', 'Complete', 'Complete order', 'Ready to Ship', 'Pack & Print', 'Ship now', 'Arrange shipment',
    'Cancel order', 'Cancel items', 'Cancel selected orders', 'Refund', 'Void', 'Reject', 'Decline return', 'Buy shipping label', 'Resend invoice', 'Unpublish', 'Set as draft', 'Move to Trash', 'Close store', 'Launch campaign', 'Turn on ad', 'Mark as sold', 'Mark as ready for pickup', 'Mark as processing', 'آرڈر منسوخ کریں',
  ])
    assert.ok(click(name), name);
  for (const name of ['Orders', 'Cancel', 'Cancelled', 'Completed', 'Unfulfilled', 'Fulfillment', 'Shipping', 'To ship', 'Paid', 'Returns', 'Mark as read', 'Mark all as read', 'Mark as unread', 'View order', 'Print packing slip', 'Analytics', 'Campaigns', 'Ads', 'Export', 'Close', 'Buy again', 'Best Buy', 'Last 30 days'])
    assert.ok(!click(name, { words: 'half a draft', chosen: 'Status: Completed' }), name);
  assert.ok(!click('Mark as done'));
  // Picked from a list, and then carried out. Without a pick "Update" only does something when words are waiting.
  for (const name of ['Update', 'Save changes', 'Create', 'Apply', 'محفوظ کریں']) {
    assert.ok(!click(name), name);
    assert.ok(click(name, { chosen: 'Status: Completed' }), name);
  }
  // A size picked in somebody's shop, or a month to look at, is not something to ask about.
  for (const name of ['Add to cart', 'Filter']) assert.ok(!click(name, { chosen: 'Size: 42', submit: true }), name);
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

test('a plan has to be paid first, and one that runs is not sold again', () => {
  assert.equal(runsUntil(undefined, 100), 0);
  assert.equal(runsUntil({}, 100), 0);
  assert.equal(runsUntil({ paidUntilMs: 100, trialEndsAtMs: 90, creditDays: 0 }, 100), 0);
  assert.equal(runsUntil({ paidUntilMs: 200, trialEndsAtMs: 90 }, 100), 200);
  assert.equal(runsUntil({ paidUntilMs: 0, trialEndsAtMs: 150 }, 100), 150);
  // Credit days, a pause and Velocity's own desk are the server's to settle: nobody is asked for money there.
  for (const plan of [{ paidUntilMs: 50, creditDays: 2 }, { suspended: true }, { house: true }]) assert.ok(runsUntil(plan, 100) > 100);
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
