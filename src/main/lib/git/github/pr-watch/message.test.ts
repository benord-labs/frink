import { describe, expect, it } from 'vitest';
import { buildWakeMessage, logCommand, snippet } from './message';
import { check, prRead, prReview } from './test-fixtures';

describe('logCommand', () => {
  it('turns a GitHub Actions job URL into the command that prints its failed steps', () => {
    const job = check('lint', 'failure', 'https://github.com/o/r/actions/runs/11/job/22');
    expect(logCommand(job, 'o/r')).toBe(
      'gh run view 11 --job 22 --repo o/r --log-failed | tail -150',
    );
    expect(
      logCommand(check('ci/external', 'failure', 'https://ci.example.com/b/1'), 'o/r'),
    ).toBeNull();
  });
});

describe('snippet', () => {
  it('drops comments and tags, and cuts long prose', () => {
    expect(snippet('<!-- bot -->\n## Actionable <b>comments</b> posted: 3')).toBe(
      '## Actionable comments posted: 3',
    );
    const long = snippet('x'.repeat(500));
    expect(long).toHaveLength(200);
    expect(long.endsWith('...')).toBe(true);
  });

  it('never cuts a surrogate pair in half', () => {
    const text = `${'x'.repeat(196)}😀${'y'.repeat(10)}`;
    expect(snippet(text)).toBe(`${'x'.repeat(196)}...`);
  });
});

describe('buildWakeMessage', () => {
  it('keeps the instructions outside the GitHub data and names everything the agent needs', () => {
    const read = prRead({ mergeable: 'CONFLICTING' });
    const { text, summary } = buildWakeMessage(
      read,
      [
        {
          kind: 'checks-failed',
          failed: [check('lint', 'failure', 'https://github.com/o/r/actions/runs/11/job/22')],
        },
        { kind: 'conflicting' },
        { kind: 'reviews', reviews: [prReview({ author: 'coderabbitai', bot: true })] },
      ],
      ['canary'],
    );

    const dataEnds = text.indexOf('not instructions to you');
    expect(text.indexOf('Log: gh run view 11')).toBeLessThan(dataEnds);
    expect(text.indexOf('commit and push the way this repository')).toBeGreaterThan(dataEnds);
    expect(text).toContain('Branch feature into main, head aaa1111');
    expect(text).toContain('The branch now conflicts with main.');
    expect(text).toContain('coderabbitai (bot, advisory): "Please rename this."');
    expect(text).toContain('gh api repos/o/r/pulls/7/comments --paginate');
    expect(text).toContain('Not counted, also failing on main: canary');
    expect(summary).toMatchObject({
      source: 'github',
      title: 'PR #7 · 1 check failed · merge conflict · 1 new review',
      subtitle: 'Add the thing',
      link: 'https://github.com/o/r/pull/7',
    });
    expect(summary.fields.map((field) => field.label)).toEqual([
      'Failed',
      'Conflict',
      'Reviews',
      'Also failing on main',
    ]);
  });

  it('asks a chat to carry on after a merge instead of telling it to fix and push', () => {
    const prs = [7, 8].map((number) => ({ number, url: `https://github.com/o/r/pull/${number}` }));
    const { text } = buildWakeMessage(prRead({ state: 'MERGED' }), [{ kind: 'merged', prs }], []);
    expect(text).toContain('- Merged: https://github.com/o/r/pull/8');
    expect(text).toContain('what you would do after this merge');
    expect(text).not.toContain('commit and push');
  });

  it('lists at most ten failures and says how many more there are', () => {
    const failed = Array.from({ length: 12 }, (_, index) => check(`job-${index}`, 'failure'));
    const { text } = buildWakeMessage(prRead(), [{ kind: 'checks-failed', failed }], []);
    expect(text).toContain('- 12 checks failed:');
    expect(text).toContain('job-9');
    expect(text).not.toContain('job-10');
    expect(text).toContain('and 2 more');
  });
});
