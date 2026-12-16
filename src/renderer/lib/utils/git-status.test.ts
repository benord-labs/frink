import { describe, expect, it } from 'vitest';
import { modifiedFileCount } from './git-status';

describe('modifiedFileCount', () => {
  it('counts a file that is both staged and unstaged once', () => {
    const status = {
      staged: [{ path: 'src/a.ts' }],
      unstaged: [{ path: 'src/a.ts' }, { path: 'src/b.ts' }],
      untracked: [{ path: 'notes.md' }],
    };
    expect(modifiedFileCount(status)).toBe(3);
  });

  it('is zero before the status has loaded', () => {
    expect(modifiedFileCount(undefined)).toBe(0);
  });
});
