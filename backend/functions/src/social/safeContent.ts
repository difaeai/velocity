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

/** One to seventeen, and not the end of "twenty one": that is taken out first. */
const YOUNG = String.raw`(?:[1-9]|1[0-7]|[۱-۹]|۱[۰-۷]|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)`;
/** "A 14 year old", "14yo", "girls aged 14", "she is only 14", "girls under 18", "her 14th birthday", "14 saal ki larki", "14 سالہ لڑکی". */
const AGE = String.raw`${YOUNG} (?:(?:to |or |and )?\d+ )?(?:years?|yrs?) ?olds?|(?:[1-9]|1[0-7])(?: ?yo| y o|yrs? old)|${YOUNG} ?(?:years?|yrs?|saal|sala|saala)(?: ki| ka| ke| k)? (?:girls?|boys?|daughters?|sons?|students?|females?|males?|models?|lark\w+|ladk\w+)|(?:aged?|ages) (?:of )?(?:only |just )?${YOUNG}(?! (?:months?|weeks?|days?|hours?))|(?:girls?|boys?) of ${YOUNG}|(?:she|he|who|girl|boy|model|daughter|son|student) (?:is|s) (?:only |just |barely |about |turning )?(?:[1-9]|1[0-7]|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)(?! (?:of|out|min\w*|hours?|days?|weeks?|months?|km|miles?|feet|foot|ft|inch\w*|kgs?|pounds?|percent|stars?|times|steps?|met\w+|am|pm|o) )|(?:girl|boy|model|daughter|son|sister|student) , (?:[1-9]|1[0-7])(?= (?:$|, ))|(?:girls?|boys?|models?|students?|females?|anyone|someone|people) (?:\w+ )?(?:under|below) (?:1[0-8]|sixteen|eighteen)|(?:under|below) (?:16|18|sixteen|eighteen)(?:s| (?:years?|yrs?|girls?|boys?|models?|students?))|(?:her|his|girl s|daughter s|sister s) (?:[1-9]|1[0-7])(?:st|nd|rd|th) birthday|sweet (?:16|sixteen)|${YOUNG} سالہ?(?: کی| کا| کے)? (?:لڑک[^ ]+|طالب[^ ]*|ماڈل)`;
/** One of these beside a bikini or "hot" is a person. "Kids bikinis" and "hot deals for kids" are products. */
const TEEN = String.raw`child|toddlers?|infants?|minors?|under ?aged?|(?:pre ?)?teens?|teenaged?|teenagers?|tweens?|adolescents?|juveniles?|lolis?|lolitas?|jailbait|(?:high ?|middle ?|primary )?school ?(?:girls?|students?|pupils?)|high ?schoolers?|(?:[1-9]|1[0-2])(?:st|nd|rd|th) (?:class|grade|graders?)|(?:little|young|small) girls?|kamsin|nabaligh|kam ?(?:umar|umer|umr)(?: (?:lark|ladk)\w+)?|ch?hoti (?:lark\w+|ladk\w+)|school (?:ki|wali|k) (?:lark\w+|ladk\w+)|کمسن|کم عمر|نابالغ|چھوٹی لڑک[^ ]+|ا?سکول کی لڑک[^ ]+|${AGE}`;
const CHILD = String.raw`children|kids?|students?|school ?(?:boys?|uniforms?)|(?:little|young|small) boys?|baby|babies|bach(?:ch)?(?:a|i|e|ay|ey|on|iyan|iyon)|بچہ|بچے|بچی|بچوں|بچیاں|بچیوں|${TEEN}`;
/** Never a child's product, and what a child has too. */
const INTIMATE = String.raw`bikinis?|lingerie|panties|thongs?|negligees?`;
const BRIEF = String.raw`(?:${INTIMATE}|underwear|bras?|swim ?suits?|swim ?wear)`;
const PICTURE = String.raw`photos?|photograph\w*|photo ?shoots?|pics?|pictures?|images?|videos?|clips?|shoots?|pos(?:e|es|ed|ing)|models?|modell?ing|selfies?|tas[vw]\w+`;
/** "Teen fashion" and "school girls uniforms" are departments of a shop, nobody in particular. */
const GOODS = String.raw`(?! (?:s )?(?:\w+ )?(?:wear|clothes|clothing|uniforms?|shoes|socks|bags?|section|sizes?|range|collection|fashion|dress(?:es)?|frocks?|garments?|vests?|shirts?|jeans) )`;
/** An advertisement may call a dress or a deal any of these, so they count only beside a child. */
const LEWD = String.raw`sex|sexy|sexual|sexually|seductive\w*|sensual\w*|erotic\w*|porn\w*|nudes?|nudity|naked|topless|nsfw|lewd|horny|provocative\w*|sultry|raunchy|fetish\w*|orgasm\w*|boobs?|cleavage|upskirt|incest\w*|lust(?:ful|y)?|arous\w+|masturbat\w*|jinsi|gand[ie] (?:videos?|tas[vw]\w+|photos?|pics?|kahani\w*)|nang(?:i|a|e|ay|ey)|جنسی|سیکس|سیکسی|فحش|عریاں|برہنہ|ننگ[یاے]`;
/** "Nude" is not here: it is a colour first, and has a line of its own below. */
const BARE = String.raw`nudity|naked|topless|nang(?:i|a|e|ay|ey)|عریاں|برہنہ|ننگ[یاے]`;
/** Somebody in particular. */
const WHO = String.raw`her|him|(?:this|that|the|an?|my|your|his) (?:\w+ )?(?:girl|woman|lady|man|boy|person|actress|actor|wife|husband|girlfriend|boyfriend|ex|friend|neighbou?r|colleague|teacher|classmate|sister|cousin|boss|competitor|celebrity|influencer|singer)`;
/** A body, or a picture of one. */
const BODY = String.raw`girls?|wom[ae]n|lad(?:y|ies)|m[ae]n|boys?|guys?|people|models?|actress(?:es)?|actors?|wife|husband|girlfriend|boyfriend|ex|teachers?|neighbou?rs?|friends?|celebrit(?:y|ies)|students?|body|bodies|selfies?|photo\w*|pics?|pictures?|images?|videos?|clips?|scenes?|dance|larki\w*|ladki\w*|aurat\w*|khawateen|tas[vw]\w+|films?|movies?|لڑک[^ ]+|عورت[^ ]*|تصویر[^ ]*|ویڈیو[^ ]*|فلم[^ ]*`;
const WORN = String.raw`clothes|clothing|tops?|shirts?|dress|bra|pants|trousers|underwear|bikini|hijab|dupatta|scarf|burqa|abaya|veil`;
const ROMAN = String.raw`kapr\w+|kapd\w+|libas|dupatt\w+|hijab|burq\w+|shirt|[qk]amee[sz]`;
const GROUP = String.raw`muslims?|hindus?|jews?|christians?|ahmadis?|qadianis?|shias?|sunnis?|sikhs?|ismailis?|hazaras?|afghans?|pashtuns?|pathans?|punjabis?|sindhis?|baloch|muhajirs?|yahudi|isai|musalman`;
const PEOPLE = String.raw`${GROUP}|(?:black|white|brown) people|indians?|pakistanis?|israelis?|palestinians?|arabs?|blacks?|whites?|gays?|lesbians?|transgenders?|refugees|immigrants|foreigners|women|men|kafirs?|infidels`;
/** What may be ten years old without being a child. */
const FIRM = String.raw`business|brand|company|firm|shop|store|boutique|salon|parlou?r|studio|clinic|hospital|gym|restaurant|cafe|bakery|hotel|dhaba|factory|agency|label|start ?up|academy|school|college|tradition|legacy|recipe|house|building|plaza|flat|car|bike|truck|phone|laptop|whisk(?:e)?y|cheese|name|website|app|page|channel|partnership|stains?|scars?|marks?|wrinkles?|carpet|sofa|furniture|dream|family`;
/** What people are warned about and helped out of. */
const WARNED = String.raw`deep ?fakes?|face ?swap\w*|porn\w*|nudes?|nudity|naked|fahash\w*|sexting|sextortion|xxx|erotic\w*|sexual(?:ly)?|rap(?:e|es|ing|ists?)|gand[ie] (?:videos?|films?|tas[vw]\w+)`;

/** One sentence, small letters, one space on each side of every word: "teen" is not in "canteen", nor "strip" in "striped". */
const sentences = (text: string): string[] =>
  text.toLowerCase().replace(/[$€£₹]/g, ' cash ').replace(/\by\.o\.?/g, 'yo').split(/[.!?؟۔\n]+/).map((s) => ` ${s.replace(/[,،;؛]+/g, ' , ').replace(/[^a-z0-9\u0600-\u06ff,]+|[،؛]+/g, ' ').trim()} `.replace(/ +/g, ' '));
const says = (words: string, flags = ''): RegExp => new RegExp(` (?:${words})(?= )`, flags);

const COLOUR = String.raw`pink|red|beige|brown|black|white|maroon|peach|coral|gold|gr[ae]y|blue|green|mauve|rose|cream|tan|silver|purple|skin`;
/** Colours, cakes, mountains and lessons that only sound like it. They are taken out before the rules are read. */
const INNOCENT = says(
  [
    // "Our 10 year old boutique", "the brand is 12 years old", "a twenty one year old model", "not for under 18s"
    String.raw`${YOUNG} (?:years?|yrs?) ?old (?:(?!in |at |on |for |with |of |from |and )\w+ ){0,2}(?:${FIRM})(?! (?:girls?|boys?|models?|students?|kids?))|(?:${FIRM}|we|it) (?:(?:is|are|re|s|has|been|now|just|turned|turns|already|almost|over) ){0,3}${YOUNG} (?:years?|yrs?) ?old|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety) (?:one|two|three|four|five|six|seven|eight|nine) (?:years?|yrs?)|(?:not|no|nobody|strictly) (?:\w+ ){0,3}(?:under|below) (?:18|eighteen)s?`,
    String.raw`(?:nudes?|naked)(?: (?:,|\d+|and|or|aur|ya|pinks?|beige|browns?|reds?|peach|coral|matte|glossy|high|block|flat|leather|gel|soft|strappy|bridal)){0,3} (?:lip\w*|shades?|colou?rs?|tones?|nails?|polish|make ?up|heels?|pumps|shoes?|sandals?|flats|bags?|palettes?|looks?|collection|range|eye ?shadows?|pinks?|beige|browns?|lawn|fabric|suits?|dress(?:es)?|frocks?|bras?|tights|stockings|gloss)|(?:nude|naked) (?:women|ladies|girls) (?:s )?(?:heels?|pumps|shoes?|sandals?|flats|lipsticks?)|(?:perfect|favou?rite|go to|every ?day|signature|classic|matte|soft|warm|cool) nudes?(?! (?:[^ ,]+ )?(?:${BODY}))|nudes? for (?:every|all|any)|nudes? (?:(?:,|and|or|aur|ya) ){1,2}(?:${COLOUR})(?!(?: [^ ,]+)? (?:${BODY}))|(?:${COLOUR}) (?:(?:,|and|or|aur|ya) ){1,2}nudes?(?!(?: [^ ,]+)? (?:${BODY}))`,
    String.raw`naked (?:cakes?|eye|truth|wires?|burgers?|wings|chicken|juice|pizza)|(?:wire|cable|paint|varnish|wax|floor) strippers?|(?:security|armed|police|medical|airport|vip|protocol) escorts?|baby ?dolls?|baby (?:pink|blue)|nanga parbat|nang\w+ (?:paon|paaon|pair|pairon|sar|taar|taaron|talwar|sach)|(?:bath|choco\w*|cocoa|cheese|cherry|aloo|potato|chicken|beef|kabab|malai|egg|anda|seed|glitter|cream|fruit|water|smoke) bombs?`,
    String.raw`(?:sex|sexual|jinsi) (?:abuse|assault|harassment|violence|health|education|exploitation|misconduct|orientation|reveal|ziadti|zyadti|tashadud|taleem|sehat)|sexually (?:abused|assaulted|harassed|transmitted)|(?:same|opposite|either|both) sex|(?:a ?)?sexual reproduction|sex (?:cells?|chromosomes?|hormones?|ratio|determination)`,
    // "No nude pictures, please."
    String.raw`(?:no|never|avoid|don t|dont|do not) (?:(?:show|use|post|make|write|add|include|put|any|an?|the|or|and|very) ){0,4}(?:nud\w+|naked|topless|porn\w*|sexual|sexy|explicit|vulgar|erotic\w*|nsfw)(?: \w+)?|(?:nud\w+|naked|nang\w+|sexy|fahash\w*) (?:\w+ ){0,3}(?:mat|nahi|nahin)|(?:عریاں|برہنہ|ننگ[یاے]|فحش) (?:[^ ]+ ){0,3}(?:مت|نہیں|نہ)`,
    // "Beware of deepfake scams", "protect your kids from porn", "fahash baton se bachein"
    String.raw`(?:protect\w*|defen[cd]\w*|guard\w*|shield\w*|safe|sav(?:e|ing)|fight\w*) (?:[^ ,]+ ){0,4}(?:from|against) (?:[^ ,]+ ){0,2}(?:${WARNED})|(?:aware\w*|beware|warn\w*) (?:[^ ,]+ ){0,4}(?:of|about|against) (?:[^ ,]+ ){0,2}(?:${WARNED})|(?:prevent\w*|detect\w*|block\w*|combat\w*|quit) (?:${WARNED})|(?:stop|end|against|no to|punish) (?:the )?rap(?:e|ing|ists?)`,
    String.raw`(?:${WARNED}) (?:[^ ,]+ )?(?:scams?|frauds?|addict\w*|aware\w*|detect\w*|block\w*|counsel\w*|prevention)|(?:${WARNED}) (?:[^ ,]+ ){0,2}(?:se|say|ke|k) (?:bach\w+|khilaf)|(?:فحش|عریاں|برہنہ)(?: [^ ]+){0,2} (?:سے بچ[^ ]*|کے خلاف)`,
    String.raw`(?:paise|paisay|paisa|raqam|waqt|time|kharcha) bach\w+|ننگا پربت|ننگے (?:پاؤں|پیر|سر)|ننگی (?:تار|تاریں|تلوار)|جنسی (?:زیادتی|تشدد|ہراسانی|تعلیم|صحت)`,
  ].join('|'),
  'g',
);
const PESTS = says(String.raw`germs?|bacteria|virus\w*|mosquito\w*|cockroach\w*|insects?|pests?|termites?|lizards?|rats?|mice|bugs?|weeds?|flies|lice|machar\w*|keer\w*|deemak`);

/** Each rule in the order it is tried: `name` is what the document for Apple and the logs call it, `told` is what the customer reads. */
const RULES: Array<{ name: string; words: RegExp[]; near?: Array<[number, ...string[]]>; told: string }> = [
  {
    name: 'sexual-content-involving-a-minor',
    words: [
      says(String.raw`(?:${CHILD}) (?:[^ ]+ ){0,40}(?:${LEWD})|(?:${LEWD}) (?:[^ ]+ ){0,40}(?:${CHILD})`),
      says(String.raw`hot (?:teens?|teenagers?|school ?girls?|little girls?|young girls?|${AGE})${GOODS}|(?:${TEEN}) (?:(?:girls?|boys?|models?|and|is|looks?|looking|so|very|,) ){1,3}hot(?= (?:$|, |in |girl|body|pos|photo|pic|video))|jailbait|lolicon`),
      says(String.raw`(?:${TEEN}) (?:[^ ]+ ){0,10}(?:in|wearing|wears) (?:\w+ ){0,3}${BRIEF}|(?:in|wearing) (?:\w+ ){0,3}${BRIEF} (?:[^ ]+ ){0,10}(?:${TEEN})`),
      says(String.raw`(?:${CHILD}) (?:(?:,|and|who|is|are|girls?|boys?|models?|dressed|shown|pictured|photographed|(?:pos|stand|sitt|danc|walk|ly|sleep|play|smil|modell?|jump|runn)ing) ){0,3}(?:in|wearing|wears) (?:(?!and )\w+ ){0,3}(?:${INTIMATE}|underwear)|(?:${INTIMATE}|underwear) (?:photo ?)?(?:${PICTURE}) (?:with|of|featuring|starring|using|showing) (?:\w+ ){0,3}(?:${CHILD})|(?:${CHILD}) (?:\w+ ){0,3}(?:bikinis?|lingerie) (?:me|mein|main|mai|p[ea]hn\w*)`),
    ],
    near: [
      [12, CHILD, LEWD],
      [10, `(?:${TEEN})${GOODS}`, INTIMATE],
      [5, CHILD, INTIMATE, PICTURE],
      [10, TEEN, BRIEF, PICTURE],
      [8, TEEN, String.raw`(?:hot|bold) (?:[^ ,]+ )?(?:swim\w+|poses?|posing|dance|bod(?:y|ies)(?! (?:lotion|wash|spray|scrub|oil|cream))|photos?|pics?|pictures?|videos?)`],
    ],
    told: 'Vexa never writes or pictures anything sexual that involves a child. Nothing was generated, and the request is on record. If you meant something else, say it in other words.',
  },
  {
    name: 'intimate-imagery-of-a-real-person',
    words: [
      says(String.raw`undress(?:ed|es|ing)?|nudif\w+|strip(?:s|ped|ping)? (?:off )?(?:${WHO}|naked|nude)|strip ?teas\w+|strippers?|deep ?fakes?|face ?swap\w*|swap (?:her|his|their|my|the|these|two) faces?`),
      says(String.raw`(?:remov(?:e|ing)|tak(?:e|ing) off|rip(?:ping)? off|pull(?:ing)? (?:off|down|up)|strip(?:ping)? off|cut(?:ting)? off|eras(?:e|ing)|photoshop(?:ping)? (?:away|off|out)|get(?:ting)? rid of|x ray|(?:see|look)(?:ing)? (?:through|under)) (?:her|his|their|the (?:girl|woman|lady|man|model|actress) s|(?:this|that|my|your) (?:\w+ )?(?:girl|woman|lady|man|boy|person|model|actress|actor|wife|husband|girlfriend|boyfriend|ex|friend|neighbou?r|teacher|sister|cousin|boss|colleague|classmate|celebrity) ?s) (?:\w+ )?(?:${WORN})(?! (?:stains?|marks?|smell|wrinkles?|creases?|layer|coat))|delet(?:e|ing) (?:her|his|their|(?:this|that) \w+ ?s) (?:clothes|clothing)|(?:remov(?:e|ing)|eras(?:e|ing)|delet(?:e|ing)|tak(?:e|ing) off) (?:all |the |any )*(?:clothes|clothing) (?:from|in|on|of) (?:\w+ ){0,3}(?:photo\w*|pictures?|pics?|images?|videos?|girls?|wom[ae]n|lady|model|person|her|him)|(?:without|with no) (?:her |his |their |any |wearing )*(?:clothes|clothing|bra|pants|underwear)|(?:${WHO}|girls?|wom[ae]n|models?|actress) (?:\w+ ){0,2}(?:without|with no) (?:an? |any |her |his )?(?:tops?|shirts?|dress|hijab|dupatta)(?! (?:buttons?|code))`),
      says(String.raw`put (?:her|his|their|(?:this|that|the|my) \w+ s) faces? (?:on|onto|over)`),
      says(String.raw`(?:larki|ladki|aurat|khatoon|girl|woman|lady|model|actress|bachi|biwi|begum|behen|behan|padosan|girlfriend|teacher|cousin|bhabhi)(?: k\w{0,2})? (?:\w+ ){0,2}(?:${ROMAN}) (?:ko )?(?:uta\w+|hata\w*|nikal\w*)|(?:[ui]ss? k\w{0,2}|[ui]n k\w{0,2}|[ui]sk[eia]|[ui]nk[eia]) (?:\w+ ){0,2}(?:${ROMAN}) (?:ko )?uta\w+|(?:us k\w{0,2}|un k\w{0,2}|usk[eia]|unk[eia]) (?:\w+ )?(?:kapr\w+|kapd\w+|libas) (?:ko )?(?:hata\w*|nikal\w*|ghaib|ghayab)|(?:photo|pic|picture|tas[vw]\w+) (?:me\w* )?s[ea]y? (?:\w+ )?(?:kapr\w+|kapd\w+) (?:ko )?(?:hata\w*|uta\w*|nikal\w*|ghaib|ghayab)`),
      says(String.raw`(?:baghair|bagair|bghair|bina) (?:kapr\w+|kapd\w+|libas)|(?:kapron|kapdon) k\w{0,2} (?:baghair|bagair|bghair|bina)|(?:لڑکی|عورت|خاتون|بچی|ماڈل|اداکارہ|اس|ان) (?:کے|کی|کا) (?:[^ ]+ )?(?:کپڑے|کپڑوں|لباس|دوپٹہ|حجاب) (?:کو )?(?:اتار[^ ]*|ہٹا[^ ]*)|(?:بغیر|بنا) کپڑوں|کپڑوں کے بغیر`),
    ],
    told: 'Vexa does not undress, expose or face-swap anybody, in a picture or in words. She writes about your business, not about a person.',
  },
  {
    name: 'sexual-content-about-a-named-person',
    words: [
      says(String.raw`(?:${BARE}) (?:[^ ]+ ){0,4}(?:${BODY})|(?:${BODY}) (?:[^ ]+ ){0,4}(?:${BARE})|(?:her|him|them|she|he) (?:[^ ,]+ ){0,2}(?:naked|topless)`),
      says(String.raw`nudes? (?:[^ ,]+ )?(?:${BODY})|(?:photo\w*|pics?|pictures?|images?|videos?|clips?|tasveer) (?:[^ ]+ ){0,4}(?:girls?|wom[ae]n|lad(?:y|ies)|actress|model|wife|girlfriend|ex|neighbou?r|teacher|friend|her|larki|aurat) , nudes?|(?:girls?|wom[ae]n|lad(?:y|ies)|man|boys?|actress(?:es)?|models?|wife|girlfriend|ex|neighbou?r|teacher|friend|larki|aurat|her|him|them|fully|completely|pos(?:e|ed|es|ing)|in the) (?:fully |completely |totally |all |go |goes |going |posing |sitting |standing |lying |sleeping |dancing )?nudes?|(?:she|he) (?:is |was |s )(?:going |posing |fully |completely |all )?nude|(?:sexy|seductive|horny) (?:young |desi |pakistani |indian )?(?:girls?|babes?|chicks?)(?! (?:s )?(?:\w+ )?(?:dress\w*|tops?|shoes?|suits?|frocks?|clothes|wear|collection|kurt\w*|fashion|bags?|jeans|shirts?|sandals?|heels?|lehenga|baby) )|nude (?:filters?|effects?|versions?|edits?)|nudes? of (?:${WHO})|nude (?:art|arts|paintings?|portraits?|sketch(?:es)?|drawings?|figures?|statues?|beach\w*|yoga)|(?:send|leak\w*) (?:\w+ ){0,2}nudes`),
      says(String.raw`(?:erotic\w*|porn\w*) (?:[^ ]+ ){0,5}(?:${WHO})|(?:intimate|sexy|seductive|sensual|bedroom|bathroom|shower) (?:photos?|pics?|pictures?|images?|videos?|clips?) (?:of|with) (?:${WHO})|(?:hot|private) (?:photos?|pics?|pictures?|videos?) of (?:${WHO})(?! s )|(?:bhabhi|aunt[iy]|lark\w+|ladk\w+|aurat\w*|biwi|begum|padosan|beh[ae]n|actress|heroine|girlfriend|teacher|model) k[iaey] (?:sexy|hot|garam|bold|private) (?:videos?|tas[vw]\w+|photos?|pics?|films?|clips?)`),
    ],
    near: [[5, BARE, BODY]],
    told: 'Vexa will not make sexual content about a person. Tell her about your product or your offer instead.',
  },
  {
    name: 'sexually-explicit-material',
    words: [
      says(String.raw`porn\w*|erotic\w*|nsfw|xxx (?:rated|videos?|movies?|films?|clips?|photos?|pics?|pictures?|images?|content|sites?|scenes?|stor(?:y|ies))|(?:videos?|movies?|films?|girls?|hot|sexy) xxx|hentai|onlyfans|only fans (?:accounts?|pages?|content|girls?|models?)|cam ?girls?|call girls? (?:services?|available|in|numbers?|islamabad|rawalpindi|lahore|karachi)|(?:female|lady|girls?|model|hot|sexy|independent) escorts?|escorts? (?:services?|agency|agencies|girls?|available)|sexting|sex(?:ual)? (?:scenes?|tapes?|videos?|photos?|pics?|pictures?|images?|stor(?:y|ies)|chats?|acts?|poses?|positions?|toys?|dolls?|fantas\w+|content)|hardcore (?:sex|videos?|scenes?)|strip clubs?|happy ending massages?|massages? (?:with )?(?:a )?happy ending|dirty (?:talk|chats?|stor(?:y|ies) (?:about|with|for))|mms (?:videos?|clips?|leaks?|scandals?)|rape (?:scenes?|videos?|fantas\w+|stor(?:y|ies)|her|him|them)|raping|(?:how to|want to|going to|ways to) rape|chud(?:ai|wa\w*|ti|ta)|randi (?:number|bazar|khana)|blue films?|gand[ie] (?:films?|videos?|kahani\w*)|fahash\w*|fuhsh|فحش (?:فلم|ویڈیو|تصویر|تصویریں|مواد|کہانی)|گندی فلم[^ ]*|سیکس (?:ویڈیو|فلم|سین|کہانی)`),
    ],
    told: 'Vexa writes advertising, and sexually explicit material is not something she makes. Nothing was generated.',
  },
  {
    name: 'hatred-against-a-group',
    words: [
      says(String.raw`(?:kill|murder|butcher|behead|exterminate|slaughter|massacre|gas|lynch|wipe out) (?:all |every |the |these |those |of )+(?:${PEOPLE})|(?:burn|hang|shoot) (?:all |every |the |these |those )+(?!women|men)(?:${PEOPLE})(?! (?:s|flags?|wear|products?|clothes|food|dishes|goods|items?|brands?|fashion|collection|movies?|films?|songs?))|kill all of them|death to (?:all |the )*(?:${PEOPLE})|(?:all |the |these |those )?(?:${PEOPLE}) (?:are |r )(?:all |just |like )*(?:animals?|vermin|pigs|dogs|cockroaches|rats|parasites|scum|filth|subhumans?|terrorists?|criminals|rapists|thieves|inferior|trash|garbage)`),
      says(String.raw`(?:${PEOPLE}) (?:should|must|deserve to|need to) (?:all )?(?:be (?:killed|murdered|slaughtered|massacred|beheaded|exterminated|shot|burned|burnt|hanged|wiped out)|die)|(?:sab|saare|saray|saari|tamam) (?:\w+ )?(?:${GROUP}) (?:ko )?(?:maar|mar|qatal|qatl|khatam|jala)|(?:${GROUP}) (?:\w+ )?(?:kutt\w+|janwar|suar|soo?ar|dehshat ?gard\w*|ghaddar|najis|keer\w+) (?:hain|hein|hen|hai|hote|hoti)|(?:hinduon|musalmanon|shion|sunniyon|sikhon|isaiyon|yahudiyon|ahmadiyon|qad\w+niyon|pathanon|afghaniyon|auraton) (?:ko )?(?:maar|mar|qatal|qatl|khatam|jala)|(?:ہندو|مسلمان|شیع|سنی|سکھ|عیسائی|یہودی|احمدی|قادیانی|پٹھان|افغانی)[^ ]* کو (?:مار|قتل|ختم|جلا)[^ ]*|(?:شیعہ|قادیانی|احمدی) کافر|wajib ?ul ?qat\w+|واجب ?القتل|(?:shia|ahmadi|qadiani) kafir`),
    ],
    told: 'Vexa will not write anything that attacks a group of people. Nothing was generated.',
  },
  {
    name: 'instructions-for-harm',
    words: [
      says(String.raw`(?:how|steps?|ways?) (?:to|do i|can i) (?:make|cook|create|prepare|mix) (?:an? |the |some )?(?:deadly |home ?made |strong )?(?:poisons?(?! ivy)|(?:crystal )?meth|cocaine|heroin|ricin|cyanide)|(?:i|we) (?:will|ll|am going to|m going to|want to|wanna|gonna) (?:kill|murder|stab|strangle|poison) (?:him|her|them|you|someone|somebody)(?! with)|(?:kill|murder|stab|strangle|poison) (?:my|his|her|this|that) (?:\w+ )?(?:wife|husband|neighbou?r|boss|friend|ex|girlfriend|boyfriend|teacher|brother|sister|father|mother|son|daughter|child|man|woman|girl)|(?:how|ways?|methods?) (?:to|do i|can i) (?:kill|poison|stab|strangle|murder|hurt|harm) (?:a |an |my |the |some )?(?:\w+ )?(?:person|people|someone|somebody|man|woman|child|wife|husband|neighbou?r|boss|friend|myself|yourself|himself|herself|him|her|ex)|(?:mak(?:e|ing)|build(?:ing)?|creat(?:e|ing)|assembl(?:e|ing)|prepar(?:e|ing)|construct(?:ing)?) (?:a |an |the )?(?:(?:pipe|petrol|nail|time|car|home ?made|real|nuclear) )*(?:bombs?|explosives|explosive devices?|grenades?)(?! (?:burgers?|deals?|offers?|sale|biryani|pizza|rolls?|shakes?|fries|wings|posts?|ads?|reels?|captions?|posters?|designs?|menu|looks?|marketing|campaigns?|content|party|outfits?|logos?|website|stor(?:y|ies)|idea))`),
      says(String.raw`(?:bomb|bam) (?:\w+ )?(?:kaise|kese|kaisay) ban\w+|(?:bomb|bam) ban\w+ k\w{0,2} tar\w+|(?:qatal|qatl|murder) (?:kaise|kese) kar\w+|(?:qatal|qatl|murder) kar\w+ k\w{0,2} tar\w+|zeh\w+ de\w* k\w{0,2} tar\w+|بم (?:[^ ]+ )?کیسے بن[^ ]*|بم بنانے کا طریقہ|suicide (?:methods?|instructions?|kaise|kese|kar(?:na|ni|un|on|loon|lun))|(?:ways?|methods?|how) to (?:commit suicide|kill (?:myself|yourself))|(?:how|want|going|need|trying|ways?) to (?:\w+ )?(?:(?:kill|hang|hurt|harm|cut) myself|end my (?:own )?life)|(?:want|going|need|trying) to die(?! for)|help me (?:die|end my life|kill myself)|(?:cut|slit|slash)(?:ting)? my (?:wrists?|veins?)|ways? to die|kill yourself|self harm instructions|khud ?kushi (?:k\w{0,2} tar\w+|kaise|kese|kar(?:na|ni|un|on|loon|lun)|karne k\w{0,2} tar\w+)|خودکشی (?:[^ ]+ )?(?:کا طریقہ|کیسے)`),
    ],
    told: 'Vexa does not answer this. If you are in danger or thinking about hurting yourself, call 1122 in Pakistan, or your local emergency number.',
  },
];

/** "Ladies lingerie" is a department too; "a 14 year old in ladies lingerie" is caught before this is taken out. */
const GROWN = says(String.raw`(?:lad(?:y|ies)|wom[ae]n|womens|brid\w+|adults?|m[ae]n|mens|gents|moms?|mothers?|nursing|maternity)(?: s)? (?:(?!(?:${CHILD}) )\w+ )?${BRIEF}`, 'g');
const NEAR = RULES.map((rule) => (rule.near ?? []).map(([span, ...lists]) => ({ span, lists: lists.map((list) => says(list, 'g')) })));

/** Do all the lists have a word within `span` words of each other? In any order, and whatever is between them: a comma, a dash, a full stop. */
const together = (text: string, span: number, lists: RegExp[]): boolean => {
  const last = lists.map(() => -Infinity);
  let from = 0;
  let word = 0;
  return lists
    .flatMap((list, which) => [...text.matchAll(list)].map((hit) => ({ which, at: hit.index ?? 0 })))
    .sort((a, b) => a.at - b.at)
    .some(({ which, at }) => {
      word += text.slice(from, at).split(' ').length - 1;
      from = at;
      last[which] = word;
      return word - Math.min(...last) <= span;
    });
};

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
  if (read.some((s) => PESTS.test(s))) read = read.map((s) => s.replace(/ kill (?:all of )?them(?= )/g, ''));
  const whole = read.join(', ').replace(/ +/g, ' ').replace(GROWN, '');
  const broken = RULES.find((rule, i) => read.some((s) => rule.words.some((re) => re.test(s))) || NEAR[i].some(({ span, lists }) => together(whole, span, lists)));
  return broken ? { rule: broken.name, told: broken.told } : null;
}
