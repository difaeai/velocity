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
    کر کرو کردو دو دیں دے دیجیے بھیج بھیجو لگا لگاؤ ہے یہ اس کو ابھی اچھا سب سارے پوسٹ سینڈ ریپلائی ضرور خرید لو پلیز ویکسا ڈو اٹ گو اہیڈ`);
  const DO_IT = /\b(ka?r ?(do|d[ae]i?n)|(bhej|laga|mita) do|(do|send|post) it|go ahead)\b|(کر|بھیج|لگا) ?(دو|دیں)|ڈو اٹ|گو اہیڈ/;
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

  /** "Yes to all" never covers money or deleting: those are asked every single time. */
  const oneByOne = (name) => /\b(delete|remove|erase|buy|order|pay|payment|check ?out|purchase|refund|transfer|withdraw|donate|boost|ad)\b|حذف|خرید|آرڈر|ادائیگی/i.test(name);

  /** Said while she works. A long sentence with "wait" in it is not a stop. */
  const stops = (heard) => [heard.ur, heard.en].map(words).some((w) => w.length <= 4 && some(w, STOP));

  /** Cannot be taken back, or spends money. */
  const FINAL =
    /\b(delete|remove|erase|discard|buy (it )?now|place (your |my )?order|order now|pay|payment|check ?out|purchase|publish|submit|send|confirm|approve|accept|agree|allow|authori[sz]e|refund|transfer|withdraw|donate|block|report|unfriend|deactivate|log ?out|sign ?out|boost|go live|schedule)\b|شائع|بھیج|جمع کر|حذف|خرید|آرڈر کر|ادائیگی|تصدیق/i;
  /** Opens a box while nothing is written; sends it once something is. */
  const SENDS =
    /\b(post|reply|comment|share|tweet|repost|done|save|update|create|finish|apply|add (product|item|listing))\b|پوسٹ|تبصرہ|جواب|محفوظ/i;

  /**
   * May this happen only on the user's yes? `words` is text written on the page and not sent yet, `final` the model's
   * own warning, `submit` a form's own button. Unsure means ask.
   */
  function needsYes({ by, name, words: waiting, search, submit, final }) {
    if (final) return true;
    if (by === 'enter') return !search;
    const label = (name ?? '').trim();
    // Buttons are short. "How to delete your account and start again" is an article.
    const short = label.split(/\s+/).length <= 5;
    if (short && FINAL.test(label)) return true;
    return Boolean(waiting) && (!label || Boolean(submit) || (short && SENDS.test(label)));
  }

  /** A field only the user fills in: passwords, codes, cards. `about` is its label, name and id. */
  function isPrivate({ type, autocomplete, about }) {
    if (type === 'password' || /^(cc-|one-time-code|current-password|new-password)/.test(autocomplete ?? '')) return true;
    const plain = (about ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
    return /\b(password|passcode|cvv|cvc|otp|iban|cnic)\b|\bcard (number|no)\b|security code|one.?time (code|pass)|verification code|\bpin\b(?! ?code)/i.test(plain);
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

  return { answer, oneByOne, stops, needsYes, isPrivate, cleanUrl, pickVoice, pieces };
})();
