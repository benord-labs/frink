import { describe, expect, it } from 'vitest';
import { loadErrorReason } from './load-error';

const reason = (code: number, url = 'https://example.com/') =>
  loadErrorReason({ code, url, description: '' });

describe('loadErrorReason', () => {
  it('asks whether the program is running only for a local address', () => {
    expect(reason(-102, 'http://localhost:5173/')).toContain("Check that it's running");
    expect(reason(-102)).toContain("site isn't answering");
    expect(reason(-102, 'not a url')).toContain("site isn't answering");
  });

  it.each([
    [-105, 'typos'],
    [-106, 'offline'],
    [-118, 'too long'],
    [-101, 'connection dropped'],
    [-310, 'redirecting'],
    [-311, 'another address'],
    [-202, 'certificate'],
    [-299, 'certificate'],
    [-300, 'Something went wrong'],
    [-3, 'Something went wrong'],
  ])('explains net error %i in plain words', (code, words) => {
    expect(reason(code)).toContain(words);
  });
});
