/**
 * The ride dash cam's retention and storage-token rules.
 *
 * Pure, so they can be tested without a bucket, a trip or a clock. The
 * machinery that applies them is trips/dashcam.ts; the camera itself is the
 * driver's phone (apps/mobile/src/ui/DashCam.tsx).
 */

/** How long a ride's video outlives the ride. The promise made to everyone in the car. */
export const DASHCAM_KEEP_MS = 24 * 60 * 60 * 1000;

const CLIP_FILE = /^(\d{13})\.mp4$/;

/** A clip's start time, from its object name (`…/{startedAtMs}.mp4`). Null for anything else. */
export function clipStartedAt(objectName: string): number | null {
  const m = CLIP_FILE.exec(objectName.slice(objectName.lastIndexOf('/') + 1));
  return m ? Number(m[1]) : null;
}

/**
 * When a ride's video is deleted: 24 hours after the ride ended.
 *
 * A ride that never formally ended — the driver's phone died, the trip was
 * force-closed — has no end to count from, so its last clip stands in for one:
 * the video still goes, a day after the camera last saw anything. Null only
 * when there is neither, which means there is nothing to delete.
 */
export function dashcamExpiresAt(completedAtMs: number | null, newestClipMs: number | null): number | null {
  const end = completedAtMs ?? newestClipMs;
  return end === null ? null : end + DASHCAM_KEEP_MS;
}

/** Removes the bearer download token while preserving other object metadata. */
export function withoutDashcamDownloadToken(
  metadata: Record<string, string> | undefined,
): Record<string, string> {
  const safe = { ...(metadata ?? {}) };
  delete safe.firebaseStorageDownloadTokens;
  return safe;
}

export function nextDashcamSweepBatch<T extends { key: string }>(
  rides: readonly T[],
  lastRideKey: string | null,
  limit: number,
): T[] {
  const ordered = [...rides].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  if (ordered.length === 0 || limit <= 0) return [];
  let start = lastRideKey === null
    ? 0
    : ordered.findIndex((ride) => ride.key > lastRideKey);
  if (start < 0) start = 0;
  return [...ordered.slice(start), ...ordered.slice(0, start)].slice(0, limit);
}
