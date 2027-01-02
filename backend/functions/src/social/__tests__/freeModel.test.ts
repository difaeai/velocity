/**
 * The free engine, and the choice between the three.
 *
 * Three things are worth a test here and none of them is about the writing.
 *
 * **It must refuse to be grounded.** No free endpoint can search the web. The
 * danger is not that the market read fails — `research.ts` has always handled
 * that — it is that the model answers the research prompt anyway, from
 * nothing, and a composed market read reaches the standup looking exactly like
 * a real one. The refusal is the feature.
 *
 * **The rate limit.** A free tier allows a few dozen calls a minute and one
 * piece is nine or ten in a row, so a run without backoff dies halfway. A
 * *daily* refusal must not be retried: waiting a minute to be refused again
 * just burns the clock of a run that has one.
 *
 * **JSON mode must be survivable.** Most OpenAI-compatible providers have it
 * and a smaller model is much steadier with it; one that does not answers 400,
 * and that must cost one call, once, rather than every call forever.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { freeModelReady, freeModelText, resolveFreeModel, tokensOver } from '../freeModel';
import { activeEngine, generateJson, generateText, modelGone, modelReady, outOfCredit, resetEngineBench } from '../engine';
import { scope } from '../scope';
import { DEFAULT_FREE_MODEL } from '../types';

const saved = {
  key: process.env.FREE_MODEL_KEY,
  url: process.env.FREE_MODEL_URL,
  id: process.env.FREE_MODEL_ID,
  anthropic: process.env.ANTHROPIC_API_KEY,
  gemini: process.env.GEMINI_KEY_RESEARCH,
};

function reply(content: string, finish = 'stop') {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    text: async () => JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }] }),
  } as unknown as Response;
}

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
  process.env.FREE_MODEL_KEY = 'test-key';
  delete process.env.FREE_MODEL_URL;
  delete process.env.FREE_MODEL_ID;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.GEMINI_KEY_RESEARCH;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetEngineBench();
  for (const [name, value] of [
    ['FREE_MODEL_KEY', saved.key],
    ['FREE_MODEL_URL', saved.url],
    ['FREE_MODEL_ID', saved.id],
    ['ANTHROPIC_API_KEY', saved.anthropic],
    ['GEMINI_KEY_RESEARCH', saved.gemini],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe('which engine answers', () => {
  it('prefers Claude when every key exists — somebody is paying for it', () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test';
    process.env.GEMINI_KEY_RESEARCH = 'gem-test';
    expect(activeEngine()).toBe('claude');
  });

  it('prefers Gemini over this one, because Gemini can search', () => {
    // Both are free, so the tie-breaker is the market read: one of them can
    // do it and the other has to refuse. See engine.ts for the order.
    process.env.GEMINI_KEY_RESEARCH = 'gem-test';
    expect(activeEngine()).toBe('gemini');
  });

  it('falls to the free model when only the free key exists', () => {
    expect(activeEngine()).toBe('free');
    expect(modelReady()).toBe(true);
  });

  it('falls to the local writer when neither key exists', () => {
    delete process.env.FREE_MODEL_KEY;
    expect(freeModelReady()).toBe(false);
    expect(activeEngine()).toBe('local');
    expect(modelReady()).toBe(false);
  });

  it('hands the same request to the free model when Gemini is out of credit, and benches Gemini', async () => {
    // What production said on 2026-10-24, word for word up to the link.
    process.env.GEMINI_KEY_RESEARCH = 'gem-test';
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(failure(402, 'Your prepayment credits are depleted. Please go to AI Studio'))
      .mockResolvedValueOnce(reply('a caption'));
    vi.stubGlobal('fetch', fetchMock);

    const out = await generateText({ model: '', system: 's', prompt: 'p' });
    expect(out.text).toBe('a caption');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(activeEngine()).toBe('free');
  });

  it('leaves the writing with Gemini when only the web search was refused, and says so without our key and billing', async () => {
    // Every refused search used to bench it for an hour: the whole day was then written by the free model.
    process.env.GEMINI_KEY_RESEARCH = 'gem-test';
    vi.stubGlobal('fetch', vi.fn(async () => failure(429, 'GenerateRequestsPerDay quota exceeded, check your plan and billing details')));

    await expect(generateText({ model: '', system: 's', prompt: 'p', grounded: true })).rejects.toThrow(/^The web could not be searched just now/);
    expect(activeEngine()).toBe('gemini');
  });

  it('does not keep somebody waiting for a busy Gemini: the free model answers, and Gemini is soon asked again', async () => {
    vi.useFakeTimers();
    process.env.GEMINI_KEY_RESEARCH = 'gem-test';
    const fetchMock = vi.fn(async (url: string) => (url.includes('generativelanguage') ? failure(503, 'The model is overloaded.') : reply('an answer')));
    vi.stubGlobal('fetch', fetchMock);

    const pending = generateText({ model: '', system: 's', prompt: 'p', live: true });
    await vi.advanceTimersByTimeAsync(4_000);
    await expect(pending).resolves.toMatchObject({ text: 'an answer' });
    expect(activeEngine()).toBe('free');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(activeEngine()).toBe('gemini');
  });

  it('asks both again on the next question when both were busy', async () => {
    vi.useFakeTimers();
    process.env.GEMINI_KEY_RESEARCH = 'gem-test';
    vi.stubGlobal('fetch', vi.fn(async () => failure(503, 'The model is overloaded.')));

    const pending = expect(generateText({ model: '', system: 's', prompt: 'p', live: true })).rejects.toThrow(/503/);
    await vi.advanceTimersByTimeAsync(8_000);
    await pending;
    expect(activeEngine()).toBe('gemini');
  });

  it('does not bench an engine over an ordinary refusal', async () => {
    process.env.GEMINI_KEY_RESEARCH = 'gem-test';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(failure(400, 'Invalid argument: the prompt is empty')));
    await expect(generateText({ model: '', system: 's', prompt: 'p' })).rejects.toThrow(/400/);
    expect(activeEngine()).toBe('gemini');
  });

  it('writes nothing on a customer’s post of what was said about our key', async () => {
    process.env.GEMINI_KEY_RESEARCH = 'gem-test';
    vi.stubGlobal('fetch', vi.fn(async () => failure(403, 'Your API key was reported as leaked.')));
    const asked = () => generateText({ model: '', system: 's', prompt: 'p' });
    await expect(scope.run({ wid: 'shop-1', brand: null }, asked)).rejects.toThrow(/^My AI could not answer just now/);
    await expect(asked()).rejects.toThrow(/leaked/);
  });

  it('benches the free model when its model id is gone, so the local writer takes over', async () => {
    // What production said for every story of the November batch, 2026-10-27.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(failure(404, 'The model `llama-3.3-70b-versatile` does not exist or you do not have access to it.')));
    await expect(generateText({ model: '', system: 's', prompt: 'p' })).rejects.toThrow(/404/);
    expect(activeEngine()).toBe('local');
    expect(modelReady()).toBe(false);
  });

  it('knows a retired model from a bad request', () => {
    expect(modelGone('404: The model `llama-3.3-70b-versatile` does not exist or you do not have access to it.')).toBe(true);
    expect(modelGone('The model `x` has been decommissioned and is no longer supported.')).toBe(true);
    expect(modelGone('400: Invalid argument')).toBe(false);
  });

  it('knows a spent account from a bad request', () => {
    expect(outOfCredit('402: Your prepayment credits are depleted.')).toBe(true);
    expect(outOfCredit('Your credit balance is too low to access the Anthropic API.')).toBe(true);
    expect(outOfCredit('429: Resource has been exhausted (e.g. check quota).')).toBe(true);
    expect(outOfCredit('400: Invalid argument')).toBe(false);
  });
});

describe('which model, and where', () => {
  it('uses the console box when it holds this engine’s id', () => {
    expect(resolveFreeModel('openai/gpt-oss-120b')).toBe('openai/gpt-oss-120b');
  });

  it('ignores another engine’s id rather than sending it to the provider', () => {
    // The normal state of a desk that changed engines: one model box, the
    // wrong vendor's value in it. A 404 from the provider is a worse answer.
    // Both of the others count — a Gemini id in that box used to be forwarded
    // to Groq, which was invisible until somebody actually typed one in.
    expect(resolveFreeModel('claude-opus-5')).toBe(DEFAULT_FREE_MODEL);
    expect(resolveFreeModel('gemini-2.5-flash')).toBe(DEFAULT_FREE_MODEL);
    expect(resolveFreeModel('')).toBe(DEFAULT_FREE_MODEL);
  });

  it('lets the deployment override the default without a deploy of code', () => {
    process.env.FREE_MODEL_ID = 'llama-3.1-8b-instant';
    expect(resolveFreeModel('claude-opus-5')).toBe('llama-3.1-8b-instant');
  });

  it('posts OpenAI-shaped chat completions to the configured base URL', async () => {
    process.env.FREE_MODEL_URL = 'https://example.test/v1/';
    const fetchMock = vi.fn(async () => reply('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);

    await freeModelText({ model: 'm', system: 'be useful', prompt: 'write something', json: true });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    // The trailing slash in the configured URL must not become a double one.
    expect(url).toBe('https://example.test/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-key');

    const sent = body(fetchMock);
    expect(sent.model).toBe('m');
    expect(sent.messages).toEqual([
      { role: 'system', content: 'be useful' },
      { role: 'user', content: 'write something' },
    ]);
    expect(sent.response_format).toEqual({ type: 'json_object' });
  });
});

describe('it cannot search, and says so', () => {
  it('refuses a grounded request instead of answering from nothing', async () => {
    const fetchMock = vi.fn(async () => reply('trends!'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      freeModelText({ model: '', system: 's', prompt: 'p', grounded: true }),
    ).rejects.toThrow(/cannot search the web/);
    // Not "it failed after trying" — it never asked. An invented market read
    // is the one output worse than no market read.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never claims sources it did not read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply('the answer')));
    const out = await freeModelText({ model: '', system: 's', prompt: 'p' });
    expect(out).toEqual({ text: 'the answer', sources: [], searches: [] });
  });

  it('says what stopped it rather than returning an empty piece', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply('', 'length')));
    await expect(freeModelText({ model: '', system: 's', prompt: 'p' })).rejects.toThrow(/past its length/);
  });
});

describe('a prompt too big for the free tier’s window', () => {
  it('cuts the overflow out of the middle and asks again, keeping the task and the reply format', async () => {
    // What Groq said on 2026-10-29, which sent that day's story to the local writer.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        failure(
          413,
          'Request too large for model `openai/gpt-oss-120b` in organization `org_x` service tier `on_demand` on tokens per minute (TPM): Limit 8000, Requested 8287, please reduce your message size and try again. Need more tokens? Upgrade to Dev Tier today at https://console.groq.com/settings/billing',
        ),
      )
      .mockResolvedValueOnce(reply('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);

    const prompt = `TASK: plan today's piece.\n${'context '.repeat(1000)}\nReply with ONE JSON object.`;
    await expect(freeModelText({ model: '', system: 's', prompt, json: true })).resolves.toMatchObject({ text: '{"ok":true}' });

    const sent = body(fetchMock, 1).messages[1].content as string;
    expect(sent.length).toBeLessThan(prompt.length);
    expect(sent.startsWith('TASK: plan today')).toBe(true);
    expect(sent.endsWith('Reply with ONE JSON object.')).toBe(true);
  });

  it('reads how far over it is from the provider’s own count', () => {
    expect(tokensOver('… (TPM): Limit 8000, Requested 8287, please reduce …')).toBe(287);
    expect(tokensOver('400: Invalid argument')).toBeNull();
  });
});

describe('a reply that fails the provider’s own JSON check', () => {
  it('asks once more without JSON mode, and keeps it for the next call', async () => {
    // What Groq said for the story of 2026-10-30, which then failed at the standup.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        failure(400, "Failed to generate JSON. Please adjust your prompt. See 'failed_generation' for more details."),
      )
      .mockResolvedValueOnce(reply('{"ok":true}'))
      .mockResolvedValueOnce(reply('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(freeModelText({ model: '', system: 's', prompt: 'p', json: true })).resolves.toMatchObject({
      text: '{"ok":true}',
    });
    expect(body(fetchMock, 0).response_format).toBeDefined();
    expect(body(fetchMock, 1).response_format).toBeUndefined();

    // The provider does have JSON mode, so the next call still asks for it.
    await freeModelText({ model: '', system: 's', prompt: 'p', json: true });
    expect(body(fetchMock, 2).response_format).toBeDefined();
  });
});

describe('a reply nobody can read', () => {
  const ask = () => generateJson({ model: '', system: 's', prompt: 'p', what: "Today's script" });

  it('is asked for once more, instead of ending the piece', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(reply('{"hook": "Half the "fare""}')).mockResolvedValueOnce(reply('{"hook":"Half the fare"}'));
    vi.stubGlobal('fetch', fetchMock);
    expect((await ask()).data).toEqual({ hook: 'Half the fare' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('and never a third time', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => reply('I would rather talk about it.'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(ask()).rejects.toThrow("Today's script came back in a shape that could not be read.");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('a provider without JSON mode', () => {
  it('drops it once and carries on, rather than failing every call', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(failure(400, "'response_format' is not supported by this model"))
      .mockResolvedValueOnce(reply('{"ok":true}'))
      .mockResolvedValueOnce(reply('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);

    await freeModelText({ model: '', system: 's', prompt: 'p', json: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(body(fetchMock, 0).response_format).toBeDefined();
    expect(body(fetchMock, 1).response_format).toBeUndefined();

    // And it is remembered: the next call does not pay for the lesson again.
    await freeModelText({ model: '', system: 's', prompt: 'p', json: true });
    expect(body(fetchMock, 2).response_format).toBeUndefined();
  });
});

describe('the free tier’s rate limit', () => {
  it('waits and tries again on a per-minute refusal', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(failure(429, 'Rate limit reached for requests per minute'))
      .mockResolvedValueOnce(reply('second time lucky'));
    vi.stubGlobal('fetch', fetchMock);

    const pending = freeModelText({ model: '', system: 's', prompt: 'p' });
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toMatchObject({ text: 'second time lucky' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not wait out a daily quota — the day is gone, not the minute', async () => {
    const fetchMock = vi.fn(async () => failure(429, 'Rate limit reached: 1000 requests per day (RPD)'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(freeModelText({ model: '', system: 's', prompt: 'p' })).rejects.toThrow(/429/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gives up with the status and the message after the last wait', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => failure(503, 'the model is overloaded'));
    vi.stubGlobal('fetch', fetchMock);

    const pending = freeModelText({ model: '', system: 's', prompt: 'p' });
    const assertion = expect(pending).rejects.toThrow('503: the model is overloaded');
    await vi.advanceTimersByTimeAsync(120_000);
    await assertion;
    // Three waits, four attempts: see BACKOFF_MS.
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
