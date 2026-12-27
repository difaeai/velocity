/**
 * Vexa's judgement, with no page and no browser in it so `node --test` can check it: what counts as a yes, what may
 * never be done without one, and which fields she does not touch. Vexa and the page script both load this file.
 */
globalThis.vexa = (() => {
  const words = (s) => (s ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}' ]+/gu, ' ').split(/\s+/).filter(Boolean);
  const set = (s) => new Set(s.split(/\s+/));
  const some = (list, of) => list.some((w) => of.has(w));

  const YES = set(`yes yeah yep yup ok okay sure haan han haa ha haanji hanji ji jee bilkul theek thik sahi
    ہاں جی بالکل ٹھیک صحیح اوکے یس شیور`);
  const NO = set(`no nope not don't dont never stop cancel wait nahi nahin nahee nai na mat ruko ruk rehne band but lekin magar
    نہیں نہ نا مت رکو رک رہنے بند کینسل نو اسٹاپ سٹاپ ویٹ لیکن مگر بٹ`);
  /** Words that go with a yes without changing it: "haan, post kar do", "yes, send it now". */
  const FILLER = set(`please now it that this go ahead do post send reply comment publish delete buy order save submit vexa the all them to
    kar kr karo do den dein dain dijiye bhej bhejo laga lagao hai ye yeh isko ko abhi acha achha sab saare sare zaroor khareed lo mita hi
    start shuru begin karein kren ho jao jaao jayein chalo
    کر کرو کردو دو دیں دے دیجیے بھیج بھیجو لگا لگاؤ ہے یہ اس کو ابھی اچھا سب سارے پوسٹ سینڈ ریپلائی ضرور خرید لو پلیز ویکسا ڈو اٹ گو اہیڈ شروع اسٹارٹ سٹارٹ کریں ہو جاؤ جائیں چلو`);
  const DO_IT = /\b(ka?r ?(do|d[ae]i?n)|(bhej|laga|mita) do|(do|send|post) it|go ahead|start|shuru|begin)\b|^ka?ro$|شروع|اسٹارٹ|سٹارٹ|^کرو$|(کر|بھیج|لگا) ?(دو|دیں)|ڈو اٹ|گو اہیڈ/;
  const ALL = set('all everything sab sabhi saare sare سب سبھی سارے');
  const STOP = set('stop cancel wait ruko ruk bas band رکو رک بس بند کینسل اسٹاپ سٹاپ ویٹ');

  /**
   * Did they say yes? Both recognisers wrote the answer down, each in its own language, so one of them must be nothing
   * but a yes and the other must not have heard clearly more: "haan, lekin chota karo" is not a yes.
   * 'all' is a yes to every one like it in this request.
   */
  function answer(heard) {
    const both = [words(heard.ur), words(heard.en)];
    if (both.some((w) => some(w, NO))) return null;
    const yes = both.map((w) => w.every((x) => YES.has(x) || FILLER.has(x)) && (some(w, YES) || DO_IT.test(w.join(' '))));
    const i = yes.indexOf(true);
    if (i < 0 || (!yes[1 - i] && both[1 - i].length > both[i].length + 1)) return null;
    return both.some((w) => some(w, ALL)) ? 'all' : 'yes';
  }

  /** "Yes to all" never covers money, deleting or posting unasked: those are asked every single time. */
  const oneByOne = (name) => /\b(delete|remove|erase|trash|buy|order|pay|paid|payment|check ?out|purchase|refund|cancel|reject|decline|void|transfer|withdraw|donate|boost|ad|campaign|without asking|whatsapp)\b|حذف|خرید|آرڈر|ادائیگی/i.test(name);

  /** Said while she works. A long sentence with "wait" in it is not a stop. */
  const stops = (heard) => [heard.ur, heard.en].map(words).some((w) => w.length <= 4 && some(w, STOP));

  /** "Haan", "achha", "theek hai" while somebody else talks: go on, I am listening. */
  const NOD = new Set([...YES, ...set('hai he acha achha accha hmm hm right great good nice thanks shukriya ہے اچھا ہمم شکریہ')]);
  const nods = (heard) => [heard.ur, heard.en].map(words).some((w) => w.length && w.every((x) => NOD.has(x)));

  /** Her own voice out of the loudspeaker. Chrome takes it out of the microphone, but perhaps not on every machine. */
  const sounds = (s) => s.toLowerCase().replace(/[^a-z]|[aeiouhwy]/g, '');
  const echoes = (heard, own) => {
    const begins = sounds(heard.en).slice(0, 8);
    return words(heard.en).length > 1 && begins.length > 3 && sounds(own).includes(begins);
  };

  /** While she talks or works: do these words want her to stop and listen? `own` is what she is saying, `whole` that their sentence is over. */
  const cutsIn = (heard, own, whole) =>
    stops(heard) || (Math.max(words(heard.ur).length, words(heard.en).length) > (whole ? 0 : 1) && !nods(heard) && !echoes(heard, own));

  /**
   * Before she begins she says what she understood and waits for their go. Not for a look around that they asked for in a
   * few words ("Daraz kholo"), nor for a single move that asks for itself, or that cannot be made.
   */
  const asksToStart = (heard, actions) =>
    !(Math.max(words(heard.ur).length, words(heard.en).length) <= 4 && actions.every((a) => /^(scroll|back|wait|open|key)$/.test(a.do))) &&
    !(actions[0].do === 'desk' && (!actions[0].call || (actions[0].ask && actions.length === 1)));

  const HOLD = [
    /\b(don'?t|do not|never|not to|without)( yet| actually| just)? (post|send|publish|sav|submit|shar|upload|order|buy)/gi,
    /\b(post|send|publish|save|submit|share|upload|order|buy)( bhi| abhi| to)? (ma?t\b|(na?h(i|ee)n?|nai|na) ka?r[noe]|ka?rn[aei]( abhi)? (ma?t|na?h(i|ee)n?|nai)\b)/gi,
    /\bbhe?jn[aei]( bhi| abhi| to)? (ma?t|na?h(i|ee)n?|nai)\b|\b(ma?t|na?h(i|ee)n?|nai|na) bhe?j[noe]|\bma?t (post|send|publish|save|submit|share|upload) ka?r/gi,
    /بھیجنا( ابھی| تو)? (نہیں|مت)|(مت|نہ|نہیں) بھیج(نا|و|یں)|(پوسٹ|سینڈ|سیو|پبلش|شیئر|محفوظ)( بھی| ابھی| تو)? (مت|(نہیں|نہ) کر(نا|و|یں)|کرنا (نہیں|مت))/g,
  ];
  /**
   * "Likho, bhejna nahi": nothing they ask for in that sentence goes out, whatever the model plans.
   * "Save it, don't post it", "schedule it, don't post it now", "don't post it, delete it": those are asked about as ever.
   * So is a rule for her team: "never post about politics" is what it says.
   * shortcut: "send the first, not the second" holds both back; split the sentence if people talk like that.
   */
  function holdsBack(heard, title) {
    const held = [heard.ur, heard.en].flatMap((h) => HOLD.flatMap((r) => h.match(r) ?? []));
    if (/\b(delete|remove|discard|erase|schedule|approve|rule)\b|حذف/i.test(title)) return false;
    if (/\b(save|draft)\b|محفوظ/i.test(title)) return held.some((h) => /sav|سیو|محفوظ/i.test(h));
    return held.length > 0;
  }

  // What she says of her own work, a few words at a time: that she is at it, or that it is done.
  const claims = (ur, en) => new RegExp(`\\b(${ur}) (di|diya|dia|diye|li|liya|liye|chuki) (hai|hain|hu?o*n)\\b|\\bi('ve| have)( already| now)? (${en})\\b`, 'i');
  const NOW =
    /\b(khol|likh|da+l|bhar|bana|laga|bhej|kar|dekh|dho+nd|dhu+nd|ja) rahi hu?o*n\b|^\W*(now )?(i'm |i am )?(now )?(opening|writing|adding|filling|typing|searching|looking|finding|creating|making|preparing|posting|sending|saving|replying|scrolling|checking|going|getting)\b|\bi('ll| will) (now )?(open|write|add|fill|type|search|look|find|create|make|prepare|post|send|save|reply|scroll|check|go|get)\b/i;
  const WROTE = claims('likh|da+l|bhar|bana|laga|tayy?ar kar', 'written|added|filled|typed|created|made|prepared');
  const SENT = claims('bhej|(post|send|save|publish|submit) kar', 'sent|posted|replied|saved|published|submitted');
  const OPENED = claims('khol', 'opened');
  /** "I am not sending it", "team ne jawab likh diya hai": not her own work. */
  const NOT_HERS = /\bna(hi|hin|hee|i)\b|\bnhi\b|\bnot\b|n't\b|\b(?!(main|mai|mein|me) )\w+ ne\b/i;

  /** She says it is being done, or done, and no step shows it. With no move beside it, that is only talk. */
  function onlyTalk(say, steps) {
    const shows = (r) => steps.some((s) => r.test(s));
    // Never after a no, nor after a desk job: that one could be started twice.
    if (/[?؟]\s*$/.test(say) || shows(/^(Started|Done|Did not|They did not)/)) return false;
    return say.split(/[,.;:!]|\b(?:but|lekin|magar)\b/i).some((part) => {
      if (NOT_HERS.test(part)) return false;
      if (WROTE.test(part)) return !shows(/^(Wrote|Chose)|after writing/);
      if (SENT.test(part)) return !/^Pressed/.test(steps.filter((s) => /^(Wrote|Pressed)/.test(s)).at(-1) ?? '');
      return NOW.test(part) || (OPENED.test(part) && !shows(/^(Opened|Pressed)/));
    });
  }

  /**
   * "Instagram asks to sign in, so my team cannot watch it", said while the team was watching it: what has started has not
   * failed before its end is told.
   */
  const givesUp = (say) => /\b(can(not| not|'t)|could(n't| not)|unable to)\b|\bna(hi|hin|hee)\b.*\bsak\w+/i.test(say);

  const DONE =
    /\b(added|created|placed|made|saved|taken|recorded|registered|updated|changed|set|done|completed?|submitted|booked|entered)\b|\b(kar|bana|likh|da+l|laga|bhar|badal|le|ho) (di|diya|diye|li|liya|ga(y|i)?a|gayi|chuk\w+)\b/i;
  /** She tells them it is done, and does not say that it still has to be saved. For a page that holds what she filled in. */
  const takesForSaved = (say) => DONE.test(say) && !/[?؟]\s*$|\bnot\b|n't\b|\bna(hi|hin|hee)\b|\b(press|check|review|yourself|khud|daba\w*|dekh l\w+)\b/i.test(say);

  const mails = (text) => text.toLowerCase().match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];
  /**
   * An email address in `text` that is not in what she `read` or they `said`: the live model made one up for a customer.
   * One they spell out by voice looks different from how it is written, so then hers is taken.
   */
  const madeUp = (text, read, said) =>
    /\b(g ?mail|yahoo|hotmail|outlook|dot)\b|جی ?میل|یاہو|ڈاٹ/i.test(said) ? undefined : mails(text).find((mail) => !mails(`${read} ${said}`).includes(mail));

  const digits = (s) => s.replace(/\D/g, '');
  const CASH = /\bcash on delivery\b|\bcod\b|کیش آن ڈی?لیوری/i;
  /**
   * What they `said` of an order and she did not enter: a phone number that is nowhere in `written`, or cash on delivery
   * while the form still has it among the `offered`. The live model saved orders in a real shop without either, and told
   * them that all was in.
   */
  const leftOut = (said, written, offered = []) => {
    const phone = (said.match(/\+?\d[\d\s-]{8,}\d/g) ?? []).find((n) => !digits(written).includes(digits(n).slice(-9)));
    const cash = CASH.test(said) && offered.find((o) => CASH.test(o));
    return [phone && `the phone number ${phone}`, cash && `the payment "${cash}"`].filter(Boolean).join(' and ');
  };

  /** Cannot be taken back, or spends money. */
  const FINAL =
    /\b(delete|remove|erase|discard|buy (it )?now|place (your |my )?order|order now|pay|payment|check ?out|purchase|publish|submit|send|confirm|approve|accept|agree|allow|authori[sz]e|refund|transfer|withdraw|donate|block|report|unfriend|deactivate|log ?out|sign ?out|boost|go live|schedule|share now|repost|subscribe|upgrade|start (my |your )?(free )?trial|book now|(place|submit) (a |my |your )?bid|bid now|(voice|video) call)\b|شائع|بھیج|جمع کر|حذف|خرید|آرڈر کر|ادائیگی|تصدیق/i;
  /**
   * The same on the pages where a shop is run: goods or money move, the customer is told, or buyers see it. "Cancel" alone
   * only closes a box, "Completed" and "Unfulfilled" are lists of orders, "Mark as read" harms nobody.
   */
  const SHOP =
    /\bfulfill?\b|\bmark (\w+ ){0,2}as (?!(un)?read\b|seen\b|done\b|important\b)|\b(cancel|reject|decline|complete|void) (\w+ )?(orders?|items?|sale|booking|returns?|requests?|shipments?|fulfill?ments?|subscription|plan|membership)\b|^(complete|reject|decline|void)$|\bclose (\w+ )?(store|shop|account)$|\bready to ship\b|\bship (orders?|items?|now)\b|\b(arrange|create) shipment\b|\b(dispatch|resend|unpublish)\b|\bpack (&|and) print\b|\bbuy (\w+ )?(labels?|postage|shipping)\b|\b(move to|empty) (the )?(trash|bin)\b|\bset as (active|draft)\b|\b(launch|start|resume|enable|turn on) (\w+ )?(campaigns?|ads?|ad sets?)\b|آرڈر منسوخ|رقم واپس/i;
  /** Opens a box while nothing is written; sends it once something is. WooCommerce's "Add item(s)" only opens a list. */
  const SENDS =
    /\b(post|reply|comment|share|tweet|repost|done|save|update|create|finish|apply|add (product|item|listing)(?!\(s\)))\b|پوسٹ|تبصرہ|جواب|محفوظ/i;
  /**
   * Carries out what was picked from a list. In WooCommerce "Change status to completed" and "Send order details to
   * customer" both go with "Apply". It costs one question too many where "Apply" only filters.
   */
  const KEEPS = /\b(save|update|create|apply)\b|محفوظ/i;

  /**
   * May this happen only on the user's yes? `words` is text written on the page and not sent yet, `chosen` what she
   * picked or ticked there, `final` the model's own warning, `submit` a form's own button. A switch works at once: on an
   * ads page it starts the spending. Unsure means ask.
   */
  function needsYes({ by, kind, name, words: waiting, chosen, search, submit, final }) {
    if (final || kind === 'switch') return true;
    if (by === 'enter') return !search;
    const label = (name ?? '').trim();
    // A long button says at its beginning what it does; what follows may be a customer's own message in a list of chats.
    // A long link is an article: "How to delete your account and start again".
    const all = label.split(/\s+/);
    const says = all.length <= 5 ? label : kind === 'link' ? '' : all.slice(0, 3).join(' ');
    if (FINAL.test(says) || SHOP.test(says) || (chosen && KEEPS.test(says))) return true;
    return Boolean(waiting) && (!label || Boolean(submit) || SENDS.test(says));
  }

  /** A field only the user fills in: passwords, codes, cards. `about` is its label, name and id. */
  function isPrivate({ type, autocomplete, about }) {
    if (type === 'password' || /^(cc-|one-time-code|current-password|new-password)/.test(autocomplete ?? '')) return true;
    const plain = (about ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
    return /\b(password|passcode|cvv|cvc|otp|iban|cnic)\b|\bcard (number|no)\b|security code|one.?time (code|pass)|verification code|\bpin\b(?! ?code)/i.test(plain);
  }

  /**
   * Until when they may use her, 0 when a plan has to be paid first. The server has the last word at every request
   * (`refusal` in `backend/functions/src/studio/plans.ts`). It also spends the credit days of a plan that has run out, and
   * tells an account it has paused so: paying would not help there. In both cases she lets them in and looks again later.
   */
  function runsUntil(plan, now) {
    if (!plan) return 0;
    const until = Math.max(plan.paidUntilMs ?? 0, plan.trialEndsAtMs ?? 0);
    if (until > now) return until;
    return plan.house || plan.suspended || plan.creditDays >= 1 ? now + 3_600_000 : 0;
  }

  /** Sites whose own search page may be opened with the words to look for: nobody but the site reads those. */
  const SEARCH = { 'www.daraz.pk/catalog/': 'q', 'www.youtube.com/results': 'search_query', 'www.google.com/search': 'q', 'www.amazon.com/s': 'k' };

  /**
   * The address she may open, or null. A site other than this one gets its front door only: what is written on this
   * page must not leave in a web address some page talked her into.
   */
  function cleanUrl(raw, from) {
    let url;
    try {
      url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      return null;
    }
    if (/^[a-z][\w+.-]*:(?!\d)/i.test(raw) && !/^https?:/i.test(raw)) return null;
    let here = '';
    try {
      here = new URL(from).host;
    } catch {
      /* a blank tab has no site */
    }
    if (url.host !== here) {
      const key = SEARCH[url.host + url.pathname];
      const words = key && url.searchParams.get(key);
      url.search = url.hash = url.username = url.password = '';
      if (url.pathname.length > 60) url.pathname = '/';
      if (words) url.searchParams.set(key, words.slice(0, 100));
    }
    return url.href;
  }

  const FEMALE = /female|zira|aria|jenny|hazel|susan|sonia|libby|samantha|uzma|gul\b|swara|kalpana|हिन्दी/i;

  /**
   * She is always a woman. Chrome has no Urdu voice, but its Hindi one says the same spoken words when they are written
   * in Devanagari, so `reads` tells the server which letters to write them in.
   */
  function pickVoice(voices, lang) {
    const she = (code) => voices.filter((v) => v.lang.toLowerCase().startsWith(code) && FEMALE.test(v.name));
    if (lang === 'ur') {
      const [ur] = she('ur');
      return ur ? { voice: ur, reads: 'ur' } : { voice: she('hi')[0] ?? null, reads: 'hi' };
    }
    const en = she('en');
    return { voice: en.find((v) => /natural|google uk/i.test(v.name)) ?? en[0] ?? null, reads: 'hi' };
  }

  /** Chrome's online voices go silent about fifteen seconds in, so long speech is read a piece at a time. */
  const pieces = (text) => text.match(/[^.!?।؟۔]{1,180}(?:[.!?।؟۔]+|\s|$)/g)?.map((s) => s.trim()).filter(Boolean) ?? [text];

  return { answer, oneByOne, stops, cutsIn, asksToStart, holdsBack, onlyTalk, givesUp, takesForSaved, madeUp, leftOut, needsYes, isPrivate, runsUntil, cleanUrl, pickVoice, pieces };
})();
