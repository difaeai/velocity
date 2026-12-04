type Participant = { id: string; name: string };
const topics = [
  ['ads', /\b(ads?|adverts?|advertis\w*|adspend|roas|cpm|ctr|cpc|ppc|paid media|media buy|cost per click|ad spend|campaign budget|isht[ihe]+ar\w*)\b|اشتہار|اشتہارات|ایڈز|विज्ञापन|ऐड्स/iu],
  ['sales', /\b(sales?|leads?|buyers?|customers?|outreach|pipeline|prospects?|deals?|revenue|orders?|bikri|farokht)\b|سیلز|فروخت|گاہک|बिक्री|सेल्स/iu],
  ['research', /\b(research|competitor\w*|market analysis|market trends?|market size|audience insights?|tehqeeq|tahqeeq)\b|ریسرچ|تحقیق|रिसर्च/iu],
  ['content', /\b(content|reels?|captions?|scripts?|creatives?|videos?|posts?|copywriting|copywriter|editorial|calendar)\b|کانٹینٹ|مواد|ریلز|कंटेंट|रील/iu],
] as const;

// An absent audience belongs to an older client which expects every speaker.
export function knownSpeakers(text: string, audience: string | undefined, people: Participant[]): string[] | null {
  if (!audience || audience === 'all') return people.map(p => p.id);
  if (audience !== 'auto') return people.some(p => p.id === audience) ? [audience] : [];
  if (/\b(everyone|everybody|all (?:the )?(?:teams?|agents?)|whole team|each team|sab (?:log|teams?|batao)|sari teams?)\b|تمام ٹیم|سب ٹیم/i.test(text)) return people.map(p => p.id);
  const words = ' ' + text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim() + ' ';
  const named = people.filter(p => /^(staff|caller)-/.test(p.id) && words.includes(' ' + p.name.toLowerCase().trim() + ' '));
  if (named.length) return named.map(p => p.id);
  const matches = topics.filter(([,pattern]) => pattern.test(text));
  return matches.length ? matches.map(([id]) => id) : null;
}
