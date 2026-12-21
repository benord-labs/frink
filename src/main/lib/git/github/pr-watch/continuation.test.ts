import { describe, expect, it } from 'vitest';
import type { PrWatchStatus } from '../../../db/schema/pr-watches';
import { continuationAfterMerge, promisesAfterMerge } from './continuation';

const reply = (...texts: string[]) => ({
  id: 'a1',
  role: 'assistant' as const,
  parts: texts.map((text) => ({ type: 'text', text })),
});
const user = (text: string, id = 'u1') => ({
  id,
  role: 'user' as const,
  parts: [{ type: 'text', text }],
});
const pr = (number: number, status: PrWatchStatus = 'watching') => ({
  id: `w${number}`,
  prUrl: `https://github.com/o/r/pull/${number}`,
  status,
});

/** The PR numbers the chat waits for once #7 merges, `wait`, or null for nothing to do. */
function after(messages: Parameters<typeof continuationAfterMerge>[0], rows = [pr(7)]) {
  const plan = continuationAfterMerge(messages, rows[0], rows);
  return plan === null || plan === 'wait' ? plan : plan.awaits.map(({ id }) => Number(id.slice(1)));
}

describe('promisesAfterMerge', () => {
  it.each([
    "Once it merges, I'll tag the release.",
    'I’ll publish the package after you merge it.',
    'When #7 is merged I can delete the branch.',
    'As soon as that merges, I then rebase the next one.',
    "See https://github.com/o/r/pull/7 (docs/a.md). Once that's merged I'm going to ship.",
  ])('hears a promise in: %s', (text) => {
    expect(promisesAfterMerge([reply(text)])).toBe(true);
  });

  it.each([
    'The PR is ready to merge.',
    "Once CI is green, I'll merge it.",
    'After the merge, I noticed nothing else. I will wait.',
    'I opened the PR. After it merges, run the migration yourself.',
    'After I merged main, I have no conflicts left.',
    'After the merge I ran the tests and they pass.',
  ])('hears none in: %s', (text) => {
    expect(promisesAfterMerge([reply(text)])).toBe(false);
  });

  it('reads only how the turn ended, not what it said on the way', () => {
    const early = "Once #6 merges, I'll rebase.";
    expect(promisesAfterMerge([reply(early, 'Rebased. All done.')])).toBe(false);
    expect(promisesAfterMerge([reply(`${early}\n${'x'.repeat(1_600)}`)])).toBe(false);
  });
});

describe('continuationAfterMerge', () => {
  it('waits for the PRs the condition names, not the one the promise is about', () => {
    const rows = [pr(7), pr(8)];
    expect(after([reply("Once #7 merges I'll rebase #8.")], rows)).toEqual([7]);
    expect(after([reply("Once #7 and #8 are merged I'll release.")], rows)).toEqual([7, 8]);
    expect(after([reply("Once #8 merges I'll rebase #7.")], rows)).toBeNull();
  });

  it('counts a named PR whose watch already ended, and stays quiet about one never watched', () => {
    const text = reply("Once #7 and #8 are merged I'll release.");
    expect(after([text], [pr(7), pr(8, 'ended')])).toEqual([7, 8]);
    expect(after([text], [pr(7)])).toBeNull();
  });

  it('falls back to the PRs in the reply, then to every PR still watched', () => {
    const rows = [pr(7), pr(8), pr(9), pr(6, 'ended')];
    expect(after([reply("#7 and #8 are up. Once they merge I'll release.")], rows)).toEqual([7, 8]);
    expect(after([reply("Once they merge I'll release.")], rows)).toEqual([7, 8, 9]);
    expect(after([reply("After each merge I'll update the docs.")], rows)).toEqual([7]);
  });

  it('does not repeat a merge the user already announced', () => {
    const next = reply("Published. After the next merge I'll do it again.");
    expect(after([user('merged'), next])).toBeNull();
    expect(after([user('open the PR'), next])).toEqual([7]);
  });

  it('is undecided while a message waits for its answer, ignoring updates Frink sent itself', () => {
    const promise = reply("Once it merges I'll tag it.");
    expect(after([promise, user('also fix the typo')])).toBe('wait');
    expect(after([])).toBe('wait');
    expect(after([promise, user('Update on pull request #7', 'pr-watch-w7-abc')])).toEqual([7]);
  });
});
