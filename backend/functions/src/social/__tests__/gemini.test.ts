/**
 * Gemini's free tier — the engine that put the market read back.
 *
 * Four things here are worth a test and none of them is about the writing.
 *
 * **It must actually be grounded, and it must report what it read.** This is
 * the only free engine that can search, which is the entire reason it exists
 * and sits above the other one. So the request has to carry the search tool
 * and the reply has to come back with the pages it cited and the queries it
 * ran — `research.ts` stores both next to the script, and a read with no
 * sources is indistinguishable from an invented one.
 *
 * **A grounded call must reach a model this key may search on.** Which one that
 * is depends on the key: a free one may on 2.5 Flash-Lite alone, a new project
 * on everything but that. In December 2026 the one model named here was retired
 * and every search was refused for weeks.
 *
 * **JSON mode is never asked for**: the bare shape is refused with a 400.
 *
 * **Nothing but the model's own output may become the post.** A reply is a
 * list of steps: the searches, their results, then the answer. A walker that
 * scoops up every step with text in it would publish a thought summary.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { geminiReady, geminiText, resolveGeminiModel } from '../gemini';
import { activeEngine } from '../engine';
import { DEFAULT_GEMINI_MODEL, GROUNDED_GEMINI_MODELS } from '../types';

const saved = {
  gemini: process.env.GEMINI_KEY_RESEARCH,
  anthropic: process.env.ANTHROPIC_API_KEY,
  free: process.env.FREE_MODEL_KEY,
};

/** The documented shape: the answer is a step, not a top-level field. */
function reply(steps: unknown[], status = 'completed') {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    text: async () => JSON.stringify({ status, steps }),
  } as unknown as Response;
}

const answer = (text: string, annotations?: unknown[]) => ({
  type: 'model_output',
  content: [{ type: 'text', text, ...(annotations ? { annotations } : {}) }],
});

function failure(status: number, message: string) {
  return {
    ok: false,
    status,
    statusText: 'error',
    text: async () => JSON.stringify({ error: { message } }),
  } as unknown as Response;
}

const body = (mock: ReturnType<typeof vi.fn>, call = 0) =>
  JSON.parse((mock.mock.calls[call] as unknown as [string, RequestInit])[1].body as string);

beforeEach(() => {
  process.env.GEMINI_KEY_RESEARCH = 'test-key';
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.FREE_MODEL_KEY;
});

afterEach(() => {
  vi.restoreAllMocks();
  // The worker process is shared with every later test file, and
  // clearFirestore() is a fetch to the emulator: a stub left behind here
  // turns the whole suite's teardown into a silent no-op.
  vi.unstubAllGlobals();
  vi.useRealTimers();
  for (const [name, value] of [
    ['GEMINI_KEY_RESEARCH', saved.gemini],
    ['ANTHROPIC_API_KEY', saved.anthropic],
    ['FREE_MODEL_KEY', saved.free],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe('the key turns it on', () => {
  it('is the engine when it is the only key', () => {
    expect(geminiReady()).toBe(true);
    expect(activeEngine()).toBe('gemini');
  });

  it('is off without a key, rather than failing mid-call', () => {
    delete process.env.GEMINI_KEY_RESEARCH;
    expect(geminiReady()).toBe(false);
    expect(activeEngine()).toBe('local');
  });
});

describe('which model', () => {
  it('uses the console box when it holds a Gemini id', () => {
    expect(resolveGeminiModel('gemini-3.8-flash')).toBe('gemini-3.8-flash');
  });

  it('ignores another engine’s id rather than sending it to Google', () => {
    expect(resolveGeminiModel('claude-opus-5')).toBe(DEFAULT_GEMINI_MODEL);
    expect(resolveGeminiModel('')).toBe(DEFAULT_GEMINI_MODEL);
  });
});

describe('a grounded read', () => {
  it('asks for the search tool and reports the pages and the queries', async () => {
    const fetchMock = vi.fn(async () =>
      reply([
        { type: 'google_search_call', arguments: { queries: ['pakistan ride hailing october 2026', ''] } },
        { type: 'google_search_result', result: [{ search_suggestions: '<div/>' }] },
        answer('{"trends":[]}', [
          { type: 'url_citation', url: 'https://dawn.com/a', title: 'Ride-hailing permits' },
          { type: 'url_citation', url: 'https://dawn.com/a', title: 'a duplicate' },
          { type: 'url_citation', url: 'https://tribune.com.pk/b' },
          { type: 'something_else', url: 'https://not-a-source.example' },
        ]),
      ]),
    );
    vi.stubGlobal('fetch', fetchMock);

    const out = await geminiText({
      model: 'gemini-3.8-flash',
      system: 'you are the research assistant',
      prompt: 'read the market',
      grounded: true,
      json: true,
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');

    const sent = body(fetchMock);
    expect(sent.tools).toEqual([{ type: 'google_search' }]);
    // Not the writer from the console's box.
    expect(sent.model).toBe(GROUNDED_GEMINI_MODELS[0]);
    expect(sent.system_instruction).toBe('you are the research assistant');
    expect(sent.input).toBe('read the market');
    // Nothing is kept on Google's side for anyone to read back.
    expect(sent.store).toBe(false);
    expect(sent.response_format).toBeUndefined();

    expect(out.text).toBe('{"trends":[]}');
    expect(out.searches).toEqual(['pakistan ride hailing october 2026']);
    expect(out.sources).toEqual([
      { title: 'Ride-hailing permits', url: 'https://dawn.com/a' },
      { title: 'https://tribune.com.pk/b', url: 'https://tribune.com.pk/b' },
    ]);
  });

  it('gives up at once, and says why, when the plan does not cover a grounded search', async () => {
    // What Google said to our free key on 27 December 2026. Waiting it out, as a
    // minute's limit is, took 68 seconds and changed nothing. 2.5 Flash-Lite
    // stood behind this model then and a 429 was thrown at once because of it;
    // Google retired that one on 1 January 2027, so there is no second model to
    // try and the refusal has to come back fast on its own account.
    const fetchMock = vi
      .fn()
      .mockResolvedValue(failure(429, 'You exceeded your current quota, please check your plan and billing details.'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(geminiText({ model: '', system: 's', prompt: 'p', grounded: true })).rejects.toThrow(/plan and billing/);
    // Once. Not once per backoff pause.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(body(fetchMock).model).toBe(GROUNDED_GEMINI_MODELS[0]);
    expect(body(fetchMock).tools).toEqual([{ type: 'google_search' }]);
  });

  it('still waits out a limit that waiting does cure', async () => {
    // A plain minute's limit carries no plan or billing wording, so it is slept
    // on and retried, which is the behaviour the desk depends on at 10am.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(failure(429, 'Too many requests, please slow down.'))
      .mockResolvedValueOnce(reply([answer('found it')]));
    vi.stubGlobal('fetch', fetchMock);

    await expect(geminiText({ model: '', system: 's', prompt: 'p', grounded: true, live: true })).resolves.toMatchObject({ text: 'found it' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('publishes the answer only — not a search result or a thought', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        reply([
          { type: 'thought_summary', content: [{ type: 'text', text: 'I should search first.' }] },
          { type: 'google_search_result', content: [{ type: 'text', text: 'SERP noise' }] },
          answer('the hook'),
        ]),
      ),
    );

    const out = await geminiText({ model: '', system: 's', prompt: 'p', grounded: true });
    expect(out.text).toBe('the hook');
  });

  it('claims no sources when it was not grounded', async () => {
    const fetchMock = vi.fn(async () => reply([answer('a caption')]));
    vi.stubGlobal('fetch', fetchMock);

    const out = await geminiText({ model: '', system: 's', prompt: 'p' });
    expect(body(fetchMock).tools).toBeUndefined();
    expect(out).toEqual({ text: 'a caption', sources: [], searches: [] });
  });
});

describe('JSON mode', () => {
  it('is never asked for: the bare shape cost every fresh instance a refused call', async () => {
    const fetchMock = vi.fn(async () => reply([answer('```json\n{"ok":true}\n```')]));
    vi.stubGlobal('fetch', fetchMock);

    const out = await geminiText({ model: '', system: 's', prompt: 'p', json: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(body(fetchMock).response_format).toBeUndefined();
    // The object is read out of the reply instead, fenced or not.
    expect(out.text).toContain('{"ok":true}');
  });

  it('does not retry a refused request as if a mode were to blame', async () => {
    const fetchMock = vi.fn(async () => failure(400, 'response_format is not supported for this model'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(geminiText({ model: '', system: 's', prompt: 'p', json: true })).rejects.toThrow(/400/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('the free tier’s limits', () => {
  it('waits and tries again on a per-minute refusal', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(failure(429, 'Quota exceeded for requests per minute'))
      .mockResolvedValueOnce(reply([answer('second time lucky')]));
    vi.stubGlobal('fetch', fetchMock);

    const pending = geminiText({ model: '', system: 's', prompt: 'p' });
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toMatchObject({ text: 'second time lucky' });
  });

  it('does not wait out a daily quota — the day is gone, not the minute', async () => {
    const fetchMock = vi.fn(async () =>
      failure(429, 'GenerateRequestsPerDayPerProjectPerModel-FreeTier quota exceeded'),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(geminiText({ model: '', system: 's', prompt: 'p' })).rejects.toThrow(/429/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('says what stopped it rather than returning an empty piece', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply([answer('')], 'incomplete')));
    await expect(geminiText({ model: '', system: 's', prompt: 'p' })).rejects.toThrow(/past its length/);
  });

  it('reports a failed interaction with Google’s own words', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({
            ok: true,
            status: 200,
            statusText: 'OK',
            text: async () =>
              JSON.stringify({ status: 'failed', errors: [{ message: 'the model is overloaded' }] }),
          }) as unknown as Response,
      ),
    );
    await expect(geminiText({ model: '', system: 's', prompt: 'p' })).rejects.toThrow(/overloaded/);
  });
});
