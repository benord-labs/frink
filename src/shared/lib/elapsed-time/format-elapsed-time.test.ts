import { describe, expect, it } from 'vitest';
import {
  changedFilesLabel,
  formatElapsedTime,
  formatWorkedLabel,
  formatWorkingLabel,
} from './format-elapsed-time';

describe('formatElapsedTime', () => {
  it.each([
    [999, ''],
    [1_000, '1s'],
    [59_999, '59s'],
    [180_000, '3m'],
    [192_500, '3m 12s'],
  ])('%i ms reads %s', (ms, text) => {
    expect(formatElapsedTime(ms)).toBe(text);
  });
});

describe('turn time labels', () => {
  it('times a live turn once its first second has passed', () => {
    expect(formatWorkingLabel(400)).toBe('Working…');
    expect(formatWorkingLabel(64_000)).toBe('Working for 1m 4s');
  });

  it('says only "Worked" for a finished turn that was not timed', () => {
    expect(formatWorkedLabel(80_000)).toBe('Worked for 1m 20s');
    expect(formatWorkedLabel(undefined)).toBe('Worked');
    expect(formatWorkedLabel(500)).toBe('Worked');
  });
});

describe('what a turn changed', () => {
  it('names a single file, counts more, and says nothing when there are none', () => {
    expect(changedFilesLabel([])).toBe('');
    expect(changedFilesLabel(['/a/total.ts', '/a/total.ts'])).toBe('changed total.ts');
    expect(changedFilesLabel(['C:\\a\\total.ts'])).toBe('changed total.ts');
    expect(changedFilesLabel(['/a/total.ts', '/b/total.ts'])).toBe('changed 2 files');
  });

  it('comes before the note that the chat carries on', () => {
    expect(formatWorkedLabel(80_000, true, 'changed 2 files')).toBe(
      'Worked for 1m 20s so far · changed 2 files · continuing in the background',
    );
  });
});
