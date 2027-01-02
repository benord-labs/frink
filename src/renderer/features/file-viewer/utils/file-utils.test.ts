import { describe, expect, it } from 'vitest';
import { formatFileSize } from './file-utils';

describe('file-utils', () => {
  describe('formatFileSize', () => {
    it('formats bytes', () => {
      expect(formatFileSize(512)).toBe('512 B');
    });

    it('formats kilobytes', () => {
      expect(formatFileSize(2048)).toBe('2.0 KB');
    });

    it('formats megabytes', () => {
      expect(formatFileSize(5 * 1024 * 1024)).toBe('5.00 MB');
    });

    it('boundary: exactly 1024 bytes', () => {
      expect(formatFileSize(1024)).toBe('1.0 KB');
    });

    it('boundary: exactly 1 MB', () => {
      expect(formatFileSize(1024 * 1024)).toBe('1.00 MB');
    });

    it('handles zero', () => {
      expect(formatFileSize(0)).toBe('0 B');
    });
  });
});
