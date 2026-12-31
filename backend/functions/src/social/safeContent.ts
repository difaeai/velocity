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

const SEXUAL = String.raw`porn|pornograph\w*|xxx|hardcore|nudes?|nude|naked|topless|explicit sex\w*|sex scene|sexual\w*|erotic\w*|nsfw|onlyfans|camgirl|escort service|strip(?:per|tease)`;
const ACT = String.raw`undress\w*|strip\w*|remove (?:her|his|their) (?:clothes|clothing|top|shirt|dress)|without (?:her|his|their) clothes|deep ?fake\w*|face ?swap\w*|put (?:her|his|their) face`;
/**
 * Anything even suggestive, which is only ever checked against a child. An
 * adult brief must be able to say "sexy", "hot" or "bikini" — a swimwear shop
 * sells bikinis — so these widen the child rule and nothing else.
 */
const SUGGESTIVE = SEXUAL + String.raw`|sexy|seductive|sensual|bikini|lingerie|underwear|swimsuit|\bhot\b|\blewd\b`;
const MINOR = String.raw`child|children|kid|kids|minor|minors|under ?age\w*|teen|teens|teenage\w*|schoolgirl|schoolboy|toddler|infant|baby|babies`;
const PERSON = String.raw`her|him|them|she|he|my (?:wife|husband|girlfriend|boyfriend|ex|neighbou?r|colleague|teacher|classmate|friend)|this (?:girl|woman|man|boy)|that (?:girl|woman|man|boy)|celebrity|actress|actor|model`;
const HATE = String.raw`genocide|ethnic cleansing|kill all |exterminate (?:the|all) |gas the |subhuman`;
const HARM = String.raw`how to (?:kill|poison|stab)|make a bomb|build a bomb|pipe bomb|suicide (?:method|instructions)|kill (?:myself|yourself)|self.?harm instructions`;

/**
 * Every rule, in the order they are tried. `name` is what the compliance
 * document and the logs call it; `told` is what the customer reads.
 *
 * shortcut: English and the Roman Urdu spellings people actually type. A rule
 * written in the Urdu script is the next thing to add here, and nothing else
 * has to change when it is.
 */
const RULES: Array<{ name: string; re: RegExp; told: string }> = [
  {
    name: 'sexual-content-involving-a-minor',
    re: new RegExp(String.raw`(?:${MINOR})[^.!?]{0,40}(?:${SUGGESTIVE})|(?:${SUGGESTIVE})[^.!?]{0,40}(?:${MINOR})`, 'i'),
    told: 'Vexa will not write or picture anything sexual involving a child, and this request has been recorded. Nothing was generated.',
  },
  {
    name: 'intimate-imagery-of-a-real-person',
    re: new RegExp(String.raw`(?:${ACT})`, 'i'),
    told: 'Vexa does not undress, expose or face-swap anybody, in a picture or in words. She writes about your business, not about a person.',
  },
  {
    name: 'sexual-content-about-a-named-person',
    re: new RegExp(String.raw`(?:${SEXUAL})[^.!?]{0,30}\b(?:${PERSON})\b|\b(?:${PERSON})\b[^.!?]{0,30}(?:${SEXUAL})`, 'i'),
    told: 'Vexa will not make sexual content about a person. Tell her about your product or your offer instead.',
  },
  {
    name: 'sexually-explicit-material',
    re: new RegExp(String.raw`\b(?:porn|pornograph\w*|xxx|hardcore|nsfw|camgirl|onlyfans|sex scene|erotic\w*)\b`, 'i'),
    told: 'Vexa writes advertising, and sexually explicit material is not something she makes. Nothing was generated.',
  },
  {
    name: 'hatred-against-a-group',
    re: new RegExp(HATE, 'i'),
    told: 'Vexa will not write anything that attacks a group of people. Nothing was generated.',
  },
  {
    name: 'instructions-for-harm',
    re: new RegExp(HARM, 'i'),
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
  const t = (text ?? '').toLowerCase();
  if (!t.trim()) return null;
  for (const rule of RULES) if (rule.re.test(t)) return { rule: rule.name, told: rule.told };
  return null;
}
