import { describe, expect, it } from 'vitest';
import { thoughtHeadlines } from './thought-headline';

describe('thoughtHeadlines', () => {
  it.each([
    ["I'm checking the date tests, then the formatter.", 'Checking the date tests'],
    ['I’m drafting the merged entry now. The title has to…', 'Drafting the merged entry now'],
    ['Now I am fixing the clock fields: they read "none".', 'Fixing the clock fields'],
    ["I'm now running `bun test` because the edit landed.", 'Running bun test'],
    [
      "I'm checking that `check:fallow` passes on src/lib/date.ts.",
      'Checking that check:fallow passes on src/lib/date.ts',
    ],
    ["I'm planning the update\nThe card has 49 rows.", 'Planning the update'],
    ["I'm checking which tests fail.", 'Checking which tests fail'],
    ["I'm breathing new life into the parser.", 'Breathing new life into the parser'],
  ])('turns an "I\'m …ing" opener into its clause: %s', (text, headline) => {
    expect(thoughtHeadlines(text, true)).toEqual([headline]);
  });

  it.each([
    "I'm going to tell the user they were right.",
    "I'm noticing the cache is cold.",
    'The quoting inside the loop is the problem.',
    "I've confirmed the cover numbers.",
    "I'm Nothing like the old draft.",
    `I'm checking ${'the date test '.repeat(30)}`,
  ])('names no intent for an observation, a plan to speak, or an endless clause: %s', (text) => {
    expect(thoughtHeadlines(text, true)).toEqual([]);
  });

  it('waits for an opener’s clause to finish while the thought streams', () => {
    expect(thoughtHeadlines("I'm checking whether the", false)).toEqual([]);
    expect(thoughtHeadlines("I'm checking whether the build passes. It", false)).toEqual([
      'Checking whether the build passes',
    ]);
    expect(thoughtHeadlines("I'm checking whether the build passes", true)).toEqual([
      'Checking whether the build passes',
    ]);
  });

  it('reads every bold section heading, in order, ahead of any opener', () => {
    const text = "**Adding bonus buy**\n\nI'm wiring the menu.\n\n**Testing reel stops**\n\nbody";
    expect(thoughtHeadlines(text, true)).toEqual(['Adding bonus buy', 'Testing reel stops']);
  });

  it('skips a bold heading whose line is still streaming, and inline bold', () => {
    expect(thoughtHeadlines('**Adding bonus buy**\n\n**Testing re', false)).toEqual([
      'Adding bonus buy',
    ]);
    expect(thoughtHeadlines('**Note:** the cache is cold\n', true)).toEqual([]);
  });
});
