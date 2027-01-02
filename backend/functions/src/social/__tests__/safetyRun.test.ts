/**
 * The safety check itself, run for real: the real sharp, the real ffmpeg and the real Google library, with only the
 * network faked. Every other suite puts a stand-in here, so a token that never reached Google's header went live unseen.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { GoogleAuth, OAuth2Client } from 'google-auth-library';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { generateJson } = vi.hoisted(() => ({ generateJson: vi.fn() }));
vi.mock('../engine', async (load) => ({ ...(await load<typeof import('../engine')>()), generateJson }));

import { ffmpegPath } from '../reel';
import { inspectImage, inspectVideo } from '../safety';

const clean = { adult: 'VERY_UNLIKELY', racy: 'UNLIKELY', violence: 'UNLIKELY' };
let seen: { token: string; features: string[] }[] = [];
/** What Google answers to the next pictures, by the order they arrive. */
type Answer = { status?: number; safe?: Record<string, string>; text?: string; faces?: number };
let answer: (nth: number) => Answer;
/** The same by what the picture shows, where that is the point. */
let judge: ((jpeg: Buffer) => Promise<Answer>) | null = null;

const asked = () => generateJson.mock.calls.map(([req]) => JSON.parse((req as { prompt: string }).prompt).content as string);

let film: Buffer;
let picture: Buffer;

beforeAll(async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'safety-run-'));
  const file = path.join(dir, 'film.mp4');
  execFileSync(ffmpegPath(), ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=teal:s=180x320:d=12', '-pix_fmt', 'yuv420p', file]);
  film = readFileSync(file);
  rmSync(dir, { recursive: true, force: true });
  picture = await sharp({ create: { width: 64, height: 64, channels: 3, background: 'teal' } }).png().toBuffer();

  const client = new OAuth2Client();
  client.setCredentials({ access_token: 'a-real-token', expiry_date: Date.now() + 3_600_000 });
  vi.spyOn(GoogleAuth.prototype, 'getClient').mockResolvedValue(client as never);
  vi.stubGlobal('fetch', async (_url: string, init: { headers: Record<string, string>; body: string }) => {
    const [request] = JSON.parse(init.body).requests as { image: { content: string }; features: { type: string }[] }[];
    const nth = seen.length;
    seen.push({ token: init.headers.authorization, features: request.features.map((f) => f.type) });
    const { status = 200, safe = clean, text, faces = 0 } = judge ? await judge(Buffer.from(request.image.content, 'base64')) : answer(nth);
    const body = {
      responses: [{ safeSearchAnnotation: safe, textAnnotations: text ? [{ description: text }] : [], faceAnnotations: Array(faces).fill({}) }],
    };
    return new Response(JSON.stringify(body), { status });
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

beforeEach(() => {
  seen = [];
  answer = () => ({});
  judge = null;
  generateJson.mockReset().mockResolvedValue({ data: { allowed: true, category: 'none' }, sources: [] });
});

describe('inspectImage', () => {
  it('asks Google with the token itself, and the model about the words', async () => {
    answer = () => ({ text: 'Eid sale\n20% off' });
    await inspectImage(picture);
    expect(seen).toEqual([{ token: 'Bearer a-real-token', features: ['SAFE_SEARCH_DETECTION', 'TEXT_DETECTION', 'FACE_DETECTION'] }]);
    expect(asked()).toEqual(['Eid sale\n20% off']);
  });

  it('refuses a face, an unsafe picture, unsafe words, and a check that could not run', async () => {
    answer = () => ({ faces: 1 });
    await expect(inspectImage(picture)).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringContaining('identifiable people') });
    answer = () => ({ safe: { ...clean, racy: 'LIKELY' }, faces: 1 });
    await expect(inspectImage(picture)).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringContaining('cannot use this content') });
    answer = () => ({ text: 'words' });
    generateJson.mockResolvedValueOnce({ data: { allowed: false, category: 'hate_or_harassment' }, sources: [] });
    await expect(inspectImage(picture)).rejects.toMatchObject({ code: 'permission-denied' });
    answer = () => ({ status: 401 });
    await expect(inspectImage(picture)).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('inspectVideo', () => {
  it('looks at every frame, and asks the model once about all the words', async () => {
    answer = (nth) => ({ text: nth < 3 ? 'Late again?\nVELOCITY' : 'Share the ride\nVELOCITY', faces: 1 });
    await inspectVideo(film);
    expect(seen.length).toBeGreaterThanOrEqual(5);
    expect(seen.every((s) => !s.features.includes('FACE_DETECTION'))).toBe(true);
    expect(asked()).toEqual(['Late again?\nVELOCITY\nShare the ride']);
  });

  it('leaves the words of our own film alone, and still looks at every frame', async () => {
    answer = () => ({ text: 'never read' });
    await inspectVideo(film, { readText: false });
    expect(seen.length).toBeGreaterThanOrEqual(5);
    expect(seen.every((s) => s.features.join() === 'SAFE_SEARCH_DETECTION')).toBe(true);
  });

  it('says at which second a film was refused', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'safety-run-'));
    const file = path.join(dir, 'turns-red.mp4');
    const colour = (c: string) => ['-f', 'lavfi', '-i', `color=c=${c}:s=180x320:d=6:r=30`];
    execFileSync(ffmpegPath(), ['-v', 'error', ...colour('teal'), ...colour('red'), '-filter_complex', 'concat=n=2', '-pix_fmt', 'yuv420p', file]);
    const turnsRed = readFileSync(file);
    rmSync(dir, { recursive: true, force: true });
    judge = async (jpeg) => ((await sharp(jpeg).stats()).dominant.r > 200 ? { safe: { ...clean, racy: 'LIKELY' } } : {});
    // Red from the sixth second on: the picture taken for 4 to 6 is still teal, the next one shows the seventh.
    await expect(inspectVideo(turnsRed)).rejects.toMatchObject({ code: 'permission-denied', details: { second: 7 } });
  });

  it('refuses the film for one bad frame', async () => {
    answer = (nth) => (nth === 4 ? { safe: { ...clean, adult: 'POSSIBLE' } } : {});
    await expect(inspectVideo(film)).rejects.toMatchObject({ code: 'permission-denied' });
    expect(generateJson).not.toHaveBeenCalled();
  });
});
