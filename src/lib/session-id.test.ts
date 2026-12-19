import { describe, expect, it } from 'vitest';

import { createSessionId } from './session-id';

describe('createSessionId', () => {
  it('formats a local timestamp as a file-safe session id', () => {
    const date = new Date(2026, 11, 18, 21, 52, 38);
    expect(createSessionId(date)).toMatch(/^s_20261218_215238_[a-f0-9]{8}$/);
  });

  it('pads single-digit components', () => {
    const date = new Date(2026, 0, 2, 3, 4, 5);
    expect(createSessionId(date)).toMatch(/^s_20260102_030405_[a-f0-9]{8}$/);
  });
});
