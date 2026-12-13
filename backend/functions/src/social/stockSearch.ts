/**
 * What to ask a stock library for.
 *
 * Its own file, with nothing imported into it, because both halves of the desk
 * need it and neither should have to import the other: `reel.ts` turns a
 * writer's scene into the clip behind a beat, and `footage.ts` turns one into
 * the photograph under a card. It used to be two functions — this one for
 * photographs and a six-raw-words one for clips — which is why a scene written
 * as "a driver counting cash, close up" searched for "close up" and the reel
 * came back with a stranger's hands and no driver.
 *
 * Pure, and the only thing in the pipeline that decides which picture the
 * owner's business is shown with.
 */

/**
 * Phrases that describe the camera rather than what is in front of it, removed
 * whole before the word list below sees them.
 *
 * Single words cannot do this job on their own: "point of view" survives as
 * "point", and "cut to" as "cut", and both then go into the search as subjects.
 * Longest first, so "close up" is removed before "up" could be.
 */
const CRAFT = [
  'over the shoulder', 'point of view', 'text on screen', 'on screen text', 'talking head',
  'establishing shot', 'slow motion', 'time lapse', 'low angle', 'high angle', 'wide shot',
  'close up', 'cut to', 'b roll', 'voice over',
];

/**
 * The words that carry no picture: grammar, the vocabulary of art direction
 * itself, and the vaguely cinematic.
 */
const STOP = new Set(
  (
    'a an the and or of in on at to for with from by into over under near his her their its our your my this that ' +
    'is are was be being while who what which as it he she they we you i close up wide shot frame camera lens ' +
    'light lit golden hour daylight natural soft shallow depth field focus background foreground photo photograph image ' +
    'picture shows showing seen view angle portrait landscape vertical horizontal style editorial cinematic real ' +
    // Added when the clip search was brought onto this function: words a writer
    // reaches for that no library indexes, and the rest of the craft vocabulary.
    'slow motion slowly quickly suddenly finally very really just then something someone ' +
    'beautiful nice good great perfect amazing closeup broll pov montage cutaway zoom pan tilt dolly crane scene shot'
  ).split(' '),
);

/**
 * An art direction, or a reel's scene, cut down to what a stock search actually
 * matches: the nouns and verbs, four at most. Pure.
 *
 * "A driver counting cash on his bonnet at dusk, close up" searched as written
 * finds nothing and falls through to the generic clip every reel then shares;
 * "driver counting cash bonnet" finds a driver.
 *
 * Four, not five or six: every extra term narrows the library further, so four
 * nouns find more than a sentence does. And a scene with nothing concrete left
 * in it returns an empty string rather than a search for "relief finally" —
 * the caller then falls through to its own fallback, which pictures the right
 * business instead of an abstract picture of the wrong thing.
 *
 * This is the one place either kind of search is decided. It used to be two:
 * this function for photographs and a six-raw-words one in footage.ts for video
 * clips, which is why reels came back with a stranger's hands and no driver.
 */
export function stockQuery(scene: string, words = 4): string {
  let text = ` ${scene.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ')} `;
  for (const term of CRAFT) text = text.split(` ${term} `).join(' ');
  return text
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w))
    .slice(0, words)
    .join(' ');
}
