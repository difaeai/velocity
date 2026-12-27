/**
 * Dash cam retention, storage-token revocation, and proof watermark helpers.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

import { getDashcamClips, getDashcamProof, proofFilter } from '../dashcam';
import { makeReq } from '../../travelMate/__tests__/helpers';
import {
  DASHCAM_KEEP_MS,
  clipStartedAt,
  dashcamExpiresAt,
  nextDashcamSweepBatch,
  withoutDashcamDownloadToken,
} from '../../domain/dashcam';

const T = 1_760_000_000_000;

function asRole<TData>(data: TData, uid: string, role: string): CallableRequest<TData> {
  const req = makeReq(data, uid);
  (req.auth!.token as unknown as Record<string, unknown>).role = role;
  return req;
}

describe('company-only playback callables', () => {
  it('rejects both riders and drivers before looking up a trip', async () => {
    for (const role of ['passenger', 'driver']) {
      await expect(getDashcamClips.run(asRole({ tripId: 'trip-1' }, `${role}-1`, role)))
        .rejects.toThrow(/admin.*role/i);
      await expect(getDashcamProof.run(asRole({ tripId: 'trip-1', clip: `${T}.mp4` }, `${role}-1`, role)))
        .rejects.toThrow(/admin.*role/i);
    }
  });
});

describe('clipStartedAt', () => {
  it('reads the start time out of the object name', () => {
    expect(clipStartedAt(`dashcam/d1/t1/${T}.mp4`)).toBe(T);
    expect(clipStartedAt(`${T}.mp4`)).toBe(T);
  });

  it('refuses anything that is not a clip the phone named', () => {
    expect(clipStartedAt(`dashcam/d1/t1/${T}.mov`)).toBeNull();
    expect(clipStartedAt('dashcam/d1/t1/123.mp4')).toBeNull();
    expect(clipStartedAt(`dashcam/d1/t1/${T}.mp4.html`)).toBeNull();
  });
});

describe('dashcamExpiresAt', () => {
  it('is a day after the ride ended', () => {
    expect(dashcamExpiresAt(T, T + 5 * 60_000)).toBe(T + DASHCAM_KEEP_MS);
  });

  it('counts from the last clip when the ride never formally ended', () => {
    expect(dashcamExpiresAt(null, T)).toBe(T + DASHCAM_KEEP_MS);
  });

  it('has nothing to say when there is no end and no clip', () => {
    expect(dashcamExpiresAt(null, null)).toBeNull();
  });
});

describe('withoutDashcamDownloadToken', () => {
  it('removes bearer access while preserving unrelated metadata', () => {
    expect(withoutDashcamDownloadToken({
      firebaseStorageDownloadTokens: 'secret-token',
      source: 'driver-upload',
    })).toEqual({ source: 'driver-upload' });
  });
});

describe('nextDashcamSweepBatch', () => {
  const rides = ['d1/t1', 'd1/t2', 'd2/t1', 'd3/t1'].map((key) => ({ key }));

  it('starts after the saved cursor and wraps so every ride is eventually visited', () => {
    expect(nextDashcamSweepBatch(rides, 'd1/t2', 2).map((ride) => ride.key))
      .toEqual(['d2/t1', 'd3/t1']);
    expect(nextDashcamSweepBatch(rides, 'd3/t1', 2).map((ride) => ride.key))
      .toEqual(['d1/t1', 'd1/t2']);
  });

  it('continues from the next key if the cursor ride was deleted', () => {
    expect(nextDashcamSweepBatch(rides, 'd1/t1-removed', 2).map((ride) => ride.key))
      .toEqual(['d1/t2', 'd2/t1']);
  });
});

describe('the travel-proof watermark', () => {
  const bin = (() => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('ffmpeg-static') as string;
    } catch {
      return '';
    }
  })();

  it.skipIf(!bin || !existsSync(bin))('burns into a clip with the bundled ffmpeg and fonts', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'proof-test-'));
    try {
      const texts = { tile: path.join(dir, 't.txt'), heading: path.join(dir, 'h.txt'), sub: path.join(dir, 's.txt') };
      writeFileSync(texts.tile, 'VELOCITY RIDES TRAVEL PROOF');
      writeFileSync(texts.heading, 'VELOCITY RIDES · TRAVEL PROOF');
      writeFileSync(texts.sub, '25 Oct 2026, 10:42 pm PKT');
      const out = path.join(dir, 'out.mp4');
      execFileSync(bin, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=480x854:r=12:d=1',
        '-filter_complex', proofFilter(texts), '-map', '[out]', '-c:v', 'libx264', '-preset', 'ultrafast', out]);
      expect(statSync(out).size).toBeGreaterThan(1000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
