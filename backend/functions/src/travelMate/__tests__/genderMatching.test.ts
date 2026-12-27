import { describe, expect, it } from 'vitest';

import { sameGenderOnly } from '../feed';

describe('Travel Partner passenger gender matching', () => {
  it('matches only people with the same known gender', () => {
    expect(sameGenderOnly('male', 'male')).toBe(true);
    expect(sameGenderOnly('female', 'female')).toBe(true);
    expect(sameGenderOnly('male', 'female')).toBe(false);
    expect(sameGenderOnly('female', 'male')).toBe(false);
  });

  it('does not match unknown genders or honor any-gender preferences', () => {
    expect(sameGenderOnly('other', 'other')).toBe(false);
    expect(sameGenderOnly('unspecified', 'male')).toBe(false);
  });
});
