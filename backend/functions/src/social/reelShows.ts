/**
 * The ten shows of a day: their exact shape, the rules they must pass, and the
 * code that turns a model's words into a file the reel machine can make.
 *
 * Nothing here touches the network or the database, on purpose: the machine on
 * the owner's PC runs this same file (bundled into its `check.js`), so the two
 * can never disagree about a rule.
 */
import { z } from 'zod';

/** In the order they go out: 7 for customers (3 rides with strangers, 2 daily rides, 2 for fun) and 3 for drivers. */
export const REEL_SHOWS = ['news', 'guess', 'dhaba', 'truck', 'league', 'hisaab', 'story', 'sheru', 'chat', 'swipe'] as const;
export type ReelShow = (typeof REEL_SHOWS)[number];
const DRIVER_SHOWS: readonly ReelShow[] = ['hisaab', 'dhaba', 'sheru'];

/** Sheru's pictures, already on the owner's PC, and who can be seen speaking in each. */
export const SHERU_PLACES = {
  nayi_gaari: ['sheru'],
  purani_gaari: ['sheru'],
  daftar: ['sheru', 'seth'],
  seth_ghussa: ['seth'],
  barish: ['sheru', 'billo'],
  phone: ['sheru'],
  seth_raat: ['seth'],
  billo: ['billo'],
  sawariyan: ['sheru'],
  ghar: ['sheru', 'chotu'],
  seth_phone: ['seth'],
} as const;
const PLACES = Object.keys(SHERU_PLACES) as [keyof typeof SHERU_PLACES];
const SHERU_VOICE = { sheru: '1', chotu: '2', seth: '3', billo: '5', narrator: 'N' } as const;

/** The trips the machine has a real map for. */
export const REEL_ROUTES = [
  'Bahria University > I-8 Markaz',
  'I-8 Markaz > Bahria University',
  'G-11 Markaz > Blue Area',
  'Blue Area > G-11 Markaz',
  'F-10 Markaz > I-8 Markaz',
  'I-8 Markaz > F-10 Markaz',
  'G-11 Markaz > I-8 Markaz',
  'I-8 Markaz > G-11 Markaz',
] as const;

/** What each of 1, 2, 3 and 4 riders pays: the owner's own example, 1000 → 550 → 450 → 350, scaled. */
export const reelFares = (base: number): number[] => [1, 0.55, 0.45, 0.35].map((k) => Math.round((base * k) / 10) * 10);

/** Urdu script only: a model sometimes slips in a Hindi word, which the Urdu voice cannot read. */
const SPOKEN = /^(?=.*[\u0600-\u06ff])(?:[\u0600-\u06ff]|[^\p{L}\p{M}\p{N}])+$/su;
/** Urdu script to be spoken, Roman Urdu to be shown. Digits are spelled out in the first: the voice misreads them. */
const pair = z.tuple([
  z.string().regex(SPOKEN),
  z.string().min(1).max(60).regex(/^[^\u0600-\u06ff\p{Script=Devanagari}]+$/u),
]);
const short = (max: number) => z.string().trim().min(1).max(max);

const reelSchema = z.object({
  who: z.enum(['customer', 'driver']),
  show: z.enum(REEL_SHOWS),
  name: z.string().regex(/^[\w ,'-]{3,60}$/),
  caption: z.string().trim().min(11).max(2000),
  cta: z.tuple([short(34), short(34)]),
  title: z.tuple([short(30), short(30)]).optional(),
  lines: z.array(z.object({ v: z.enum(['N', 'A', 'B', 'O', 'U', 'C', 'G', 'P', 'Y', '1', '2', '3', '5']), w: z.array(pair).min(1).max(12) })).min(4).max(11),
  chat: z
    .object({
      name: short(24),
      emoji: short(8),
      intro: z.tuple([short(40), short(32)]),
      sticker: short(32).optional(),
      msgs: z.array(z.object({ me: z.boolean(), text: short(90), time: z.string().regex(/^\d{1,2}:\d\d$/), gap: short(24).optional() })),
    })
    .optional(),
  guess: z.object({ route: z.enum(REEL_ROUTES), base: z.number().min(400).max(3000), choices: z.array(z.string().regex(/^\d+$/)).length(3) }).optional(),
  hisaab: z
    .array(
      z.object({
        text: short(16),
        line: z.number().int().min(0),
        at: z.number().min(0).max(1),
        color: z.enum(['blue', 'red', 'green']),
        big: z.boolean().optional(),
        circle: z.boolean().optional(),
      }),
    )
    .min(3)
    .max(6)
    .optional(),
  news: z.object({ icons: z.array(short(16)).length(4), ticker: z.array(short(60)).length(3) }).optional(),
  league: z.object({ base: z.number().min(400).max(3000) }).optional(),
  story: z.object({ cast: z.enum(['men', 'women']), bubble: short(30) }).optional(),
  swipe: z
    .object({ route: z.enum(REEL_ROUTES), time: short(8), no: z.object({ name: short(12), route: short(30), time: short(8) }), yes: short(12) })
    .optional(),
  dhaba: z.object({ title: short(24), rows: z.array(z.tuple([short(14), short(12), z.number().min(0).max(1)])).length(3) }).optional(),
  sheru: z.object({ part: z.number().int().min(1).max(999), tease: short(34), places: z.array(z.enum(PLACES)) }).optional(),
});
export type ReelScript = z.infer<typeof reelSchema>;

/** Owner's rule, 23 Dec 2026: a customer is never shown what the driver earns. */
const DRIVER_MONEY = /kama[iy]|commission|driver ko .{0,25}(rs|milt|mile)|کما|کمیشن/i;
const UNSAFE = /\bmarne|\bmaar do|nanga|sharab|kafir/i;

/** Everything wrong with a script, in words the writer can act on. Empty means the machine can make it. Pure. */
export function reelProblems(raw: unknown, show: ReelShow): string[] {
  const parsed = reelSchema.safeParse(raw);
  if (!parsed.success) return parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || 'script'}: ${i.message}`);
  const r = parsed.data;
  const out: string[] = [];
  const need = (ok: unknown, message: string) => {
    if (!ok) out.push(message);
  };
  const n = r.lines.length;
  need(r.show === show, `show must be "${show}"`);
  const who = DRIVER_SHOWS.includes(show) ? 'driver' : 'customer';
  need(r.who === who, `"${show}" is for ${who}s`);
  need(!UNSAFE.test(JSON.stringify(r)), 'unsafe words: nothing violent, rude or about religion');
  if (r.who === 'customer') need(!DRIVER_MONEY.test(JSON.stringify(r)), 'a customer reel must never mention what a driver earns, or commission');

  if (show === 'chat') {
    need(r.chat, 'chat is missing');
    need(r.chat?.msgs.length === n - 2, `chat.msgs must have ${n - 2} messages: one for every line except the first and the last`);
  } else {
    need(r.title, 'title is missing');
    if (show !== 'guess' && show !== 'hisaab' && show !== 'truck') need(r[show], `${show} is missing`);
  }
  const count = { news: 5, league: 6, story: 6, swipe: 6, truck: 4, dhaba: 7 }[show as string];
  if (count) need(n === count, `exactly ${count} lines`);
  if (show === 'truck') need(r.lines[0]?.w.length === 2 && r.lines[1]?.w.length === 2, 'the verse is two lines of two halves');
  if (show === 'sheru') need(r.sheru?.places.length === n - 1, 'sheru.places must name a picture for every line except the last');
  if (show === 'guess') {
    need(n === 7, 'exactly 7 lines');
    need(r.guess, 'guess is missing');
    if (r.guess) {
      const answer = reelFares(r.guess.base)[3];
      const choices = r.guess.choices.map(Number);
      need(new Set(choices).size === 3 && choices.includes(answer), `choices must be three different fares and include ${answer}`);
    }
    need(r.lines[5]?.w.length === 3, 'line 5 counts down: three pairs, 3 2 1');
  }
  if (show === 'hisaab') {
    need(r.hisaab, 'hisaab is missing');
    let sum: number | null = null;
    for (const [i, row] of (r.hisaab ?? []).entries()) {
      need(row.line < n - 1, `hisaab ${i}: line must come before the closing line`);
      const total = /^= ([\d,]+)$/.exec(row.text);
      const num = (s: string) => Number(s.replace(/,/g, ''));
      if (sum !== null && total) need(num(total[1]) === sum, `hisaab ${i}: the sum is ${sum}`);
      const times = /^([\d,]+) x ([\d,]+)$/.exec(row.text);
      sum = times ? num(times[1]) * num(times[2]) : null;
    }
  }
  return out;
}

/**
 * What the model is asked for. On 23 Dec 2026 the free model was asked for the
 * machine's whole file and sent back something unreadable, so it now writes
 * only the words. Fares, sums, times and layout are built here, where they
 * cannot be wrong.
 */
const said = z.string().trim().min(2).max(160).regex(SPOKEN, 'say must be in Urdu script only, with numbers as Urdu words');
/** The last line spoken. The model often writes it in Roman; the screen shows its question anyway, so a plain one does. */
const asked = said.catch('اپنا جواب کمنٹ میں لکھو۔');
const roman = (max: number) => short(max).regex(/^[^\u0600-\u06ff\p{Script=Devanagari}]+$/u, 'must be in Roman Urdu (English letters)');
const phrase = z.object({ say: said, show: roman(40) });
const common = { name: z.string().trim(), caption: short(300), cta: roman(34), cta2: roman(34) };

const chatDraft = z.object({
  ...common,
  contact: roman(24),
  emoji: short(8),
  intro1: roman(40),
  intro2: roman(32),
  punch: roman(32),
  voice: z.enum(['man', 'boy', 'older man', 'mother', 'young woman']),
  opening: said,
  closing: said,
  messages: z.array(z.object({ from: z.enum(['them', 'me']), text: roman(90), say: said, gap: roman(24).nullish() })).min(4).max(7),
});
const hisaabDraft = z.object({
  ...common,
  title1: roman(26),
  title2: roman(26),
  hook: z.array(phrase).min(1).max(3),
  point: z.array(phrase).min(1).max(3),
  question: asked,
});

const spoken = (max: number) => z.object({ say: said, show: roman(max) });
// Long sentences are fine, `words` cuts them: every needless refusal is another call to the model.
const newsDraft = z.object({
  ...common,
  headline: spoken(90),
  detail: spoken(90),
  punch: spoken(90),
  icon1: short(16).nullish(),
  icon2: short(16).nullish(),
  icon3: short(16).nullish(),
  ticker: z.array(roman(60)).min(3).max(6),
  question: asked,
});
const leagueDraft = z.object({ ...common, title2: roman(26), first: spoken(70), second: spoken(70), third: spoken(70), late: spoken(90), win: spoken(70), question: asked });
const truckDraft = z.object({ ...common, line1: spoken(38), line2: spoken(38), line3: spoken(38), line4: spoken(38), question: asked });
const storyDraft = z.object({ ...common, title2: roman(26), day1: spoken(90), day3: spoken(90), bubble: spoken(30), day10: spoken(90), question: asked });
const dhabaDraft = z.object({ ...common, title2: roman(28), ask: spoken(90), complain: spoken(90), boast: spoken(90), how: spoken(70), punch: spoken(80), question: asked });
const sheruDraft = z.object({
  ...common,
  title: roman(26),
  lines: z.array(z.object({ place: z.string(), who: z.enum(['sheru', 'seth', 'billo', 'chotu', 'narrator']), say: said, show: roman(90) })).min(6).max(10),
  tease: spoken(34),
});

export const ASK = `RULES
- Answer with one JSON object and nothing else, with exactly the keys of the example.
- "say" (also "opening", "closing" and "question") is what the voice speaks: Urdu script only, numbers as Urdu words, never an English or Hindi letter or a digit.
- Every other text is Roman Urdu in English letters.
- Keep each text about as long as in the example. "cta" and "cta2" are at most 34 letters; "cta" is the comment you want.
- The example shows the shape only. Write a new idea; do not reuse its words.`;

/** The shows a model writes; the other two are built here whole. */
export type WrittenShow = Exclude<ReelShow, 'guess' | 'swipe'>;

/** A filled-in answer teaches a small model the shape better than a page of rules. */
export const WRITER_BRIEF: Record<WrittenShow, string> = {
  chat: `Write a funny made-up phone chat between "me" and one other person, 4 to 7 messages.
The joke comes first and builds to the last message. "opening": the narrator sets it up in one short sentence. "closing": the narrator asks for a comment, or to send it to that friend. "voice" is the other person's: "man", "boy", "older man", "mother" or "young woman". "from" is only ever "them" or "me". Add "gap" to a message only when time passes before it.
The app comes up in at most one message, the way a person would really say it: sharing a ride with strangers on the same route, making a travel partner, or a saved daily ride to the office or university. Never mention what a driver earns.

EXAMPLE
{"name":"Boss ka Message","caption":"Tumhara sab se purana bahana kaunsa hai? 😅","cta":"Apna bahana comment karo","cta2":"Sab se acha bahana pin hoga","contact":"Boss (mat uthana)","emoji":"😠","intro1":"Subah 9 baje","intro2":"Boss ka message","punch":"Boss shock mein 😂","voice":"older man","opening":"باس کا وہ میسج جو صبح نو بجے آتا ہے۔","closing":"تمہارا سب سے پرانا بہانہ کون سا ہے؟ کمنٹ کرو۔","messages":[{"from":"them","text":"Kahan ho?","say":"کہاں ہو؟"},{"from":"me","text":"Sir, bas raaste mein hun 🙏","say":"سر، بس راستے میں ہوں۔"},{"from":"them","text":"Kal bhi raaste mein thay. Raasta khatam nahi hota? 🤨","say":"کل بھی راستے میں تھے۔ راستہ ختم نہیں ہوتا؟"},{"from":"me","text":"Sir, aaj roz wali ride save kar li hai ✅","say":"سر، آج روز والی رائیڈ سیو کر لی ہے۔"},{"from":"them","text":"Yeh tum waqt par kaise? Tabiyat theek hai? 😳","say":"یہ تم وقت پر کیسے؟ طبیعت ٹھیک ہے؟","gap":"AGLE DIN"}]}`,
  news: `Write a made-up funny TV news bulletin, read by a parrot in a suit, about people in an office who now travel together every day. "headline": the breaking news. "detail": what really happened. "punch": the funniest result, about a third person (the guard, the boss, the chai wala). "ticker": three tiny silly headlines, at most 45 letters each. "icon1", "icon2", "icon3": one to three emojis for headline, detail and punch. A line that says the app saves the daily ride is added for you after "detail". "show" is the same sentence as "say", in Roman Urdu.

EXAMPLE
{"name":"Office ki Parking","caption":"Teen gaariyan ghayab! 😱 Tumhare office mein parking milti hai?","cta":"Office mein parking hai?","cta2":"HAAN ya NAHI comment karo","headline":{"say":"بلیو ایریا کے دفتر سے تین گاڑیاں غائب!","show":"Blue Area ke daftar se 3 gaariyan ghayab!"},"detail":{"say":"چاروں ملازم اب ایک ہی گاڑی میں آتے ہیں۔","show":"Chaaron mulazim ab ek hi gaari mein aate hain."},"punch":{"say":"پارکنگ والے بھائی خوشی سے رو پڑے۔","show":"Parking wale bhai khushi se ro pare."},"icon1":"🚗❓","icon2":"🚗👨‍💼👩‍💼","icon3":"🅿️😭","ticker":["Chai break 5 minute ka tha, 50 ka nikla","Khali parking mein cricket shuru","Boss ko pehli dafa sab waqt par mile"],"question":"تمہارے دفتر میں پارکنگ ملتی ہے؟ کمنٹ کرو۔"}`,
  league: `Write excited cricket commentary about four students who share one car to university every day. Each new student is a new batsman walking in, and the fare falls each time. The fares are added for you, so never write a fare or a number of rupees. "first": the lonely first student. "second" and "third": who joins and from where. "late": the fourth is always late, say how. "win": the fourth arrives, the crowd goes mad. "show" is the same sentence as "say", in Roman Urdu.

EXAMPLE
{"name":"Semester League","caption":"Chautha student phir late 🏏 Tumhari pehli class kitne baje hai?","cta":"Pehli class kitne baje?","cta2":"Comment karo","title2":"Roz ki ride, wahi team!","first":{"say":"سمسٹر کا پہلا دن! اکیلا اسٹوڈنٹ کریز پر!","show":"Semester ka pehla din! Akela student!"},"second":{"say":"ہاسٹل سے دوسرا اسٹوڈنٹ!","show":"Hostel se doosra student!"},"third":{"say":"تیسرا، سیدھا کینٹین سے!","show":"Teesra, seedha canteen se!"},"late":{"say":"چوتھا کہتا ہے، بس دو منٹ! اور دوڑتا ہوا!","show":"Chautha kehta hai, bas 2 minute! Aur daurta hua!"},"win":{"say":"اور یہ آ گیا! پورا سمسٹر، یہی ٹیم!","show":"Aur yeh aa gaya! Poora semester, yehi team!"},"question":"تمہاری پہلی کلاس کتنے بجے ہے؟ کمنٹ کرو!"}`,
  truck: `Write one funny four-line verse, like the ones painted on the back of Pakistani trucks. Everyday life: traffic, petrol, ammi, chai, a late friend, travelling alone or together. "line2" and "line4" must rhyme, and "line4" is the laugh. Each line is 3 to 6 words, at most 30 letters. "show" is the same line as "say", in Roman Urdu.

EXAMPLE
{"name":"Truck ke Peeche","caption":"Aaj ka sher 🚚 Ab tumhari baari, apna sher likho.","cta":"Apna sher comment karo","cta2":"Sab se acha agle truck par","line1":{"say":"اکیلا نکلا تھا گھر سے،","show":"Akela nikla tha ghar se,"},"line2":{"say":"کرایہ دے کر رویا۔","show":"kiraya de kar roya."},"line3":{"say":"تین اجنبی ملے راستے میں،","show":"Teen ajnabi mile raaste mein,"},"line4":{"say":"پھر چین سے سویا!","show":"phir chain se soya!"},"question":"اپنا شعر کمنٹ کرو۔ سب سے اچھا، اگلے ٹرک پر۔"}`,
  story: `Write a warm little story of four strangers who share a car on the same route and become friends. "day1": the first day, nobody talks. "day3": the third day, one of them finally says something. "bubble": those words, at most 22 letters. "day10": the tenth day, what they now share. A line about finding a Travel Partner in the app is added for you. "question": who should this be sent to. "show" is the same sentence as "say", in Roman Urdu.

EXAMPLE
{"name":"Ajnabi se Dost","caption":"Pehle din khamoshi, daswein din gupshup 🤝 Us dost ko bhejo.","cta":"Us dost ko bhejo","cta2":"Jo pehle ajnabi tha","title2":"4 ajnabi, 1 gaari","day1":{"say":"پہلا دن۔ چار لوگ، سب خاموش۔","show":"Pehla din. 4 log, sab khamosh."},"day3":{"say":"تیسرا دن۔ کسی نے آہستہ سے کہا،","show":"Teesra din. Kisi ne ahista se kaha,"},"bubble":{"say":"تم بھی بحریہ؟","show":"Tum bhi Bahria?"},"day10":{"say":"دسواں دن۔ نوٹس بھی ساتھ، گپ شپ بھی ساتھ۔","show":"Daswan din. Notes bhi sath, gupshup bhi sath."},"question":"تمہارا وہ دوست کون ہے، جو پہلے اجنبی تھا؟ اسے بھیجو۔"}`,
  dhaba: `Write a funny chat between two drivers over chai at a dhaba. The young one asks ("ask"), the old one complains about his day ("complain"), the young one boasts that his went better ("boast"), the old one asks how ("how"). What the app does for a driver is added for you there. Then the old one's funny last word ("punch"). Never write an amount he earns. Respect drivers. "title2" is the best few words of the chat. "question" is for drivers. "show" is the same sentence as "say", in Roman Urdu.

EXAMPLE
{"name":"Dhaba Petrol","caption":"Chai chhoro, app dikhao ☕ Ustaad, tum roz kitna khali ghoomte ho?","cta":"Kitna khali ghoomte ho?","cta2":"Comment karo","title2":"Petrol kitne ka dala?","ask":{"say":"استاد! آج پیٹرول کتنے کا ڈلوایا؟","show":"Ustaad! Aaj petrol kitne ka dalwaya?"},"complain":{"say":"دو ہزار کا! اور آدھا دن خالی گھوما!","show":"2000 ka! Aur aadha din khali ghooma!"},"boast":{"say":"میں نے تو آج خالی چکر لگایا ہی نہیں!","show":"Maine to aaj khali chakkar lagaya hi nahi!"},"how":{"say":"وہ کیسے؟","show":"Woh kaise?"},"punch":{"say":"چائے چھوڑو! پہلے ایپ دکھاؤ!","show":"Chai chhoro! Pehle app dikhao!"},"question":"تم روز کتنا خالی گھومتے ہو؟ کمنٹ کرو۔"}`,
  sheru: `Write the next part of "Sheru Ustaad", a film-like serial with animal characters: Sheru (an honest lion driver in an old scarf), Seth (a crocodile who owns the cars and cheats his drivers), Billo (a clever cat, a student), Chotu (Sheru's little son). 7 to 9 short spoken lines, each at most 55 letters. Real feelings, short sentences, a turn in the middle, and the last line leaves everyone in danger or with a secret. Never an amount of money.
"place" is the picture, and only these people can speak in it: ${Object.entries(SHERU_PLACES).map(([p, w]) => `${p} (${w.join(', ')})`).join('; ')}. "narrator" can speak anywhere. Keep lines in the same place next to each other. "tease" is the question left open. "Follow for the next part" is added for you. "show" is the same sentence as "say", in Roman Urdu.

EXAMPLE
{"name":"Pehli Poori Kamai","caption":"Seth ki gaari... aur chabi wapas? 😳 Ab Sheru kya karega?","cta":"Ab Sheru kya karega?","cta2":"Comment karo","title":"Pehli Poori Kamai","lines":[{"place":"seth_raat","who":"seth","say":"فون مجھے دو، شیرو۔","show":"Phone mujhe do, Sheru."},{"place":"billo","who":"billo","say":"سیٹھ، اس میں صرف ایک ایپ ہے۔","show":"Seth, is mein sirf ek app hai."},{"place":"sawariyan","who":"narrator","say":"اگلی صبح، گاڑی بھر گئی۔","show":"Agli subah, gaari bhar gayi."},{"place":"ghar","who":"sheru","say":"بیٹا، یہ تمہاری فیس۔","show":"Beta, yeh tumhari fees."},{"place":"ghar","who":"chotu","say":"بابا! اس بار کٹوتی نہیں ہوئی؟","show":"Baba! Is baar katauti nahi hui?"},{"place":"seth_phone","who":"seth","say":"وہ گاڑی، میری ہے۔ کل صبح، چابی واپس۔","show":"Woh gaari, meri hai. Kal subah, chabi wapas."}],"tease":{"say":"اب شیرو کیا کرے گا؟","show":"Ab Sheru kya karega?"}}`,
  hisaab: `Write the words around a small sum that a driver does on paper: empty seats cost him, shared seats fill the car. The sum itself is added for you, so never write a fare or a total. Talk to drivers with respect ("Ustaad", "Driver bhai").
"hook" is a question that stops a driver scrolling, in 1 to 3 short pieces. "point" is what the sum means for him, in 1 to 3 short pieces. "question" asks for a comment. "title1" and "title2" are at most 26 letters.
It is an example, never a promise of income: the total is fares, not savings, because petrol comes out of it.

EXAMPLE
{"name":"Khali Seat ka Hisaab","caption":"Ustaad, aaj gaari mein kitni seatein khali rahin?","cta":"Kitni seat khali rahi?","cta2":"Number comment karein","title1":"Khali seat ka hisaab","title2":"Ustaad, zara dekho","hook":[{"say":"استاد،","show":"Ustaad,"},{"say":"پیچھے کون بیٹھا ہے؟","show":"peeche kaun hai?"}],"point":[{"say":"گاڑی وہی، راستہ وہی،","show":"Gaari wohi, raasta wohi"},{"say":"بس سیٹیں بھری ہوئی۔","show":"bas seatein bhari hui"}],"question":"آج کتنی سیٹیں خالی رہیں؟ کمنٹ کرو۔"}`,
};

/** Both fares and their Urdu words, so the voice never meets a digit. 420 is left out: "char sau bees" means a cheat. */
const URDU: Record<number, string> = {
  210: 'دو سو دس', 270: 'دو سو ستر', 280: 'دو سو اسی', 330: 'تین سو تیس', 350: 'ساڑھے تین سو', 360: 'تین سو ساٹھ',
  440: 'چار سو چالیس', 450: 'ساڑھے چار سو', 550: 'ساڑھے پانچ سو', 600: 'چھ سو', 630: 'چھ سو تیس', 660: 'چھ سو ساٹھ',
  720: 'سات سو بیس', 770: 'سات سو ستر', 800: 'آٹھ سو', 880: 'آٹھ سو اسی', 1000: 'ایک ہزار', 1100: 'گیارہ سو',
  490: 'چار سو نوے', 560: 'پانچ سو ساٹھ', 1120: 'گیارہ سو بیس', 1320: 'تیرہ سو بیس', 1350: 'تیرہ سو پچاس', 1400: 'چودہ سو', 1600: 'سولہ سو',
};
const COUNT = ['', 'ایک', 'دو', 'تین', 'چار'];
/**
 * A sentence cut into the short pieces a caption shows as they are spoken: at
 * the commas and full stops when both scripts have the same ones, by share of
 * the words where a piece is still long. The last piece is the coloured one.
 */
export function words(say: string, show: string): [string, string][] {
  const cut = (s: string) => s.match(/[^،۔؟!,.?]+[،۔؟!,.?…]*/gu)?.map((p) => p.trim()).filter((p) => /[\p{L}\p{N}]/u.test(p)) ?? [s];
  const [a, b] = [cut(say), cut(show)];
  const pieces = a.length === b.length ? a.map((p, i) => [p, b[i]]) : [[say, show]];
  const out = pieces.flatMap(([u, r]) => {
    const [us, rs] = [u.split(/\s+/), r.split(/\s+/)];
    const k = Math.min(Math.ceil(r.length / 20), us.length, rs.length);
    const part = (list: string[], i: number) => list.slice(Math.round((i * list.length) / k), Math.round(((i + 1) * list.length) / k)).join(' ');
    return Array.from({ length: k }, (_, i) => [part(us, i), part(rs, i)] as [string, string]);
  });
  const end = out[out.length - 1];
  end[1] = `!${end[1].replace(/^[!~]+/, '')}`;
  return out;
}

/** Minutes a chat's gap label stands for: "2 min baad" is two, "AGLE DIN" is just later. */
export function gapMinutes(gap: string): number {
  const m = /(\d+|\p{L}+)\s*(min|gh[ae]n)/iu.exec(gap);
  const n = m && (Number(m[1]) || { ek: 1, aik: 1, do: 2, teen: 3, char: 4, chaar: 4, panch: 5, paanch: 5, das: 10 }[m[1].toLowerCase()]);
  return n ? n * (/^m/i.test(m[2]) ? 1 : 60) : 37;
}

const PLACE: Record<string, string> = {
  'Bahria University': 'بحریہ یونیورسٹی', 'I-8 Markaz': 'آئی ایٹ', 'G-11 Markaz': 'جی الیون', 'Blue Area': 'بلیو ایریا', 'F-10 Markaz': 'ایف ٹین',
};
const label = (p: string) => p.replace(' Markaz', '').replace('Bahria University', 'Bahria Uni');
const placeNames = (route: string) => route.split(' > ').map(label).join(' → ');
const GUESS_BASES = [1000, 800, 1400, 600, 1600];
/** Riders and what each pays. */
const SUMS = [[3, 450], [4, 280], [2, 550], [4, 350], [2, 660]];
/** Parts 3 to 8, written by hand: a serial people follow is not left to a free model. Title, caption, [place, who, say, show], tease. */
const SHERU_PARTS: Record<number, [string, string, [string, string, string, string][], [string, string]]> = {
  3: ['Nayi Shuruaat', 'Chabi wapas, lekin sar nahi jhuka 🦁 Raat ko kya hone wala hai?', [
    ['daftar', 'sheru', 'یہ لو چابی، سیٹھ۔ لیکن سر نہیں جھکے گا۔', 'Yeh lo chabi, Seth. Lekin sar nahi jhukega.'],
    ['daftar', 'seth', 'کل تم واپس آؤ گے، شیرو۔', 'Kal tum wapas aao ge, Sheru.'],
    ['barish', 'billo', 'استاد، ایک پرانی گاڑی ہے۔ کرائے پر مل جائے گی۔', 'Ustaad, ek purani gaari hai. Kiraye par mil jayegi.'],
    ['barish', 'sheru', 'پرانی سہی، بیٹا۔ محنت تو نئی ہے۔', 'Purani sahi, beta. Mehnat to nayi hai.'],
    ['sawariyan', 'narrator', 'اور پھر، وہی سواریاں، وہی راستہ۔', 'Aur phir, wohi sawariyan, wohi raasta.'],
    ['ghar', 'chotu', 'بابا، یہ گاڑی ہماری ہے؟', 'Baba, yeh gaari hamari hai?'],
    ['ghar', 'sheru', 'ابھی نہیں، بیٹا۔ ایک دن ضرور۔', 'Abhi nahi, beta. Ek din zaroor.'],
    ['seth_phone', 'seth', 'صبح تک، وہ گاڑی وہاں نہیں ہونی چاہیے۔', 'Subah tak, woh gaari wahan nahi honi chahiye.'],
  ], ['گاڑی بچے گی، یا نہیں؟', 'Gaari bachegi ya nahi?']],
  4: ['Gaari Ghayab', 'Subah hui, aur gaari ghayab 😳 Kis ne li?', [
    ['ghar', 'chotu', 'بابا! گاڑی کہاں ہے؟', 'Baba! Gaari kahan hai?'],
    ['ghar', 'sheru', 'یہیں کھڑی تھی۔ رات کو، یہیں۔', 'Yahin khari thi. Raat ko, yahin.'],
    ['ghar', 'chotu', 'اب میں اسکول کیسے جاؤں گا؟', 'Ab main school kaise jaunga?'],
    ['barish', 'billo', 'استاد، ساری سواریاں گاڑی ڈھونڈ رہی ہیں۔', 'Ustaad, saari sawariyan gaari dhoondh rahi hain.'],
    ['barish', 'sheru', 'اس بارش میں؟ میرے لیے؟', 'Is barish mein? Mere liye?'],
    ['barish', 'billo', 'آپ روز انہیں گھر پہنچاتے ہیں، استاد۔', 'Aap roz unhein ghar pohnchate hain, Ustaad.'],
    ['billo', 'billo', 'رکو! گاڑی کی لوکیشن مل گئی!', 'Ruko! Gaari ki location mil gayi!'],
    ['phone', 'sheru', 'یہ جگہ... یہ تو سیٹھ کا دفتر ہے!', 'Yeh jagah... yeh to Seth ka daftar hai!'],
  ], ['کیا شیرو اکیلا جائے گا؟', 'Kya Sheru akela jayega?']],
  5: ['Jhoote Aansu', 'Magarmach ke aansu 🐊 Aap hote to maaf karte?', [
    ['daftar', 'sheru', 'سیٹھ، میری گاڑی تمہارے پیچھے کیوں کھڑی ہے؟', 'Seth, meri gaari tumhare peeche kyun khari hai?'],
    ['daftar', 'seth', 'معاف کر دو، شیرو۔ میں بہت اکیلا ہوں۔', 'Maaf kar do, Sheru. Main bohat akela hun.'],
    ['daftar', 'narrator', 'سیٹھ کی آنکھ میں، آنسو تھے۔', 'Seth ki aankh mein, aansu thay.'],
    ['daftar', 'sheru', 'ٹھیک ہے، سیٹھ۔ چابی دو، بات ختم۔', 'Theek hai, Seth. Chabi do, baat khatam.'],
    ['seth_phone', 'seth', 'بھولا شیر۔ مگرمچھ کے آنسو بھی نہیں پہچانتا۔', 'Bhola sher. Magarmach ke aansu bhi nahi pehchanta.'],
    ['ghar', 'chotu', 'بابا، سیٹ کے نیچے یہ ڈائری تھی۔', 'Baba, seat ke neeche yeh diary thi.'],
    ['ghar', 'sheru', 'اس پر تو، سیٹھ کا نام ہے!', 'Is par to, Seth ka naam hai!'],
  ], ['ڈائری میں کیا لکھا ہے؟', 'Diary mein kya likha hai?']],
  6: ['Seth ki Diary', 'Diary khul gayi 📖 Seth ke sath kya hona chahiye?', [
    ['ghar', 'chotu', 'بابا، اس میں سب کے نام ہیں!', 'Baba, is mein sab ke naam hain!'],
    ['ghar', 'sheru', 'ہر ڈرائیور۔ ہر کٹوتی۔ ہر جھوٹ۔', 'Har driver. Har katauti. Har jhoot.'],
    ['barish', 'billo', 'استاد، یہ سب کو بتانا ہو گا۔', 'Ustaad, yeh sab ko batana hoga.'],
    ['barish', 'sheru', 'کل صبح، سب کو بتاؤں گا۔', 'Kal subah, sab ko bataunga.'],
    ['daftar', 'seth', 'ڈائری واپس دو، شیرو۔ جو مانگو، ملے گا۔', 'Diary wapas do, Sheru. Jo mango, milega.'],
    ['daftar', 'sheru', 'مجھے صرف سچ چاہیے، سیٹھ۔', 'Mujhe sirf sach chahiye, Seth.'],
    ['seth_ghussa', 'seth', 'تو پہلے بلو سے پوچھو، وہ اصل میں کون ہے!', 'To pehle Billo se poocho, woh asal mein kaun hai!'],
  ], ['بلو اصل میں کون ہے؟', 'Billo asal mein kaun hai?']],
  7: ['Ustaad', 'Ek saal ki mehnat, aur phir yeh din 🦁 Lekin Billo ka raaz?', [
    ['daftar', 'sheru', 'آج سب ڈرائیور میرے ساتھ ہیں، سیٹھ۔', 'Aaj sab driver mere sath hain, Seth.'],
    ['daftar', 'seth', 'تم سب واپس آؤ گے! سب!', 'Tum sab wapas aao ge! Sab!'],
    ['sawariyan', 'narrator', 'کوئی واپس نہیں گیا۔ ایک سال، دن رات محنت۔', 'Koi wapas nahi gaya. Ek saal, din raat mehnat.'],
    ['ghar', 'chotu', 'بابا، باہر وہ نئی گاڑی کس کی ہے؟', 'Baba, bahar woh nayi gaari kis ki hai?'],
    ['ghar', 'sheru', 'ہماری، بیٹا۔ اب ہماری۔', 'Hamari, beta. Ab hamari.'],
    ['nayi_gaari', 'sheru', 'دیر لگی۔ لیکن چابی، اب میری ہے۔', 'Der lagi. Lekin chabi, ab meri hai.'],
    ['seth_raat', 'seth', 'مبارک ہو، شیرو۔ بلو نے تمہیں سچ بتایا؟', 'Mubarak ho, Sheru. Billo ne tumhein sach bataya?'],
  ], ['بلو کیا چھپا رہی ہے؟', 'Billo kya chhupa rahi hai?']],
  8: ['Billo ka Raaz', 'Billo ka sach 🐱 Aap hote to bharosa karte?', [
    ['barish', 'sheru', 'بلو، سچ بتاؤ۔ تم کون ہو؟', 'Billo, sach batao. Tum kaun ho?'],
    ['barish', 'billo', 'میں سیٹھ کا حساب لکھتی تھی، استاد۔', 'Main Seth ka hisaab likhti thi, Ustaad.'],
    ['barish', 'sheru', 'تم؟ سیٹھ کے ساتھ؟', 'Tum? Seth ke sath?'],
    ['billo', 'billo', 'جب کٹوتی دیکھی، سب چھوڑ دیا۔ اسی لیے اس رات آپ کے پاس آئی۔', 'Jab katauti dekhi, sab chhor diya. Isi liye us raat aap ke paas aayi.'],
    ['purani_gaari', 'sheru', 'بھروسہ کروں، یا نہیں؟', 'Bharosa karun, ya nahi?'],
    ['phone', 'narrator', 'رات کے دو بجے، فون بجا۔', 'Raat ke 2 baje, phone baja.'],
    ['phone', 'sheru', 'کیا؟ ڈائری، صرف آدھی ہے؟', 'Kya? Diary, sirf aadhi hai?'],
  ], ['فون پر کون تھا؟', 'Phone par kaun tha?']],
};
/** The hand-written part as the model would have sent it, or null once the model has to carry on. Pure. */
export function sheruPart(part: number): unknown {
  const p = SHERU_PARTS[part];
  if (!p) return null;
  const [title, caption, lines, [say, show]] = p;
  return { name: title, caption, title, cta: show, cta2: 'Comment karo', lines: lines.map(([place, who, u, r]) => ({ place, who, say: u, show: r })), tease: { say, show } };
}
/** Said for the part number; past the list it is simply "the next part". */
const PART_WORDS = ['', 'ون', 'ٹو', 'تھری', 'فور', 'فائیو', 'سکس', 'سیون', 'ایٹ', 'نائن', 'ٹین', 'الیون', 'ٹویلو'];
/** Where the owner's hand-made parts 1 and 2 left off, 25 Dec 2026. */
export const SHERU_START = { part: 2, ending: 'Seth on the phone: "That car is mine. Tomorrow morning, the key comes back."' };
/** What the writer is told about the part it is writing. Pure. */
export function sheruBrief(part: number, before: string): string {
  return `This is PART ${part}. The last part ended: ${before}\nSeth lost his drivers and Sheru has his own car; Billo once did Seth's accounts. Carry the story on from there with a new problem, and end on a new cliffhanger.`;
}

const DAILY_LINES = [
  { say: 'روز کی رائیڈ سیو ہے۔ صبح آٹھ بجے جانا، شام پانچ بجے واپسی۔', show: 'Roz ki ride save hai. Subah 8 baje jana, shaam 5 baje wapsi.' },
  { say: 'ایک بار ٹائم بتا دیا۔ اب فون روز خود یاد دلاتا ہے۔', show: 'Ek baar time bata diya. Ab phone roz khud yaad dilata hai.' },
  { say: 'ایک ہی راستہ، ایک ہی ٹائم۔ روز کے وہی ساتھی۔', show: 'Ek hi raasta, ek hi time. Roz ke wohi saathi.' },
];
const PARTNER_LINES = [
  { say: 'ایپ میں ٹریول پارٹنر کھولو، اپنے راستے کا ساتھی چنو۔', show: 'App mein Travel Partner kholo, apne raaste ka saathi chuno.' },
  { say: 'ٹریول پارٹنر میں دیکھو، تمہارے راستے پر کون ہے۔', show: 'Travel Partner mein dekho, tumhare raaste par kaun hai.' },
];
const DRIVER_LINES: { say: string; show: string; board: ReelScript['dhaba'] }[] = [
  { say: 'ایپ میں دکھتا ہے، شام کو کس علاقے سے لوگ نکلتے ہیں۔', show: 'App mein dikhta hai, shaam ko kis area se log nikalte hain.', board: { title: 'Shaam ke raaste', rows: [['Blue Area', '16 log', 1], ['F-10', '12 log', 0.75], ['G-9', '8 log', 0.5]] } },
  { say: 'ایک ہی راستے کی چار سواریاں۔ ایک چکر، گاڑی فل۔', show: 'Ek hi raaste ki 4 sawariyan. Ek chakkar, gaari full.', board: { title: 'Ek chakkar', rows: [['Pehle', '1 seat', 0.25], ['Phir', '3 seat', 0.75], ['Ab', '4 seat', 1]] } },
  { say: 'ایپ میں کمیشن زیرو ہے۔ کرایہ پورا استاد کا۔', show: 'App mein commission zero hai. Kiraya poora Ustaad ka.', board: { title: 'Commission', rows: [['Kiraya', 'poora', 1], ['Ustaad ka', 'poora', 1], ['Commission', '0%', 0]] } },
];

const dayNumber = (date: string) => Math.floor(Date.parse(date) / 86_400_000);
const TAGS = '#VelocityRides #Islamabad #Rawalpindi';

/** The fare game needs no model at all: another route and fare each day. Pure. */
export function guessReel(date: string): ReelScript {
  const day = dayNumber(date);
  const route = REEL_ROUTES[day % REEL_ROUTES.length];
  const base = GUESS_BASES[day % GUESS_BASES.length];
  const [from, to] = route.split(' > ');
  const [, two, three, four] = reelFares(base);
  const near = [four - 40, four, four + 40];
  const turn = day % 3;
  const line = (...w: [string, string][]) => ({ v: 'N' as const, w });
  return {
    who: 'customer',
    show: 'guess',
    name: `${label(from)} se ${label(to)}`,
    caption: `Akelay Rs ${base}. 4 log hon to har ek ka kitna? 🤔\nA, B ya C comment karo. Sahi jawab raat ko pin hoga.\n\n${TAGS} #GuessKaro`,
    cta: ['A, B ya C? Comment karo', 'Jawab raat ko pin hoga'],
    title: ['Kiraya Guess Karo', `${label(from)} se ${label(to)}`],
    guess: { route, base, choices: [...near.slice(turn), ...near.slice(0, turn)].map(String) },
    lines: [
      line([`${PLACE[from]} سے،`, `${label(from)} se`], [`${PLACE[to]}۔`, `!${label(to)}`]),
      line(['اکیلے،', 'Akelay'], [`${URDU[base]}۔`, `~Rs ${base}`]),
      line(['دو لوگ،', '2 log'], [`${URDU[two]}۔`, `!Rs ${two}`]),
      line(['تین لوگ،', '3 log'], [`${URDU[three]}۔`, `!Rs ${three}`]),
      line(['تو چار لوگ؟', 'To 4 log?'], ['کتنا ہو گا؟', '!Kitna hoga?']),
      line(['تین۔', '3'], ['دو۔', '2'], ['ایک۔', '1']),
      line(['جواب کمنٹ میں لکھو۔ صحیح جواب رات کو پن ہو گا۔', 'Comment karo']),
    ],
  };
}

/** Other fare games for the slots of shows that would not come right. Never today's route, tomorrow's reel or each other. */
export const spareReels = (date: string, missing: number): ReelScript[] =>
  // shortcut: two at most, since a day of nothing but fare games is worse than a short one.
  [19, 22].slice(0, missing).map((days) => guessReel(new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)));

const SWIPE_HOOKS = [
  { say: 'روز اکیلے سفر کرتے ہو؟', show: 'Roz akelay safar karte ho?', title: 'Tumhare raaste par kaun?' },
  { say: 'کل صبح تمہارے راستے پر کون ہے؟', show: 'Kal subah tumhare raaste par kaun hai?', title: 'Kal subah kaun sath?' },
  { say: 'راستہ وہی، وقت وہی، پھر بھی اکیلے؟', show: 'Raasta wohi, waqt wohi, phir bhi akelay?', title: 'Phir bhi akelay?' },
];
/** Matched men with men and women with women: a first ride with a stranger should look easy to say yes to. */
const SWIPE_NAMES = [['Ali', 'Hamza'], ['Ayesha', 'Hira'], ['Bilal', 'Usman'], ['Sana', 'Maham'], ['Fahad', 'Zain']];
const SWIPE_TIMES = ['8:00 AM', '8:30 AM', '7:30 AM', '9:00 AM'];

/** The travel partner cards: another hook, route, time and pair of names each day. Pure. */
export function swipeReel(date: string): ReelScript {
  const day = dayNumber(date);
  const pick = <T>(list: readonly T[], shift = 0) => list[(day + shift) % list.length];
  const hook = pick(SWIPE_HOOKS);
  const [no, yes] = pick(SWIPE_NAMES);
  // A morning trip starts at home, and is never the route the fare game has that day.
  const game = pick(REEL_ROUTES);
  const mornings = REEL_ROUTES.filter((r) => r !== game && !/^(Bahria|Blue)/.test(r));
  const route = pick(mornings);
  const other = pick(mornings, 2);
  const N = (say: string, show: string) => ({ v: 'N' as const, w: words(say, show) });
  return {
    who: 'customer',
    show: 'swipe',
    name: 'Travel Partner',
    caption: `${hook.show} 👀\nUs dost ko bhejo jo roz akela jata hai. Tumhara raasta kaunsa hai? Comment karo.\n\n${TAGS} #TravelPartner`,
    cta: ['Us dost ko bhejo', 'Jo roz akela jata hai'],
    title: [hook.title, 'Travel Partner'],
    swipe: { route, time: pick(SWIPE_TIMES), no: { name: no, route: placeNames(other), time: pick(SWIPE_TIMES, 2) }, yes },
    lines: [
      N(hook.say, hook.show),
      N('ٹریول پارٹنر کھولو، اور دیکھو۔', 'Travel Partner kholo, aur dekho.'),
      N('اس کا راستہ الگ ہے؟ آگے بڑھو۔', 'Is ka raasta alag hai? Aage barho.'),
      N('راستہ بھی وہی، وقت بھی وہی؟ رائٹ سوائپ!', 'Raasta bhi wohi, waqt bhi wohi? Right swipe!'),
      N('دونوں نے ہاں کی؟ سفر کا ساتھی مل گیا۔', 'Dono ne haan ki? Safar ka saathi mil gaya.'),
      N('اس دوست کو بھیجو، جو روز اکیلا جاتا ہے۔', 'Us dost ko bhejo'),
    ],
  };
}

const plainName = (name: string) => name.replace(/[^\w ,'-]/g, '').trim().slice(0, 60);
const THEIR_VOICE = { man: 'A', boy: 'C', 'older man': 'O', mother: 'U', 'young woman': 'G' } as const;

/** The model's words, set into the file the machine reads. Pure. */
export function buildReel(show: WrittenShow, raw: unknown, date: string, part = SHERU_START.part + 1): { reel: ReelScript | null; problems: string[] } {
  const wrong = (e: z.ZodError) => ({ reel: null, problems: e.issues.slice(0, 8).map((i) => `${i.path.join('.') || 'answer'}: ${i.message}`) });
  const pairs = (list: { say: string; show: string }[]) => list.map((p) => [p.say, p.show] as [string, string]);
  const day = dayNumber(date);
  type Spoken = { say: string; show: string };
  const talk = (v: string, l: Spoken) => ({ v, w: words(l.say, l.show) });
  const close = (v: string, d: { question: string; cta: string }) => ({ v, w: [[d.question, d.cta]] });
  const base = (d: { name: string; caption: string; cta: string; cta2: string }, who: 'customer' | 'driver', tag: string) => ({
    who,
    show,
    name: plainName(d.name),
    caption: `${d.caption}\n\n${TAGS} ${tag}`,
    cta: [d.cta, d.cta2],
  });
  let reel: unknown;
  if (show === 'chat') {
    const parsed = chatDraft.safeParse(raw);
    if (!parsed.success) return wrong(parsed.error);
    const d = parsed.data;
    let minute = 9 * 60 + 4 + (day % 50);
    reel = {
      ...base(d, 'customer', '#DesiMemes'),
      chat: {
        name: d.contact,
        emoji: d.emoji,
        intro: [d.intro1, d.intro2],
        sticker: d.punch,
        msgs: d.messages.map((m) => {
          minute += m.gap ? gapMinutes(m.gap) : 1;
          const time = `${((Math.floor(minute / 60) + 11) % 12) + 1}:${String(minute % 60).padStart(2, '0')}`;
          return { me: m.from === 'me', text: m.text, time, ...(m.gap ? { gap: m.gap } : {}) };
        }),
      },
      lines: [
        { v: 'N', w: [[d.opening, d.intro1]] },
        ...d.messages.map((m) => ({ v: m.from === 'me' ? 'B' : THEIR_VOICE[d.voice], w: [[m.say, m.text.slice(0, 60)]] })),
        { v: 'N', w: [[d.closing, d.cta]] },
      ],
    };
  } else if (show === 'news') {
    const parsed = newsDraft.safeParse(raw);
    if (!parsed.success) return wrong(parsed.error);
    const d = parsed.data;
    reel = {
      ...base(d, 'customer', '#OfficeLife'),
      title: ['Velocity News', 'Farzi khabar'],
      news: { icons: [d.icon1 || '🚗 ❓', d.icon2 || '🚗 👥', '⏰ 🔁', d.icon3 || '😂'], ticker: d.ticker.slice(0, 3) },
      lines: [talk('P', d.headline), talk('P', d.detail), talk('P', DAILY_LINES[day % 3]), talk('P', d.punch), close('P', d)],
    };
  } else if (show === 'league') {
    const parsed = leagueDraft.safeParse(raw);
    if (!parsed.success) return wrong(parsed.error);
    const d = parsed.data;
    const fare = GUESS_BASES[(day + 2) % GUESS_BASES.length];
    const fares = reelFares(fare);
    const paid = (l: Spoken, i: number, sign = '!') => ({ v: 'Y', w: [...words(l.say, l.show), [`${URDU[fares[i]]}!`, `${sign}Rs ${fares[i]}!`]] });
    reel = {
      ...base(d, 'customer', '#UniLife'),
      title: ['SEMESTER LEAGUE', d.title2],
      league: { base: fare },
      lines: [paid(d.first, 0, '~'), paid(d.second, 1), paid(d.third, 2), talk('Y', d.late), paid(d.win, 3), close('Y', d)],
    };
  } else if (show === 'truck') {
    const parsed = truckDraft.safeParse(raw);
    if (!parsed.success) return wrong(parsed.error);
    const d = parsed.data;
    const half = (l: Spoken): [string, string] => [l.say, l.show];
    reel = {
      ...base(d, 'customer', '#TruckArt'),
      title: ['Truck ke Peeche', 'Aaj ka sher'],
      lines: [
        { v: 'O', w: [half(d.line1), half(d.line2)] },
        { v: 'O', w: [half(d.line3), half(d.line4)] },
        { v: 'B', w: [['واہ واہ! واہ واہ!', 'Wah wah!']] },
        close('N', d),
      ],
    };
  } else if (show === 'story') {
    const parsed = storyDraft.safeParse(raw);
    if (!parsed.success) return wrong(parsed.error);
    const d = parsed.data;
    const women = day % 2 === 0;
    reel = {
      ...base(d, 'customer', '#TravelPartner'),
      title: [women ? 'Ajnabi se Saheli' : 'Ajnabi se Yaar', d.title2],
      story: { cast: women ? 'women' : 'men', bubble: d.bubble.show },
      lines: [talk('N', d.day1), talk('N', d.day3), talk(women ? 'G' : 'C', d.bubble), talk('N', d.day10), talk('N', PARTNER_LINES[day % 2]), close('N', d)],
    };
  } else if (show === 'dhaba') {
    const parsed = dhabaDraft.safeParse(raw);
    if (!parsed.success) return wrong(parsed.error);
    const d = parsed.data;
    const fact = DRIVER_LINES[day % 3];
    reel = {
      ...base(d, 'driver', '#DriverLife'),
      title: ['Dhaba Gupshup', d.title2],
      dhaba: fact.board,
      lines: [talk('B', d.ask), talk('O', d.complain), talk('B', d.boast), talk('O', d.how), talk('B', fact), talk('O', d.punch), close('N', d)],
    };
  } else if (show === 'sheru') {
    const parsed = sheruDraft.safeParse(raw);
    if (!parsed.success) return wrong(parsed.error);
    const d = parsed.data;
    // A wrong picture is put right here, staying in the last one if it can: it is not worth another call to the model.
    const places: (keyof typeof SHERU_PLACES)[] = [];
    for (const l of d.lines) {
      const fits = (p: string | undefined) => PLACES.some((x) => x === p) && (l.who === 'narrator' || (SHERU_PLACES[p as (typeof PLACES)[number]] as readonly string[]).includes(l.who));
      places.push([l.place, places[places.length - 1], ...PLACES].find(fits) as (typeof PLACES)[number]);
    }
    const next = part + 1;
    reel = {
      ...base(d, 'driver', '#SheruUstaad #PakistaniKahani'),
      name: `Sheru Ustaad Part ${part}`,
      caption: `${d.caption}\nPart ${next} ke liye follow kar lo!\n\n${TAGS} #SheruUstaad #PakistaniKahani`,
      title: ['SHERU USTAAD', d.title],
      sheru: { part, tease: d.tease.show, places },
      lines: [
        ...d.lines.map((l) => talk(SHERU_VOICE[l.who], l)),
        { v: 'N', w: [[d.tease.say, d.tease.show], [PART_WORDS[next] ? `پارٹ ${PART_WORDS[next]} کے لیے، فالو کر لو۔` : 'اگلے پارٹ کے لیے، فالو کر لو۔', `Part ${next} ke liye follow`]] },
      ],
    };
  } else {
    const parsed = hisaabDraft.safeParse(raw);
    if (!parsed.success) return wrong(parsed.error);
    const d = parsed.data;
    const [riders, each] = SUMS[day % SUMS.length];
    const total = riders * each;
    const line = (w: [string, string][]) => ({ v: 'A', w });
    reel = {
      ...base(d, 'driver', '#DriverLife'),
      title: [d.title1, d.title2],
      hisaab: [
        { text: `${riders} sawari`, line: 1, at: 0.1, color: 'blue' },
        { text: `${each} x ${riders}`, line: 2, at: 0.2, color: 'blue' },
        { text: `= ${total}`, line: 3, at: 0.3, color: 'red', big: true, circle: true },
        { text: 'Petrol ek baar', line: 4, at: 0.3, color: 'green' },
      ],
      lines: [
        line(pairs(d.hook)),
        line([[`${COUNT[riders]} سواریاں،`, `${riders} sawariyan`], ['ایک ہی راستہ۔', '!Ek hi raasta']]),
        line([['ہر ایک کا کرایہ،', 'Har ek ka kiraya'], [`${URDU[each]}۔`, `!Rs ${each}`]]),
        line([['کل', 'Kul'], [`${URDU[total]}۔`, `!Rs ${total}`]]),
        line(pairs(d.point)),
        line([[d.question, d.cta]]),
      ],
    };
  }
  const problems = reelProblems(reel, show);
  return problems.length ? { reel: null, problems } : { reel: reelSchema.parse(reel), problems };
}
