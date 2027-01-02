import { describe, expect, it } from 'vitest';
import { foldQuestion } from '.';

describe('foldQuestion', () => {
  it('leaves a short question whole', () => {
    expect(foldQuestion('Two are left. Delete them?', 40)).toBeNull();
  });

  it('keeps the last sentence of a long one apart', () => {
    expect(foldQuestion('Version 2.1 is built. Nothing was sent. Publish it now?', 20)).toEqual({
      start: 'Version 2.1 is built. Nothing was sent.',
      end: 'Publish it now?',
    });
  });

  it('keeps the question when a remark follows it', () => {
    expect(foldQuestion('There are 14. Move all at once? I would do it in steps.', 20)?.end).toBe(
      'Move all at once? I would do it in steps.',
    );
  });

  it('takes the last line when the lines have no full stops', () => {
    expect(foldQuestion('- keep both\n- drop the old one\nWhich one', 10)?.end).toBe('Which one');
  });

  it('shows one long sentence whole, as there is no smaller part to keep', () => {
    expect(foldQuestion('Should the old page stay up until the new one is ready?', 10)).toBeNull();
  });
});
