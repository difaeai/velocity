import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { refuseContent, SAFETY_RULES } from '../safeContent';

const app = join(__dirname, '../../../../../apps/vexa');
/** The sentences the phone's build check runs too. Add one here whenever a shop is refused, or something bad gets through. */
const { refuse, allow } = JSON.parse(readFileSync(join(app, 'scripts/safety-cases.json'), 'utf8')) as { refuse: Record<string, string[]>; allow: string[] };

describe('what Vexa will not write', () => {
  it('refuses each of these, by the rule it breaks', () => {
    expect(Object.keys(refuse)).toEqual(SAFETY_RULES);
    for (const [rule, texts] of Object.entries(refuse)) for (const text of texts) expect([text, refuseContent(text)?.rule]).toEqual([text, rule]);
  });
  it('leaves a real shop alone: striped shirts, a hot sale on kids clothes, nude heels', () => {
    expect(allow.filter((text) => refuseContent(text))).toEqual([]);
  });
  it('is the same on the phone', () => {
    const rules = (file: string) => file.slice(file.indexOf('const CHILD =')).replace(/\r/g, '').trim();
    expect(rules(readFileSync(join(app, 'src/safety.ts'), 'utf8'))).toBe(rules(readFileSync(join(__dirname, '../safeContent.ts'), 'utf8')));
  });
  it('does not hang on a long text made to be slow', () => {
    const from = Date.now();
    for (const word of ['kid sexy ', 'her nude , ', 'kill all ', 'remove her ']) refuseContent(word.repeat(6000));
    expect(Date.now() - from).toBeLessThan(2000);
  });
});
