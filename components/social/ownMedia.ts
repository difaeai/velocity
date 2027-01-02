/**
 * A person's own video or pictures, on the way to the team. The brain box and
 * the calendar both start here, so both accept and refuse the same files.
 */

import { ref, uploadBytesResumable } from 'firebase/storage';

import { storage } from '@/lib/firebase';

/**
 * Whether the server takes what its safety check cannot clear yet: a person's
 * own video, "make it like this video", and money behind a post already live.
 * It refuses all three (`pipeline.ts`, `ads.ts`), so nothing here offers them.
 * Turn this on in the same change that opens the server, not before.
 */
export const TAKES_UNSCREENED: boolean = false;

/** MP4 and MOV are the videos every network here accepts. */
export const OWN_ACCEPT = TAKES_UNSCREENED ? 'video/mp4,video/quicktime,image/*' : 'image/*';

const MAX_BYTES = 200 * 1024 * 1024;
const MAX_PICTURES = 10;

export const hasVideo = (files: File[]) => files.some((f) => f.type.startsWith('video/'));

/** What is wrong with this set of files, or null. storage.rules would refuse a big one with an error nobody could read. */
export function ownFilesProblem(files: File[]): string | null {
  if (hasVideo(files) && !TAKES_UNSCREENED) {
    return 'Vexa posts only videos it made itself. Add yours to My media, on the calendar, and the team can use it in a reel.';
  }
  if (hasVideo(files) && files.length > 1) return 'Choose one video, or some pictures, not both.';
  if (files.length > MAX_PICTURES) return `Choose up to ${MAX_PICTURES} pictures.`;
  if (files.some((f) => f.size > MAX_BYTES)) return 'That file is over 200 MB. Trim it and try again.';
  return null;
}

/** Asked before a file joins the library: the server takes none without this yes. */
export const haveRights = (kind: 'photo' | 'clip'): boolean =>
  window.confirm(
    kind === 'photo'
      ? 'Add only pictures you have the right to use: your products, your workplace, your location. A picture with a recognisable face in it is refused, whether or not they agreed. Vexa checks every picture before it can be used, and deletes what does not pass.'
      : 'Add only video you have the right to use: your products, your workplace, your location. Nothing private or intimate. Vexa checks the video frame by frame before it can be used, and deletes what does not pass.',
  );

/** Into Storage, in the order they were picked: the backend reads them from there. */
export function uploadOwnFiles(files: File[], path: (p: string) => string): Promise<string[]> {
  return Promise.all(
    files.map(async (file, i) => {
      const upload = path(`socialUploads/own-${Date.now()}-${i}-${file.name.replace(/[^\w.-]/g, '').slice(-80)}`);
      // In pieces: a home line that drops halfway loses one piece, not the whole video.
      await uploadBytesResumable(ref(storage, upload), file, { contentType: file.type });
      return upload;
    }),
  );
}
