import { describe, expect, it } from 'vitest';

import { diffText, keyFromEdit } from './text-diff';

describe('diffText', () => {
  it('detects an appended character', () => {
    expect(diffText('hell', 'hello')).toEqual({ inserted: 'o', removed: 0, at: 4 });
  });

  it('detects a deletion from the end', () => {
    expect(diffText('hello', 'hell')).toEqual({ inserted: '', removed: 1, at: 4 });
  });

  it('detects an insertion in the middle', () => {
    expect(diffText('helo', 'hello')).toEqual({ inserted: 'l', removed: 0, at: 3 });
  });

  it('detects replacing a selection', () => {
    expect(diffText('hello world', 'hello there')).toEqual({
      inserted: 'there',
      removed: 5,
      at: 6,
    });
  });

  it('handles an empty previous text', () => {
    expect(diffText('', 'a')).toEqual({ inserted: 'a', removed: 0, at: 0 });
  });

  it('counts surrogate pairs as single code points', () => {
    expect(diffText('ok 👍', 'ok 👍!')).toEqual({ inserted: '!', removed: 0, at: 4 });
    expect(diffText('a👍b', 'ab')).toEqual({ inserted: '', removed: 1, at: 1 });
  });

  it('handles Cyrillic text', () => {
    expect(diffText('приве', 'привет')).toEqual({ inserted: 'т', removed: 0, at: 5 });
  });
});

describe('keyFromEdit', () => {
  it('labels deletions as backspace', () => {
    expect(keyFromEdit('', 1)).toBe('backspace');
  });

  it('labels spaces and newlines', () => {
    expect(keyFromEdit(' ', 0)).toBe('space');
    expect(keyFromEdit('\n', 0)).toBe('return');
  });

  it('returns inserted characters as-is', () => {
    expect(keyFromEdit('a', 0)).toBe('a');
    expect(keyFromEdit('Я', 0)).toBe('Я');
  });
});
