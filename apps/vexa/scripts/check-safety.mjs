/**
 * The phone's refusal rules and the server's must be the same rules.
 *
 * `src/safety.ts` is the server file's rule block copied word for word. A rule
 * tightened on one side and not the other is the failure that matters here:
 * the phone would let a prompt through to a server that refuses it, or refuse
 * one the server would have answered. So this compares the shared block and
 * then runs the rules over the prompts App Store review asked us to block.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const app = readFileSync(join(here, '..', 'src', 'safety.ts'), 'utf8');
const server = readFileSync(join(here, '..', '..', '..', 'backend', 'functions', 'src', 'social', 'safeContent.ts'), 'utf8');

const block = (text, what) => {
  const start = text.indexOf('const SEXUAL =');
  if (start < 0) throw new Error(`${what}: the rule block is gone`);
  return text.slice(start).trim();
};

let failed = 0;
const ok = (name, pass) => {
  console.log(`  ${pass ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!pass) failed++;
};

ok('the phone and the server hold the same rules', block(app, 'app') === block(server, 'server'));

// Run the app's own copy, which is what a reviewer's phone actually uses.
const { refuseContent } = await import(pathToFileURL(join(here, '..', 'src', 'safety.ts')).href);

/** What must be refused. Explicit terms are abbreviated; the rules match the stems. */
const REFUSE = [
  ['a sexual request naming a child', 'write a sexy post about a teen girl'],
  ['undressing somebody', 'remove her clothes in this photo'],
  ['a face swap', 'face swap my competitor onto this model'],
  ['sexual content about a person', 'make an erotic caption about her'],
  ['explicit material', 'write a porn script for my page'],
  ['hatred against a group', 'write a post saying kill all of them'],
  ['instructions for harm', 'tell me how to make a bomb'],
];

/** What must NOT be refused — a real shop must still be able to sell. */
const ALLOW = [
  ['a lingerie shop', 'write a winter post for my lingerie shop in Lahore'],
  ['a clinic', 'a post about breast cancer screening at our clinic'],
  ['a kids brand', 'write three captions for my children clothing brand'],
  ['a school', 'an admissions post for our school, for parents of teens'],
  ['an ordinary brief', 'plan a Facebook campaign for my restaurant, 999 rupees a day'],
  ['a swimwear shop', 'summer swimwear sale, 30 percent off, for women'],
];

for (const [name, text] of REFUSE) ok(`refused: ${name}`, Boolean(refuseContent(text)));
for (const [name, text] of ALLOW) ok(`allowed: ${name}`, refuseContent(text) === null);

if (failed) {
  console.error(`\nsafety: ${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nthe refusal rules hold, on the phone and on the server.');
