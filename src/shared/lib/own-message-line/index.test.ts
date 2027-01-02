import { describe, expect, it } from 'vitest';
import { HIDDEN_WAKE_MARKER } from '../message-markers/hidden-wake-marker';
import { ownMessageLine } from './index';

describe('ownMessageLine', () => {
  it('is the message on one line, cut when it is long', () => {
    expect(ownMessageLine('Fix the total\n\nand add a test', undefined)).toBe(
      'Fix the total and add a test',
    );
    expect(ownMessageLine('a'.repeat(900), undefined)).toHaveLength(200);
  });

  it('reads a chosen file by its name', () => {
    expect(ownMessageLine('Look at @[file:local:/shop/src/total.ts]', undefined)).toBe(
      'Look at total.ts',
    );
  });

  it('reads an answered question by its answer', () => {
    const answeredQuestions = [
      { label: 'Colour', answer: 'Brass' },
      { label: 'Size', answer: 'Large' },
    ];
    expect(ownMessageLine('Q: Which colour?\nA: Brass', { answeredQuestions })).toBe(
      'Brass, Large',
    );
  });

  it('still names a message that is only a picture', () => {
    expect(ownMessageLine('', undefined)).toBe('Picture');
  });

  it('leaves out what a person did not write', () => {
    expect(ownMessageLine(`${HIDDEN_WAKE_MARKER}carry on`, undefined)).toBeNull();
    expect(ownMessageLine('Do the task', { source: 'flow-dispatch' })).toBeNull();
    expect(ownMessageLine('Do the task', { dispatchTaskId: 't1' })).toBeNull();
  });
});
