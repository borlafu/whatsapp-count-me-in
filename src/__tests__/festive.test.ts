import { describe, expect, it } from 'vitest';
import { festiveLine } from '../festive.js';

describe('festiveLine', () => {
  it('returns the line of a festive date in the chat language, whatever the year', () => {
    expect(festiveLine('2027-01-01', 'es')).toContain('¡Feliz año nuevo!');
    expect(festiveLine('2031-01-01', 'en')).toContain('Happy New Year!');
  });

  it('returns nothing on an ordinary day', () => {
    expect(festiveLine('2027-01-02', 'es')).toBeUndefined();
  });
});
