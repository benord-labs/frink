import { describe, expect, it } from 'vitest';
import { findAsk } from './asks';

const REPORT = 'Fixed the login bug and added a test. All 42 tests pass.';

describe('findAsk', () => {
  it.each([
    [
      'an offer as the last line',
      `${REPORT}\n\n**Want me to open the pull request?**`,
      {
        title: 'Want me to open the pull request?',
        before: 'All 42 tests pass.',
        why: null,
        options: ['Yes', 'No'],
      },
    ],
    [
      'an offer followed by its trade-off and a side note',
      'Should I run the import tonight? It takes the site down for a minute.\n\nI also updated the changelog.',
      {
        title: 'Should I run the import tonight?',
        after: 'It takes the site down for a minute.',
        why: null,
        options: ['Yes', 'No'],
      },
    ],
    [
      'an exact word to reply with',
      `${REPORT}\n\nNext: reply "approve" and I'll push both branches.`,
      {
        title: 'Reply "approve" and I\'ll push both branches.',
        before: 'All 42 tests pass.',
        why: null,
        options: ['approve'],
      },
    ],
    [
      'a word to say in the middle of a sentence',
      'I still recommend stopping it; say "stop" and I will.',
      {
        title: 'I still recommend stopping it; say "stop" and I will.',
        why: null,
        options: ['stop'],
      },
    ],
    [
      'a choice, which has no yes or no answer',
      'Next: tell me which to pick up first, the banner or the search page.',
      {
        title: 'Tell me which to pick up first, the banner or the search page.',
        why: null,
        options: [],
      },
    ],
    [
      'a list of what it is waiting for',
      `${REPORT}\n\nStill waiting on you:\n1. The access form.\n2. Whether the batch may run.`,
      { title: 'The access form.', why: 'Also: Whether the batch may run.', options: [] },
    ],
    [
      'several closing questions',
      'Two things to settle:\n1. Which region should it use?\n2. Is the old bucket safe to delete?',
      { title: 'Which region should it use?', why: 'And 1 more question', options: [] },
    ],
    [
      'an open question that only sounds like an offer',
      'Slack is connected again.\n\nWhat would you like me to do?',
      {
        title: 'What would you like me to do?',
        before: 'Slack is connected again.',
        why: null,
        options: [],
      },
    ],
  ])('finds %s', (_name, reply, ask) => {
    expect(findAsk(reply)).toEqual(ask);
  });

  it.each([
    ['a finished report', REPORT],
    ['a reply with no words', ''],
    ['a clear nothing', `${REPORT}\n\nNothing needed from you.`],
    ['a next step that is nobody’s', 'Next: nothing for you to do, the gate runs by itself.'],
    ['a next step for the agent', 'Next: re-run the checks once main is fixed.'],
    [
      'a rhetorical question it then answers',
      'Why did it fail? The cache was stale.\n\nI cleared it and the build passes.',
    ],
    ['a condition', 'If the button is still grey tomorrow, tell me and I’ll look again.'],
    ['a polite sign-off', 'The site is live. Let me know if you have any questions!'],
    [
      'someone else’s request in a list',
      'Waiting messages:\n- Let me know when these are usable\n- Tell me the price\n\n_0 new items this run._',
    ],
    ['a quoted question', 'I would answer it like this:\n\n> Should I refund the order?'],
    ['a question inside code', `${REPORT}\n\n\`\`\`\nOverwrite existing files?\n\`\`\``],
    ['an ask buried under a long report', `Want me to start?\n\n${`${REPORT}\n\n`.repeat(4)}`],
  ])('leaves alone %s', (_name, reply) => {
    expect(findAsk(reply)).toBeNull();
  });

  it.each([
    [
      'its own paragraph',
      'The new invoices now get a number. The old ones have none. Should the old ones get one too?',
      'The old ones have none.',
    ],
    [
      'the paragraph above',
      'Done. The export leaves out archived orders.\n\nShould I add them?',
      'The export leaves out archived orders.',
    ],
    [
      'the list above',
      'Two ways to do it:\n\n- Keep the **old table**\n- Move to a new one\n\nWhich do you want?',
      'Keep the old table; Move to a new one',
    ],
    ['nowhere, when it is a heading', 'Two things:\n\nShould I add the page?', undefined],
  ])('keeps the words a question leans on, from %s', (_name, reply, before) => {
    expect(findAsk(reply)?.before).toBe(before);
  });
});
