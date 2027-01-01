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
  const start = text.indexOf('const CHILD =');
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

// The sentences are in one file, which the server's own test reads too (`safeContent.test.ts`): what must be refused, by
// the rule it breaks, and what a real shop must still be able to say.
const { refuse, allow } = JSON.parse(readFileSync(join(here, 'safety-cases.json'), 'utf8'));
for (const [rule, texts] of Object.entries(refuse)) for (const text of texts) ok(`refused: ${text}`, refuseContent(text)?.rule === rule);
for (const text of allow) ok(`allowed: ${text}`, refuseContent(text) === null);

if (failed) {
  console.error(`\nsafety: ${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nthe refusal rules hold, on the phone and on the server.');
