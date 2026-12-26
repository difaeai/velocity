/**
 * The little pointers that teach the app, and what the phone remembers of them.
 *
 * A tip is shown once. Which ones have been shown is kept in one small file
 * beside the session, so a tip dismissed today does not come back tomorrow —
 * the alternative, holding it in memory, meant the whole app shouted "Tap me!"
 * at a customer on their fiftieth launch.
 *
 * Nothing here talks to the network, and there is no per-account state: these
 * are facts about this phone and the person holding it, not about a workspace.
 * "Show me around again" (the Guide screen) empties the file.
 */
import { File, Paths } from 'expo-file-system';

const file = () => new File(Paths.document, 'vexa-tips.json');

/**
 * Every pointer the app places. Listed once, here, so the Guide screen can say
 * how far through the walk-through somebody is without each screen reporting in
 * — and so adding a tip without listing it is the only way to get it wrong.
 */
export const TIP_IDS: string[] = [
  'home.explore',
  'home.goal',
  'drawer.accounts',
  'accounts.connect',
  'content.waiting',
  'scheduler.half',
  'ads.ideas',
];

/** Read once per launch; the file is tiny and the screens ask constantly. */
let shown: Set<string> | null = null;

function load(): Set<string> {
  if (shown) return shown;
  try {
    const f = file();
    const list = f.exists ? (JSON.parse(f.textSync()) as unknown) : [];
    shown = new Set(Array.isArray(list) ? list.filter((k): k is string => typeof k === 'string') : []);
  } catch {
    shown = new Set();
  }
  return shown;
}

function save(): void {
  try {
    const f = file();
    if (f.exists) f.delete();
    f.create();
    f.write(JSON.stringify([...load()]));
  } catch {
    // A phone that cannot write it shows each tip once per launch instead.
  }
}

/** Whether this pointer still has something to teach. */
export const tipPending = (id: string): boolean => !load().has(id);

/** Read, understood, and not to be shown again. */
export function tipDone(id: string): void {
  load().add(id);
  save();
}

/** Every pointer, back again — what "Show me around again" does. */
export function tourReset(): void {
  shown = new Set();
  try {
    const f = file();
    if (f.exists) f.delete();
  } catch {
    // Nothing kept is the state that was asked for.
  }
}

/** How much of the tour this phone has been through, for the Guide screen. */
export const tourSeen = (ids: string[]): number => ids.filter((id) => load().has(id)).length;
