/**
 * What Vexa says without the model: her few fixed lines, and the free talk with somebody who has no plan yet. That talk
 * costs nothing, and what they say in it goes to none of our servers: she listens for a few words and answers with what is
 * written here. No browser in it, so `node --test` can check it.
 */

/** `roman` is Urdu as the screen shows it; `hi` and `ur` are the same words for the voice that reads those letters. */
export const LINES = {
  tongue: {
    en: 'Which language should I speak with you? Press one, or say it.',
    roman: 'Main aap se kis zuban mein baat karun? Button dabayein, ya bol dein.',
    hi: 'मैं आपसे किस ज़ुबान में बात करूँ? बटन दबाएँ, या बोल दें।',
    ur: 'میں آپ سے کس زبان میں بات کروں؟ بٹن دبائیں، یا بول دیں۔',
  },
  now: { en: 'All right, English from now on.', roman: 'Theek hai, ab se Urdu.', hi: 'ठीक है, अब से उर्दू।', ur: 'ٹھیک ہے، اب سے اردو۔' },
  start: { en: 'Shall I start?', roman: 'Shuru karun?', hi: 'शुरू करूँ?', ur: 'شروع کروں؟' },
  ask: { en: 'Shall I go ahead?', roman: 'Kar doon?', hi: 'कर दूँ?', ur: 'کر دوں؟' },
  stuck: {
    en: 'I am stuck on this page. Tell me another way to do it.',
    roman: 'Main is page par atak gayi hun. Kisi aur tareeqe se batayein.',
    hi: 'मैं इस पेज पर अटक गई हूँ। किसी और तरीक़े से बताएँ।',
    ur: 'میں اس پیج پر اٹک گئی ہوں۔ کسی اور طریقے سے بتائیں۔',
  },
  unsaved: {
    en: 'It is written on the page, but it is not saved yet. Look at it, and press the save button there, or tell me to.',
    roman: 'Page par sab likh diya hai, lekin abhi save nahi hua. Dekh lein, aur wahan save ka button daba dein, ya mujhe keh dein.',
    hi: 'पेज पर सब लिख दिया है, लेकिन अभी सेव नहीं हुआ। देख लें, और वहाँ सेव का बटन दबा दें, या मुझे कह दें।',
    ur: 'پیج پر سب لکھ دیا ہے، لیکن ابھی سیو نہیں ہوا۔ دیکھ لیں، اور وہاں سیو کا بٹن دبا دیں، یا مجھے کہہ دیں۔',
  },
  limit: {
    en: 'This is more than I have left for you in these five hours. With credits I go on right now, from where I stopped.',
    roman: 'In paanch ghanton mein itna kaam ab baqi nahi. Credits le lein, to jahan ruki hun wahin se abhi aage barhti hun.',
    hi: 'इन पाँच घंटों में इतना काम अब बाक़ी नहीं। क्रेडिट ले लें, तो जहाँ रुकी हूँ वहीं से अभी आगे बढ़ती हूँ।',
    ur: 'ان پانچ گھنٹوں میں اتنا کام اب باقی نہیں۔ کریڈٹ لے لیں، تو جہاں رکی ہوں وہیں سے ابھی آگے بڑھتی ہوں۔',
  },
  greet: {
    en: 'Hello, I am Vexa. What can I do for you? Tell me about your business, or the work you want me to do.',
    roman: 'Assalam o alaikum, main Vexa hun. Main aap ke liye kya kar sakti hun? Apne karobar ke baare mein batayein, ya jo kaam mujh se karwana ho woh batayein.',
    hi: 'अस्सलाम अलैकुम, मैं वेक्सा हूँ। मैं आपके लिए क्या कर सकती हूँ? अपने कारोबार के बारे में बताएँ, या जो काम मुझसे करवाना हो वो बताएँ।',
    ur: 'السلام علیکم، میں ویکسا ہوں۔ میں آپ کے لیے کیا کر سکتی ہوں؟ اپنے کاروبار کے بارے میں بتائیں، یا جو کام مجھ سے کروانا ہو وہ بتائیں۔',
  },
  more: {
    en: 'I am listening. What is your business, and what should I take over for you?',
    roman: 'Ji, main sun rahi hun. Aap ka karobar kya hai, aur kaunsa kaam main sambhaal lun?',
    hi: 'जी, मैं सुन रही हूँ। आपका कारोबार क्या है, और कौन सा काम मैं सँभाल लूँ?',
    ur: 'جی، میں سن رہی ہوں۔ آپ کا کاروبار کیا ہے، اور کون سا کام میں سنبھال لوں؟',
  },
  noted: {
    en: 'Good, I have noted that. With your plan it is the first thing I start on.',
    roman: 'Theek hai, yeh maine likh liya. Plan chalte hi sab se pehle isi par kaam shuru karti hun.',
    hi: 'ठीक है, ये मैंने लिख लिया। प्लान चलते ही सबसे पहले इसी पर काम शुरू करती हूँ।',
    ur: 'ٹھیک ہے، یہ میں نے لکھ لیا۔ پلان چلتے ہی سب سے پہلے اسی پر کام شروع کرتی ہوں۔',
  },
  later: {
    en: 'I can look into that once your plan runs.',
    roman: 'Yeh main aap ka plan chalne ke baad dekh sakti hun.',
    hi: 'ये मैं आपका प्लान चलने के बाद देख सकती हूँ।',
    ur: 'یہ میں آپ کا پلان چلنے کے بعد دیکھ سکتی ہوں۔',
  },
  choose: {
    en: 'To go on, choose a plan. Then I start work at once.',
    roman: 'Aage barhne ke liye ek plan le lein, phir main foran kaam shuru karti hun.',
    hi: 'आगे बढ़ने के लिए एक प्लान ले लें, फिर मैं फ़ौरन काम शुरू करती हूँ।',
    ur: 'آگے بڑھنے کے لیے ایک پلان لے لیں، پھر میں فوراً کام شروع کرتی ہوں۔',
  },
  paid: {
    en: 'Thank you, your plan is running. If our page asks about your business, answer it there, so that I know what I work for.',
    roman: 'Shukriya, aap ka plan chal para hai. Hamara page aap ke karobar ke baare mein poochay to wahan jawab de dein, taake mujhe pata ho ke kis ke liye kaam karna hai.',
    hi: 'शुक्रिया, आपका प्लान चल पड़ा है। हमारा पेज आपके कारोबार के बारे में पूछे तो वहाँ जवाब दे दें, ताकि मुझे पता हो कि किसके लिए काम करना है।',
    ur: 'شکریہ، آپ کا پلان چل پڑا ہے۔ ہمارا پیج آپ کے کاروبار کے بارے میں پوچھے تو وہاں جواب دے دیں، تاکہ مجھے پتہ ہو کہ کس کے لیے کام کرنا ہے۔',
  },
  begin: {
    en: 'Shall I start with what you told me before?',
    roman: 'Jo aap ne pehle bataya tha, us se shuru karun?',
    hi: 'जो आपने पहले बताया था, उससे शुरू करूँ?',
    ur: 'جو آپ نے پہلے بتایا تھا، اس سے شروع کروں؟',
  },
  first: { en: 'What should I do first?', roman: 'Sab se pehle kya karun?', hi: 'सबसे पहले क्या करूँ?', ur: 'سب سے پہلے کیا کروں؟' },
};

/** Who she is and all she does: told once, right after they chose her language. A question comes after it. */
export const INTRO = [
  {
    en: 'Hello, I am Vexa, your assistant. You tell me what you need, and I do it, here in your browser. Cut in whenever you like.',
    roman: 'Assalam o alaikum, main Vexa hun, aap ki assistant. Kaam aap batayein, aap ke browser mein karungi main. Beech mein jab chahein tok dein.',
    hi: 'अस्सलाम अलैकुम, मैं वेक्सा हूँ, आपकी असिस्टेंट। काम आप बताएँ, आपके ब्राउज़र में करूँगी मैं। बीच में जब चाहें टोक दें।',
    ur: 'السلام علیکم، میں ویکسا ہوں، آپ کی اسسٹنٹ۔ کام آپ بتائیں، آپ کے براؤزر میں کروں گی میں۔ بیچ میں جب چاہیں ٹوک دیں۔',
  },
  {
    en: 'Your shop: I go through the orders, take new ones, and see to stock, prices and refunds.',
    roman: 'Aap ki dukaan: orders dekhti hun, naye orders leti hun, aur stock, qeemat aur refund sambhaalti hun.',
    hi: 'आपकी दुकान: ऑर्डर देखती हूँ, नए ऑर्डर लेती हूँ, और स्टॉक, क़ीमत और रिफ़ंड सँभालती हूँ।',
    ur: 'آپ کی دکان: آرڈر دیکھتی ہوں، نئے آرڈر لیتی ہوں، اور اسٹاک، قیمت اور ریفنڈ سنبھالتی ہوں۔',
  },
  {
    en: 'Your customers: I answer their comments and emails, and their WhatsApp when you have it open. I find new buyers, too.',
    roman: 'Aap ke customers: un ke comments aur emails ka jawab deti hun, aur WhatsApp khula ho to wahan bhi. Naye khareedar bhi dhoondti hun.',
    hi: 'आपके कस्टमर: उनके कमेंट और ईमेल का जवाब देती हूँ, और वॉट्सऐप खुला हो तो वहाँ भी। नए ख़रीदार भी ढूँढती हूँ।',
    ur: 'آپ کے کسٹمر: ان کے کمنٹ اور ای میل کا جواب دیتی ہوں، اور واٹس ایپ کھلا ہو تو وہاں بھی۔ نئے خریدار بھی ڈھونڈتی ہوں۔',
  },
  {
    en: 'Your social media and ads: I make and post the reels, stories and posts, look at your rivals, and run your campaigns inside your daily limit.',
    roman: 'Aap ka social media aur ads: reels, stories aur posts banati aur lagati hun, muqable walon ko dekhti hun, aur rozana ki hadd ke andar campaigns chalati hun.',
    hi: 'आपका सोशल मीडिया और ऐड्स: रील, स्टोरी और पोस्ट बनाती और लगाती हूँ, मुक़ाबले वालों को देखती हूँ, और रोज़ की हद के अंदर कैंपेन चलाती हूँ।',
    ur: 'آپ کا سوشل میڈیا اور ایڈز: ریل، اسٹوری اور پوسٹ بناتی اور لگاتی ہوں، مقابلے والوں کو دیکھتی ہوں، اور روزانہ کی حد کے اندر کیمپین چلاتی ہوں۔',
  },
  {
    en: 'And any other work in the browser: I open websites, search, fill in forms, and learn from a video you show me.',
    roman: 'Aur browser ka koi bhi kaam: websites kholti hun, cheezein dhoondti hun, form bharti hun, aur aap ki dikhayi hui video se seekhti hun.',
    hi: 'और ब्राउज़र का कोई भी काम: वेबसाइट खोलती हूँ, चीज़ें ढूँढती हूँ, फ़ॉर्म भरती हूँ, और आपकी दिखाई हुई वीडियो से सीखती हूँ।',
    ur: 'اور براؤزر کا کوئی بھی کام: ویب سائٹ کھولتی ہوں، چیزیں ڈھونڈتی ہوں، فارم بھرتی ہوں، اور آپ کی دکھائی ہوئی ویڈیو سے سیکھتی ہوں۔',
  },
  {
    en: 'Before I start I tell you what I understood, and nothing goes out or costs money without your yes.',
    roman: 'Shuru karne se pehle batati hun ke main kya samjhi, aur aap ki haan ke baghair na kuch bhejti hun na paisa lagta hai.',
    hi: 'शुरू करने से पहले बताती हूँ कि मैं क्या समझी, और आपकी हाँ के बग़ैर न कुछ भेजती हूँ न पैसा लगता है।',
    ur: 'شروع کرنے سے پہلے بتاتی ہوں کہ میں کیا سمجھی، اور آپ کی ہاں کے بغیر نہ کچھ بھیجتی ہوں نہ پیسہ لگتا ہے۔',
  },
];

/** What the whole team does, in the order she tells it, and the words that name it. Her promises are the ones of the plan (`STUDIO_PLANS`). */
const WORK = [
  {
    is: /\b(posts?|posting|reels?|content|social|facebook|fb|insta\w*|tik ?tok|you ?tube|videos?|stor(y|ies)|followers?|page)\b|پوسٹ|ریل|سوشل|فیس ?بک|انسٹا|ٹک ?ٹاک|یو ?ٹیوب|ویڈیو|کونٹینٹ|فالوور/,
    en: 'Your whole social media: I plan the month, make the posts, reels and stories, and post every day.',
    roman: 'Aap ka poora social media: mahine ka plan banati hun, posts, reels aur stories tayyar karti hun, aur roz post karti hun.',
    hi: 'आपका पूरा सोशल मीडिया: महीने का प्लान बनाती हूँ, पोस्ट, रील और स्टोरी तैयार करती हूँ, और रोज़ पोस्ट करती हूँ।',
    ur: 'آپ کا پورا سوشل میڈیا: مہینے کا پلان بناتی ہوں، پوسٹ، ریل اور اسٹوری تیار کرتی ہوں، اور روز پوسٹ کرتی ہوں۔',
  },
  {
    is: /\b(product ?hunt\w*|what to sell|winning products?|suppliers?|whole ?sale\w*|sourcing|kya (bech|sell)\w*)\b|\b(products?|cheez\w*)\b.{0,20}\b(dho?u?nd\w*|find|search|talash)|\b(find|search|dho?u?nd\w*)\b.{0,20}\bproducts?\b|پروڈکٹ ?ہنٹ|پراڈکٹ ?ہنٹ|سپلائر|ہول ?سیل|کیا بیچ/,
    en: 'Product hunt: I look for things that sell, what they cost, and who supplies them.',
    roman: 'Product hunt: main dhoondti hun ke kaunsi cheezein bikti hain, kitne ki parti hain, aur kahan se milti hain.',
    hi: 'प्रोडक्ट हंट: मैं ढूँढती हूँ कि कौन सी चीज़ें बिकती हैं, कितने की पड़ती हैं, और कहाँ से मिलती हैं।',
    ur: 'پروڈکٹ ہنٹ: میں ڈھونڈتی ہوں کہ کون سی چیزیں بکتی ہیں، کتنے کی پڑتی ہیں، اور کہاں سے ملتی ہیں۔',
  },
  {
    is: /\b(ads?|adverts?|advertis\w*|campaigns?|boost\w*|marketing|ishte?ha+r\w*)\b|اشتہار|ایڈ|کیمپین|کمپین|مارکیٹنگ/,
    en: 'Ads and campaigns: I plan and design them, and run them inside the daily limit you set.',
    roman: 'Ads aur campaigns: main unhein plan aur design karti hun, aur aap ki muqarrar ki hui rozana ki hadd ke andar chalati hun.',
    hi: 'ऐड्स और कैंपेन: मैं उन्हें प्लान और डिज़ाइन करती हूँ, और आपकी मुक़र्रर की हुई रोज़ की हद के अंदर चलाती हूँ।',
    ur: 'ایڈز اور کیمپین: میں انہیں پلان اور ڈیزائن کرتی ہوں، اور آپ کی مقرر کی ہوئی روزانہ کی حد کے اندر چلاتی ہوں۔',
  },
  {
    is: /\b(comments?|repl(y|ies)|inbox|messages?|whats ?app|jawa+b|jwab)\b|کمنٹ|تبصر|جواب|میسج|پیغام|واٹس ?ایپ/,
    en: 'The comments on your posts, and your WhatsApp when you have it open: I answer them.',
    roman: 'Aap ki posts par aane wale comments, aur WhatsApp khula ho to wahan ke messages: un ke jawab main deti hun.',
    hi: 'आपकी पोस्ट पर आने वाले कमेंट, और वॉट्सऐप खुला हो तो वहाँ के मैसेज: उनके जवाब मैं देती हूँ।',
    ur: 'آپ کی پوسٹ پر آنے والے کمنٹ، اور واٹس ایپ کھلا ہو تو وہاں کے میسج: ان کے جواب میں دیتی ہوں۔',
  },
  {
    is: /\b(stores?|shops?|shopify|daraz|orders?|woo\w*|web ?sites?|duka+n|inventory|stock)\b|اسٹور|سٹور|دکان|دراز|آرڈر|شاپی|ویب ?سائٹ/,
    en: 'Your online store: I open it in your browser, see to orders and products, take new orders, and tell you where something is wrong.',
    roman: 'Aap ka online store: aap ke browser mein khol kar orders aur products dekhti hun, naye orders leti hun, aur batati hun ke masla kahan hai.',
    hi: 'आपका ऑनलाइन स्टोर: आपके ब्राउज़र में खोलकर ऑर्डर और प्रोडक्ट देखती हूँ, नए ऑर्डर लेती हूँ, और बताती हूँ कि मसला कहाँ है।',
    ur: 'آپ کا آن لائن اسٹور: آپ کے براؤزر میں کھول کر آرڈر اور پروڈکٹ دیکھتی ہوں، نئے آرڈر لیتی ہوں، اور بتاتی ہوں کہ مسئلہ کہاں ہے۔',
  },
  {
    is: /\b(e-?mails?|newsletters?|leads?|sales)\b|ای ?میل|لیڈ|سیلز/,
    en: 'Emails: I find new buyers, write to them from your own mailbox and follow up.',
    roman: 'Emails: naye khareedar dhoondti hun, aap ke apne mailbox se unhein likhti hun, aur jawab na aaye to dobara poochti hun.',
    hi: 'ईमेल: नए ख़रीदार ढूँढती हूँ, आपके अपने मेलबॉक्स से उन्हें लिखती हूँ, और जवाब न आए तो दोबारा पूछती हूँ।',
    ur: 'ای میل: نئے خریدار ڈھونڈتی ہوں، آپ کے اپنے میل باکس سے انہیں لکھتی ہوں، اور جواب نہ آئے تو دوبارہ پوچھتی ہوں۔',
  },
  {
    is: /\b(research|competitors?|market|seo|audience|analy\w+|muqabl\w*)\b|ریسرچ|مقابل|تجزی/,
    en: 'Your market: I study your competitors, and test a campaign before you spend.',
    roman: 'Aap ki market: muqable walon ko parakhti hun, aur kharche se pehle campaign aazmati hun.',
    hi: 'आपकी मार्केट: मुक़ाबले वालों को परखती हूँ, और ख़र्चे से पहले कैंपेन आज़माती हूँ।',
    ur: 'آپ کی مارکیٹ: مقابلے والوں کو پرکھتی ہوں، اور خرچے سے پہلے کیمپین آزماتی ہوں۔',
  },
];
/** So many of them she tells at once: about half a minute, spoken. */
const AT_ONCE = 5;

const PRICE =
  /\b(price|prices|pricing|cost|costs|how much|charges?|fees?|free|muft|qeemat|kharcha|dollars?|rupees?|rupay|paisa|paise|paisay|kitn[aei] (ka|ki|ke|mein|me|lagen?ge|lagta))\b|قیمت|کتنے (کا|کی|کے|میں|لگ)|پیسے|فیس(?! ?بک)|مفت|فری|خرچ|ڈالر|چارجز/;
/** They ask about her, which is no work to begin with. */
const ABOUT_HER = /\b(what (can|do|will|could) you|who are you|kya (kya )?kar(ti| sakti)|kaun ho|kon ho)\b|کیا (کیا )?کر (سکتی|تی)|کون ہو/;
/** Words that say nothing of what they want. */
const SMALL = new Set(
  `hello hi hey hlo helo salam salaam assalam asalam aslam walaikum alaikum alaykum o vexa ji jee haan han yes ok okay theek hai kaisi ho how are you test testing suno
  سلام السلام و علیکم وعلیکم ہیلو ہائے ویکسا جی ہاں یس اوکے ٹھیک ہے کیسی ہو سنو`.split(/\s+/),
);

/** All that may stand beside the name of a language when it is chosen: "ab Urdu mein baat karo" is a choice, "Urdu mein post banao" is work. */
const BESIDE = new Set(
  `speak talk to me in please can you could we let's lets switch use language my is i i'm am like prefer want would the now ok okay yes ab aap ap tum mujh mujhe mujhse mjse se mein me main mai baat bat
  karo kro kar kr do karein kren karna krna karni bolo bolna bolein zuban zaban theek hai ji haan han meri pasand hun comfortable with only sirf vexa rakho rakhein chahiye
  میں مجھ مجھے سے بات کرو کریں کرنا کرنی کر دو بولو بولیں زبان اب آپ تم ٹھیک ہے جی ہاں میری پسند صرف ویکسا رکھو چاہیے`.split(/\s+/),
);
/**
 * The language they choose for her in so many words, or null. Once they have `chosen` one, "English" alone may as well be
 * their answer to "Which language should the post be in?", so then they have to say that they mean the talk.
 */
export function tongueIn(heard, chosen) {
  for (const said of [heard.en, heard.ur]) {
    if (chosen && !/speak|talk|baa?t|bol|language|zuban|zaban|comfortable|بات|بول|زبان/i.test(said)) continue;
    const left = (said.toLowerCase().match(/[\p{L}\p{M}\p{N}']+/gu) ?? []).filter((w) => !BESIDE.has(w));
    if (left.length !== 1) continue;
    if (/^(english|inglish|angre?zi|انگلش|انگریزی)$/.test(left[0])) return 'en';
    if (/^(urdu|اردو)$/.test(left[0])) return 'ur';
  }
  return null;
}

/** The plans come from our website, so a new price needs no new version of this extension. */
function prices(plans, day) {
  const from = Math.min(...plans.map(({ month }) => month));
  const { month } = plans.find(({ id }) => id === 'all') ?? plans.at(-1);
  return {
    en: `Plans start at $${from} for 30 days, and the whole team is $${month}.${day ? ` One day to try me costs $${day}.` : ''}`,
    roman: `Plan 30 din ke liye ${from} dollar se shuru hote hain, aur poori team ${month} dollar ki hai.${day ? ` Aazmane ke liye ek din ${day} dollar ka hai.` : ''}`,
    hi: `प्लान 30 दिन के लिए ${from} डॉलर से शुरू होते हैं, और पूरी टीम ${month} डॉलर की है।${day ? ` आज़माने के लिए एक दिन ${day} डॉलर का है।` : ''}`,
    ur: `پلان 30 دن کے لیے ${from} ڈالر سے شروع ہوتے ہیں، اور پوری ٹیم ${month} ڈالر کی ہے۔${day ? ` آزمانے کے لیے ایک دن ${day} ڈالر کا ہے۔` : ''}`,
  };
}

/**
 * Her side of the free talk, after she has told who she is: what she says to this. `told`: they have said what they want.
 * `sells`: now they should choose a plan. `keep`: it says what they want done, and she starts with it once they have paid.
 */
export function freeTalk(heard, { told = false, plans = [], day = 0 }) {
  const said = `${heard.en} ${heard.ur}`.toLowerCase();
  const count = (s) => (s.toLowerCase().match(/[\p{L}\p{M}\p{N}']+/gu) ?? []).filter((w) => !SMALL.has(w)).length;
  const words = Math.max(count(heard.en), count(heard.ur));
  if (!said.trim()) return { lines: [LINES.greet], told, sells: false, keep: false };

  const named = WORK.filter(({ is }) => is.test(said));
  const price = plans.length > 0 && PRICE.test(said);
  const about = ABOUT_HER.test(said);
  if (words < 3 && !named.length && !price && !about) return { lines: [LINES.more], told, sells: false, keep: false };

  const onlyPrice = price && !named.length;
  // Asked who she is she tells it again, all but the hello.
  const answer = onlyPrice ? [] : named.length ? named.slice(0, AT_ONCE) : about ? INTRO.slice(1) : [told ? LINES.later : LINES.noted];
  return {
    lines: [...answer, ...(price ? [prices(plans, day)] : []), LINES.choose],
    told: told || !(onlyPrice || about),
    sells: true,
    keep: words > 2 && !onlyPrice && !about && (!told || named.length > 0),
  };
}
