import { describe, expect, it } from 'vitest';
import { halveText } from './halve-text';

describe('halveText', () => {
  it('cuts at the strongest break before the middle and loses nothing', () => {
    const text = 'One, two. Three, four and five and six and seven';
    expect(halveText(text)).toEqual(['One, two. ', 'Three, four and five and six and seven']);
  });

  it('falls back to a space, then to the middle of an unbroken run', () => {
    expect(halveText('alpha beta gamma')).toEqual(['alpha ', 'beta gamma']);
    expect(halveText('abcdef')).toEqual(['abc', 'def']);
    expect(halveText('a')).toBeNull();
  });
});
