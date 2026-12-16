import { describe, expect, it } from 'vitest';
import { capSnapshot, formatDelta } from './output';

function rows(count: number, label: string): string {
  return Array.from({ length: count }, (_, i) => `  - ${label} "Row ${i}" [ref=e${i + 1}]`).join(
    '\n',
  );
}

describe('capSnapshot', () => {
  it('returns a compact snapshot under the cap unchanged, without rendering the fallback', () => {
    const fallback = () => {
      throw new Error('not needed');
    };
    expect(capSnapshot('- button "Save" [ref=e1]', fallback, 100)).toEqual({
      text: '- button "Save" [ref=e1]',
      truncated: false,
      mode: 'compact',
    });
  });

  it('falls back to interactive-only, then cuts at a line with a tail saying how to narrow it', () => {
    const compact = rows(400, 'text');
    const small = capSnapshot(compact, () => rows(5, 'button'), 2_000);
    expect(small.mode).toBe('interactive');
    expect(small.text.split('\n')).toHaveLength(6);
    expect(small.text.startsWith('(page too large: interactive elements only)\n')).toBe(true);

    const big = capSnapshot(compact, () => rows(300, 'button'), 2_000);
    expect(big.truncated).toBe(true);
    expect(big.text.length).toBeLessThanOrEqual(2_000);
    const lines = big.text.split('\n');
    const shown = lines.length - 2;
    expect(lines.at(-1)).toBe(`… ${300 - shown} more lines; use scopeRef or query to see them`);
    expect(lines.at(-2)).toMatch(/^ {2}- button "Row \d+" \[ref=e\d+\]$/);
  });
});

describe('formatDelta', () => {
  it('caps the added lines near 2 KB and points to a full snapshot', () => {
    const added = rows(200, 'button').split('\n');
    const text = formatDelta(added, 3) ?? '';
    expect(text.startsWith('Page changed (+200 lines, -3):\n')).toBe(true);
    expect(text.length).toBeLessThan(2_200);
    expect(text).toMatch(/… \d+ more new lines; call browser_snapshot$/);
    expect(formatDelta([], 0)).toBeNull();
  });
});
