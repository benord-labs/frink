import { describe, expect, it } from 'vitest';
import { acquireRuntimeSlot } from './runtime-gate';

describe('runtime-gate', () => {
  it('acquires and releases a codex slot (out-of-process app-server runtime)', async () => {
    const release = await acquireRuntimeSlot('codex');
    expect(release).toBeTypeOf('function');
    release();
    // Slot is free again for a fresh codex acquirer.
    const fresh = await acquireRuntimeSlot('codex');
    fresh();
  });
});
