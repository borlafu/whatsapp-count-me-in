import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { knownActions } from '../commandAliases.js';

const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');

describe('README', () => {
  it('documents every command, so a new one cannot ship unlisted', () => {
    const undocumented = knownActions().filter(action => !readme.includes(`!${action}`));

    expect(undocumented).toEqual([]);
  });
});
