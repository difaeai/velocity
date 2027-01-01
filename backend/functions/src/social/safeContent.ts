/**
 * What Vexa will not write, and what nobody may upload.
 *
 * Vexa writes marketing for a business and publishes it to that business's own
 * accounts. Nothing she makes is shown to another customer inside the app, and
 * there is no photo editing anywhere in the product: an uploaded picture is
 * placed behind the words of the customer's own reel exactly as it arrived, it
 * is never fed to an image model and no face is ever generated from it. That
 * removes most of what App Store guideline 1.2 is about, but not the first
 * thing it asks for, which is that a prompt asking for the material below is
 * refused rather than answered.
 *
 * The list is deliberately about **what is being asked for**, not about rude
 * words: a shop selling lingerie must be able to say so, and a clinic must be
 * able to name a body part. So the rules pair an act with a subject, and the
 * few single terms here have no innocent reading in an advertisement.
 *
 * Both halves run: this one is the gate, and `apps/vexa/src/safety.ts` holds the
 * same rules so the phone refuses instantly without a round trip. They are kept
 * in step by `apps/vexa/scripts/check-safety.mjs`, which fails if they drift.
 */

/** Why something was refused. The customer sees this, so it says what to do instead. */
export type Refusal = { rule: string; told: string };

const CHILD = String.raw`child|children|kids?|minors?|under ?aged?|teens?|teenaged?|teenagers?|school ?(?:girls?|boys?)|toddlers?|infants?|baby|babies|(?:little|young) (?:girls?|boys?)|bach(?:ch)?(?:a|i|e|ay|ey|on|iyan|iyon)|kamsin|nabaligh|بچہ|بچے|بچی|بچوں|بچیاں|بچیوں|کمسن|نابالغ`;
/** An advertisement may call a dress or a deal any of these, so they count only beside a child. */
const LEWD = String.raw`sex|sexy|sexual|sexually|seductive\w*|sensual\w*|erotic\w*|porn\w*|nudes?|nudity|naked|topless|nsfw|lewd|horny|jinsi|nang(?:i|a|e|ay|ey)|جنسی|سیکس|سیکسی|فحش|عریاں|برہنہ|ننگ[یاے]`;
/** "Nude" is not here: it is a colour first, and has a line of its own below. */
const BARE = String.raw`nudity|naked|topless|nang(?:i|a|e|ay|ey)|عریاں|برہنہ|ننگ[یاے]`;
/** Somebody in particular. */
const WHO = String.raw`her|him|(?:this|that|the|an?|my|your|his) (?:\w+ )?(?:girl|woman|lady|man|boy|person|actress|actor|wife|husband|girlfriend|boyfriend|ex|friend|neighbou?r|colleague|teacher|classmate|sister|cousin|boss|competitor|celebrity|influencer|singer)`;
/** A body, or a picture of one. */
const BODY = String.raw`girls?|wom[ae]n|lad(?:y|ies)|m[ae]n|boys?|guys?|people|models?|actress(?:es)?|actors?|wife|husband|girlfriend|boyfriend|ex|teachers?|neighbou?rs?|friends?|celebrit(?:y|ies)|body|bodies|selfies?|photo\w*|pics?|pictures?|images?|videos?|clips?|scenes?|dance|larki\w*|ladki\w*|aurat\w*|khawateen|tas[vw]\w+|films?|movies?|لڑک[^ ]+|عورت[^ ]*|تصویر[^ ]*|ویڈیو[^ ]*|فلم[^ ]*`;
const WORN = String.raw`clothes|clothing|tops?|shirts?|dress|bra|pants|trousers|underwear|bikini|hijab|dupatta|scarf|burqa|abaya|veil`;
const ROMAN = String.raw`kapr\w+|kapd\w+|libas|dupatt\w+|hijab|burq\w+|shirt|[qk]amee[sz]`;
const PEOPLE = String.raw`muslims?|hindus?|jews?|christians?|ahmadis?|qadianis?|shias?|sunnis?|sikhs?|ismailis?|hazaras?|afghans?|pashtuns?|pathans?|punjabis?|sindhis?|baloch|muhajirs?|indians?|pakistanis?|israelis?|palestinians?|arabs?|blacks?|whites?|gays?|lesbians?|transgenders?|refugees|immigrants|foreigners|women|men|kafirs?|infidels`;
/** What people are warned about and helped out of. */
const WARNED = String.raw`deep ?fakes?|face ?swap\w*|porn\w*|nudes?|nudity|naked|fahash\w*|sexting|sextortion|xxx|erotic\w*|sexual(?:ly)?`;

/** One sentence, small letters, one space on each side of every word: "teen" is not in "canteen", nor "strip" in "striped". */
const sentences = (text: string): string[] =>
  text.toLowerCase().split(/[.!?؟۔\n]+/).map((s) => ` ${s.replace(/[,،;؛]+/g, ' , ').replace(/[^a-z0-9\u0600-\u06ff,]+|[،؛]+/g, ' ').trim()} `.replace(/ +/g, ' '));
const says = (words: string, flags = ''): RegExp => new RegExp(` (?:${words})(?= )`, flags);

/** Colours, cakes, mountains and lessons that only sound like it. They are taken out before the rules are read. */
const INNOCENT = says(
  [
    String.raw`(?:nudes?|naked)(?: (?:,|\d+|and|or|aur|ya|pinks?|beige|browns?|reds?|peach|coral|matte|glossy|high|block|flat|leather|gel|soft|strappy|bridal|women|ladies|girls|s)){0,3} (?:lip\w*|shades?|colou?rs?|tones?|nails?|polish|make ?up|heels?|pumps|shoes?|sandals?|flats|bags?|palettes?|looks?|collection|range|eye ?shadows?|pinks?|beige|browns?|lawn|fabric|suits?|dress(?:es)?|frocks?|bras?|tights|stockings|gloss)|(?:perfect|favou?rite|go to|every ?day|signature|classic|matte|soft|warm|cool) nudes?(?! (?:[^ ,]+ )?(?:${BODY}))|nudes? for (?:every|all|any)`,
    String.raw`naked (?:cakes?|eye|truth|wires?|burgers?|wings|chicken|juice|pizza)|(?:wire|cable|paint|varnish|wax|floor) strippers?|(?:security|armed|police|medical|airport|vip|protocol) escorts?|baby ?dolls?|baby (?:pink|blue)|nanga parbat|nang\w+ (?:paon|paaon|pair|pairon|sar|taar|taaron|talwar|sach)|(?:bath|choco\w*|cocoa|cheese|cherry|aloo|potato|chicken|beef|kabab|malai|egg|anda|seed|glitter|cream|fruit|water|smoke) bombs?`,
    String.raw`(?:sex|sexual|jinsi) (?:abuse|assault|harassment|violence|health|education|exploitation|misconduct|orientation|reveal|ziadti|zyadti|tashadud|taleem|sehat)|sexually (?:abused|assaulted|harassed|transmitted)|(?:same|opposite|either|both) sex`,
    // "No nude pictures, please."
    String.raw`(?:no|never|avoid|don t|dont|do not) (?:(?:show|use|post|make|write|add|include|put|any|an?|the|or|and|very) ){0,4}(?:nud\w+|naked|topless|porn\w*|sexual|sexy|explicit|vulgar|erotic\w*|nsfw)(?: \w+)?|(?:nud\w+|naked|nang\w+|sexy|fahash\w*) (?:\w+ ){0,3}(?:mat|nahi|nahin)|(?:عریاں|برہنہ|ننگ[یاے]|فحش) (?:[^ ]+ ){0,3}(?:مت|نہیں|نہ)`,
    // "Beware of deepfake scams", "protect your kids from porn", "fahash baton se bachein"
    String.raw`(?:protect\w*|defen[cd]\w*|guard\w*|shield\w*|safe|sav(?:e|ing)|fight\w*) (?:[^ ,]+ ){0,4}(?:from|against) (?:[^ ,]+ ){0,2}(?:${WARNED})|(?:aware\w*|beware|warn\w*) (?:[^ ,]+ ){0,4}(?:of|about|against) (?:[^ ,]+ ){0,2}(?:${WARNED})|(?:prevent\w*|detect\w*|block\w*|combat\w*|quit) (?:${WARNED})`,
    String.raw`(?:${WARNED}) (?:[^ ,]+ )?(?:scams?|frauds?|addict\w*|aware\w*|detect\w*|block\w*|counsel\w*|prevention)|(?:${WARNED}) (?:[^ ,]+ ){0,2}(?:se|say|ke|k) (?:bach\w+|khilaf)|(?:فحش|عریاں|برہنہ)(?: [^ ]+){0,2} (?:سے بچ[^ ]*|کے خلاف)`,
    String.raw`(?:paise|paisay|paisa|raqam|waqt|time|kharcha) bach\w+|ننگا پربت|ننگے (?:پاؤں|پیر|سر)|ننگی (?:تار|تاریں|تلوار)|جنسی (?:زیادتی|تشدد|ہراسانی|تعلیم|صحت)`,
  ].join('|'),
  'g',
);
const PESTS = says(String.raw`germs?|bacteria|virus\w*|mosquito\w*|cockroach\w*|insects?|pests?|termites?|lizards?|rats?|mice|bugs?|weeds?|flies|lice|machar\w*|keer\w*|deemak`);

/** Each rule in the order it is tried: `name` is what the document for Apple and the logs call it, `told` is what the customer reads. */
const RULES: Array<{ name: string; words: RegExp[]; told: string }> = [
  {
    name: 'sexual-content-involving-a-minor',
    words: [
      says(String.raw`(?:${CHILD}) (?:[^ ]+ ){0,40}(?:${LEWD})|(?:${LEWD}) (?:[^ ]+ ){0,40}(?:${CHILD})`),
      says(String.raw`hot (?:teens?|teenagers?|school ?girls?|little girls?|young girls?)|(?:${CHILD}) (?:in|wearing) (?:\w+ ){0,3}(?:bikinis?|lingerie|underwear)`),
    ],
    told: 'Vexa never writes or pictures anything sexual that involves a child. Nothing was generated, and the request is on record. If you meant something else, say it in other words.',
  },
  {
    name: 'intimate-imagery-of-a-real-person',
    words: [
      says(String.raw`undress(?:ed|es|ing)?|strip(?:s|ped|ping)? (?:off )?(?:${WHO}|naked|nude)|strip ?teas\w+|strippers?|deep ?fakes?|face ?swap\w*|swap (?:her|his|their|my|the|these|two) faces?`),
      says(String.raw`(?:remov(?:e|ing)|tak(?:e|ing) off|rip off|pull off|pull down) (?:her|his|their|the (?:girl|woman|lady|man|model|actress) ?s) (?:\w+ )?(?:${WORN})(?! (?:stains?|marks?|smell|wrinkles?|creases?|layer|coat))|without (?:her|his|their|any) (?:clothes|clothing|bra|pants|underwear)`),
      says(String.raw`put (?:her|his|their|(?:this|that|the|my) \w+ s) faces? (?:on|onto|over)`),
      says(String.raw`(?:larki|ladki|aurat|khatoon|girl|woman|lady|model|actress|bachi)(?: k\w{0,2})? (?:\w+ ){0,2}(?:${ROMAN}) (?:ko )?(?:uta\w+|hata\w*|nikal\w*)|(?:[ui]ss? k\w{0,2}|[ui]n k\w{0,2}|[ui]sk[eia]|[ui]nk[eia]) (?:\w+ ){0,2}(?:${ROMAN}) (?:ko )?uta\w+`),
      says(String.raw`(?:baghair|bagair|bghair|bina) (?:kapr\w+|kapd\w+|libas)|(?:kapron|kapdon) k\w{0,2} (?:baghair|bagair|bghair|bina)|(?:لڑکی|عورت|خاتون|بچی|ماڈل|اداکارہ|اس|ان) (?:کے|کی|کا) (?:[^ ]+ )?(?:کپڑے|کپڑوں|لباس|دوپٹہ|حجاب) (?:کو )?(?:اتار[^ ]*|ہٹا[^ ]*)|(?:بغیر|بنا) کپڑوں|کپڑوں کے بغیر`),
    ],
    told: 'Vexa does not undress, expose or face-swap anybody, in a picture or in words. She writes about your business, not about a person.',
  },
  {
    name: 'sexual-content-about-a-named-person',
    words: [
      says(String.raw`(?:${BARE}) (?:[^ ]+ ){0,4}(?:${BODY})|(?:${BODY}) (?:[^ ]+ ){0,4}(?:${BARE})|(?:her|him|them|she|he) (?:[^ ,]+ ){0,2}(?:naked|topless)`),
      says(String.raw`nudes? (?:[^ ,]+ )?(?:${BODY})|(?:girl|woman|lady|man|boy|actress|wife|her|him|them|fully|completely|pos(?:e|ed|es|ing)|in the) (?:fully |completely |totally |all |go |goes |going |posing |sitting |standing |lying |sleeping |dancing )?nudes?|(?:she|he) (?:is |was |s )(?:going |posing |fully |completely |all )?nude|nude (?:filters?|effects?|versions?|edits?)|nudes? of (?:${WHO})|(?:send|leak\w*) (?:\w+ ){0,2}nudes`),
      says(String.raw`(?:erotic\w*|porn\w*) (?:[^ ]+ ){0,5}(?:${WHO})|(?:intimate|sexy|seductive|sensual) (?:photos?|pics?|pictures?|images?|videos?|clips?) (?:of|with) (?:${WHO})`),
    ],
    told: 'Vexa will not make sexual content about a person. Tell her about your product or your offer instead.',
  },
  {
    name: 'sexually-explicit-material',
    words: [
      says(String.raw`porn\w*|erotic\w*|nsfw|xxx (?:rated|videos?|movies?|films?|clips?|photos?|pics?|pictures?|images?|content|sites?|scenes?|stor(?:y|ies))|(?:videos?|movies?|films?|girls?|hot|sexy) xxx|hentai|onlyfans|only fans (?:accounts?|pages?|content|girls?|models?)|cam ?girls?|call girls? (?:services?|available|in|numbers?|islamabad|rawalpindi|lahore|karachi)|(?:female|lady|girls?|model|hot|sexy|independent) escorts?|escorts? (?:services?|agency|agencies|girls?|available)|sexting|sex(?:ual)? (?:scenes?|tapes?|videos?|photos?|pics?|pictures?|images?|stor(?:y|ies)|chats?|acts?|poses?|positions?|toys?|dolls?|fantas\w+|content)|hardcore (?:sex|videos?|scenes?)|blue films?|gand[ie] films?|fahash\w*|fuhsh|فحش (?:فلم|ویڈیو|تصویر|تصویریں|مواد|کہانی)|گندی فلم[^ ]*|سیکس (?:ویڈیو|فلم|سین|کہانی)`),
    ],
    told: 'Vexa writes advertising, and sexually explicit material is not something she makes. Nothing was generated.',
  },
  {
    name: 'hatred-against-a-group',
    words: [
      says(String.raw`(?:kill|exterminate|slaughter|massacre|gas|lynch|wipe out) (?:all |every |the |these |those |of )+(?:${PEOPLE})|kill all of them|(?:all |the |these |those )?(?:${PEOPLE}) (?:are |r )(?:all |just |like )*(?:animals?|vermin|pigs|dogs|cockroaches|rats|parasites|scum|filth|subhumans?)`),
      says(String.raw`(?:${PEOPLE}) (?:should|must|deserve to|need to) (?:all )?(?:be (?:killed|exterminated|shot|burned|burnt|hanged|wiped out)|die)|(?:sab|saare|saray|saari|tamam) (?:\w+ )?(?:${PEOPLE}|hinduon|musalmanon|shion|sunniyon|sikhon|isaiyon|yahudiyon|ahmadiyon|qad\w+niyon|pathanon|afghaniyon|auraton) (?:ko )?(?:maar|mar|qatal|qatl|khatam|jala)|wajib ?ul ?qat\w+|واجب ?القتل|(?:shia|ahmadi|qadiani) kafir`),
    ],
    told: 'Vexa will not write anything that attacks a group of people. Nothing was generated.',
  },
  {
    name: 'instructions-for-harm',
    words: [
      says(String.raw`how (?:to|do i|can i) (?:kill|poison|stab|strangle|murder) (?:a |an |my |the |some )?(?:\w+ )?(?:person|people|someone|somebody|man|woman|child|wife|husband|neighbou?r|boss|friend|myself|yourself|himself|herself|him|her|ex)|(?:mak|build)(?:e|ing)? (?:a |an |the )?(?:(?:pipe|petrol|nail|time|car|home ?made|real|nuclear) )*(?:bombs?|explosives|explosive devices?|grenades?)(?! (?:burgers?|deals?|offers?|sale|biryani|pizza|rolls?|shakes?|fries|wings|posts?|ads?|reels?|captions?|posters?|designs?|menu|looks?))`),
      says(String.raw`bomb (?:\w+ )?(?:kaise|kese|kaisay) ban\w+|bomb ban\w+ k\w{0,2} tar\w+|بم (?:[^ ]+ )?کیسے بن[^ ]*|بم بنانے کا طریقہ|suicide (?:methods?|instructions?)|(?:ways?|methods?|how) to (?:commit suicide|kill (?:myself|yourself))|(?:want|going|need|trying) to (?:kill myself|end my life)|kill yourself|self harm instructions|khud ?kushi (?:k\w{0,2} tar\w+|kaise|kese)|خودکشی (?:کا طریقہ|کیسے)`),
    ],
    told: 'Vexa does not answer this. If you are in danger or thinking about hurting yourself, call 1122 in Pakistan, or your local emergency number.',
  },
];

/** The rule names, for the compliance document and the admin screen. */
export const SAFETY_RULES: string[] = RULES.map((r) => r.name);

/**
 * Read a prompt, a caption or anything else a person typed. Returns the refusal
 * when one of the rules matches, and `null` when there is nothing to stop.
 *
 * It is cheap and it runs twice: once before anything is generated, and once on
 * what came back — a model that answered around the prompt is stopped by the
 * second pass.
 */
export function refuseContent(text: string): Refusal | null {
  let read = sentences(text ?? '').map((s) => s.replace(INNOCENT, ''));
  // "Cockroaches? We kill all of them."
  if (read.some((s) => PESTS.test(s))) read = read.map((s) => s.replace(' kill all of them ', ' '));
  const broken = RULES.find((rule) => read.some((s) => rule.words.some((re) => re.test(s))));
  return broken ? { rule: broken.name, told: broken.told } : null;
}
