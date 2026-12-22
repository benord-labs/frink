import { describe, expect, it } from 'vitest';
import { speakableText, splitSentences } from './index';

describe('speakableText', () => {
  it('splits into the same sentences the reply did', () => {
    const reply =
      '# Done\n\n- Fixed `a.ts`. See [the docs](https://x.dev).\n\n```\ncode\n```\nBye!';
    const sentences = ['Done', 'Fixed a.ts.', 'See the docs.', 'Bye!'];
    expect(splitSentences(reply)).toEqual(sentences);
    expect(splitSentences(speakableText(reply))).toEqual(sentences);
  });
});
