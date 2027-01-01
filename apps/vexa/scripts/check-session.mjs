/**
 * Checks the part of staying signed in that is a decision rather than a screen.
 *
 * Three of these are the difference between an app that remembers you and one
 * that locks you out of your own account:
 *   - a refusal from Google throws the token away, so a revoked session ends;
 *   - a dead network does NOT, so opening the app on a plane is not a logout;
 *   - what gets written down is the refresh token and nothing else — no ID
 *     token, no password, nothing that is any use to somebody reading the file.
 *
 * `expo-file-system` is faked in memory and `fetch` is stubbed, so this runs on
 * a laptop with no phone and no network. Run it with `npm run check`.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const out = join(process.cwd(), '.session-check');
rmSync(out, { recursive: true, force: true });

try {
  // node runs the compiler directly: spawning npx.cmd is a Windows trap
  execFileSync(
    process.execPath,
    [
      join('node_modules', 'typescript', 'bin', 'tsc'),
      'src/session.ts',
      'src/tour.ts',
      '--ignoreConfig',
      '--outDir',
      out,
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--moduleResolution',
      'node',
      '--skipLibCheck',
      '--esModuleInterop',
    ],
    { stdio: 'pipe' },
  );
} catch (e) {
  // tsc warns about a deprecated flag on exit 2 but still emits; a missing
  // module here is expected, because expo-file-system is faked below.
  const said = String(e.stdout ?? '');
  if (!said.includes('TS5107') && !said.includes('expo-file-system')) console.error(said || e.message);
}

/* ── one in-memory disk, standing in for the phone's document directory ── */

const disk = new Map();

mkdirSync(join(out, 'node_modules', 'expo-file-system'), { recursive: true });
writeFileSync(join(out, 'node_modules', 'expo-file-system', 'package.json'), JSON.stringify({ name: 'expo-file-system', main: 'index.js' }));
writeFileSync(
  join(out, 'node_modules', 'expo-file-system', 'index.js'),
  `const disk = global.__vexaDisk;
   class File {
     constructor(dir, name) { this.key = name; }
     get exists() { return disk.has(this.key); }
     create() { disk.set(this.key, ''); }
     write(text) { disk.set(this.key, String(text)); }
     textSync() { if (!disk.has(this.key)) throw new Error('no such file'); return disk.get(this.key); }
     delete() { disk.delete(this.key); }
   }
   module.exports = { File, Directory: File, Paths: { document: '/doc', cache: '/cache' } };`,
);
global.__vexaDisk = disk;

/* ── what the network is doing this time ── */

let reply = () => { throw new Error('no fetch stubbed'); };
global.fetch = async (url, init) => reply(String(url), init);

const refreshed = (body) => ({
  ok: true,
  json: async () => body,
});
const refused = (message) => ({
  ok: false,
  json: async () => ({ error: { message } }),
});

const { keepSession, forgetSession, hasSession, resumeSession } = await import(pathToFileURL(join(out, 'session.js')).href);
const tour = await import(pathToFileURL(join(out, 'tour.js')).href);

let wrong = 0;
const is = (what, got, want) => {
  if (got !== want) {
    wrong += 1;
    console.log(`WRONG  ${what}\n       expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }
};

const ACCOUNT = {
  uid: 'u1',
  email: 'owner@example.com',
  idToken: 'id-token-that-must-not-be-written-down',
  refreshToken: 'refresh-1',
  emailVerified: true,
  wid: 'ws1',
  atMs: Date.now(),
};

/* 1. Nothing kept yet. */
is('hasSession() on a fresh phone', hasSession(), false);
is('resumeSession() on a fresh phone', await resumeSession(), null);

/* 2. What a sign-in writes down, and what it must not. */
keepSession(ACCOUNT);
is('hasSession() after a sign-in', hasSession(), true);
const written = JSON.parse(disk.get('vexa-session.json'));
is('the ID token is not written down', JSON.stringify(written).includes(ACCOUNT.idToken), false);
is('the refresh token is', written.refreshToken, 'refresh-1');
is('and who it belongs to', written.uid, 'u1');
is('nothing else is', Object.keys(written).sort().join(','), 'email,refreshToken,uid');

/* 3. A launch that works: the kept token buys a fresh session. */
reply = (url) =>
  url.includes('securetoken')
    ? refreshed({ id_token: 'fresh-id', refresh_token: 'refresh-2' })
    : refreshed({ users: [{ localId: 'u1', email: 'owner@example.com', emailVerified: true, customAttributes: '{"ws":"ws1"}' }] });
const back = await resumeSession();
is('a resumed launch knows who it is', back?.uid, 'u1');
is('with a fresh ID token', back?.idToken, 'fresh-id');
is('and the workspace off the claims', back?.wid, 'ws1');
is('the session is still kept', hasSession(), true);

/* 4. Offline must never be a logout. */
keepSession({ ...ACCOUNT, refreshToken: 'refresh-3' });
reply = () => {
  throw new TypeError('Network request failed');
};
is('an offline launch signs nobody in', await resumeSession(), null);
is('but it keeps the session for next time', hasSession(), true);

/* 5. A refusal is: the token is dead and the sign-in screen is the answer. */
reply = (url) => (url.includes('securetoken') ? refused('TOKEN_EXPIRED') : refused('TOKEN_EXPIRED'));
is('a revoked token signs nobody in', await resumeSession(), null);
is('and is thrown away', hasSession(), false);

/* 6. A session with no refresh token is no session. */
keepSession({ ...ACCOUNT, refreshToken: '' });
is('an account with no refresh token is not kept', hasSession(), false);

/* 7. Logging out leaves nothing. */
keepSession(ACCOUNT);
forgetSession();
is('logout leaves nothing behind', hasSession(), false);

/* 8. The pointers: shown once, and brought back on request. */
is('a new pointer is pending', tour.tipPending('home.explore'), true);
tour.tipDone('home.explore');
is('a read pointer is not', tour.tipPending('home.explore'), false);
is('and it is written down', disk.has('vexa-tips.json'), true);
is('the Guide can count it', tour.tourSeen(tour.TIP_IDS), 1);
tour.tourReset();
is('“show me around again” brings it back', tour.tipPending('home.explore'), true);
is('and counts nothing read', tour.tourSeen(tour.TIP_IDS), 0);

rmSync(out, { recursive: true, force: true });

if (wrong) {
  console.error(`\n${wrong} wrong.`);
  process.exit(1);
}
console.log('session + tour: all good.');
