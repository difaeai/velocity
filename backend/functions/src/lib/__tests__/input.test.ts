/**
 * What a caller reads when they send the wrong thing.
 *
 * `schema.parse(req.data)` threw a ZodError, which left the handler unhandled
 * and reached the app as INTERNAL — the screen could only say that something
 * went wrong. `vexaViralInsights` did exactly that in production.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { input } from '../guards';

const schema = z.object({ campaign: z.string().min(1), brief: z.string().default('') });

describe('reading what a caller sent', () => {
  it('returns the parsed value, defaults and all', () => {
    expect(input(schema, { campaign: 'c1' }, 'Choose a campaign.')).toEqual({ campaign: 'c1', brief: '' });
  });

  it('refuses with the sentence the person reads, not a ZodError', () => {
    try {
      input(schema, {}, 'Choose your campaign.');
      throw new Error('should have refused');
    } catch (e) {
      const err = e as { code?: string; message?: string; name?: string };
      expect(err.code).toBe('invalid-argument');
      expect(err.message).toContain('Choose your campaign.');
      expect(err.name).not.toBe('ZodError');
    }
  });

  it('treats no data at all as empty rather than throwing on undefined', () => {
    expect(() => input(z.object({}), undefined, 'Anything.')).not.toThrow();
  });
});
