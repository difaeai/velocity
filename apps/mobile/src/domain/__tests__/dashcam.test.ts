/**
 * The dash cam's rules on the phone: how long a clip runs, when the cabin is
 * checked, and the maximum recording retention interval.
 */
import { describe, it, expect } from 'vitest';

import {
  CLIP_SECONDS,
  FIRST_CLIP_SECONDS,
  MAX_CABIN_CHECKS,
  clipSeconds,
  shouldCheckCabin,
} from '../dashcam';

describe('clipSeconds', () => {
  it('opens a ride with a short clip, so the cabin check answers in seconds', () => {
    expect(clipSeconds(0)).toBe(FIRST_CLIP_SECONDS);
    expect(clipSeconds(1)).toBe(CLIP_SECONDS);
    expect(clipSeconds(40)).toBe(CLIP_SECONDS);
  });
});

describe('shouldCheckCabin', () => {
  it('checks until somebody has been seen', () => {
    expect(shouldCheckCabin('unknown', 0)).toBe(true);
    expect(shouldCheckCabin('not_seen', 1)).toBe(true);
    expect(shouldCheckCabin('seen', 1)).toBe(false);
  });

  it('stops warning after the last allowed check', () => {
    expect(shouldCheckCabin('not_seen', MAX_CABIN_CHECKS - 1)).toBe(true);
    expect(shouldCheckCabin('not_seen', MAX_CABIN_CHECKS)).toBe(false);
  });
});
