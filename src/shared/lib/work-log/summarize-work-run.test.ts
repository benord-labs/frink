import { describe, expect, it } from 'vitest';
import { summarizeWorkRun } from './summarize-work-run';

type StepInput = { file_path?: string; description?: string };
type Part = { type: string; toolName?: string; input?: StepInput };

const step = (type: string, input?: StepInput): Part => ({ type, input });
const times = (count: number, type: string): Part[] =>
  Array.from({ length: count }, () => step(type));
const command = (description: string) => step('tool-Bash', { description });

describe('summarizeWorkRun', () => {
  it.each<[string, Part[], string]>([
    [
      'reads, counting files not calls',
      [
        step('tool-Read', { file_path: '/a.ts' }),
        step('tool-Read', { file_path: '/a.ts' }),
        step('tool-Read', { file_path: '/b.ts' }),
      ],
      'Read 2 files',
    ],
    ['a single code search', times(1, 'tool-Grep'), 'Searched code'],
    [
      'repeated code searches',
      [...times(2, 'tool-Grep'), step('tool-Glob')],
      'Searched code 3 times',
    ],
    ['web searches', times(2, 'tool-WebSearch'), 'Searched the web'],
    ['page fetches', times(2, 'tool-WebFetch'), 'Fetched 2 pages'],
    ['one command', times(1, 'tool-Bash'), 'Ran 1 command'],
    [
      'commands by count, described or not',
      [step('tool-Bash'), command('Check QA build progress'), command('Run the dry gates')],
      'Ran 3 commands',
    ],
    [
      'edits across writers',
      [step('tool-Edit', { file_path: '/a.ts' }), step('tool-Write', { file_path: '/b.ts' })],
      'Edited 2 files',
    ],
    [
      'a codex subagent named only by its tool',
      [{ type: 'tool-x', toolName: 'CodexSubagent' }],
      'Ran 1 agent',
    ],
    ['to-do updates', times(2, 'tool-TodoWrite'), 'Updated to-dos'],
    [
      'tools it has no phrase for',
      [step('tool-codex_imageView'), step('tool-mcp__x__y')],
      'Used 2 tools',
    ],
  ])('summarizes %s', (_case, parts, label) => {
    expect(summarizeWorkRun(parts)).toBe(label);
  });

  it('shows at most two clauses, weightiest first-seen, in the order they happened', () => {
    const parts = [
      step('tool-Read', { file_path: '/a.ts' }),
      step('tool-Bash'),
      step('tool-Grep'),
      step('tool-Edit', { file_path: '/a.ts' }),
      step('tool-WebFetch'),
    ];
    expect(summarizeWorkRun(parts)).toBe('Ran 1 command, edited 1 file');
  });

  it('counts every file of a Codex patch once', () => {
    const patch = (...paths: string[]) => ({
      type: 'tool-Edit',
      input: { changes: paths.map((path) => ({ path })) },
    });
    expect(summarizeWorkRun([patch('/a.ts', '/b.ts'), patch('/a.ts', '/c.ts')])).toBe(
      'Edited 3 files',
    );
    expect(summarizeWorkRun([patch()])).toBe('Edited 1 file');
  });

  it('leaves a failed edit out of the files that changed', () => {
    const edit = (path: string, state: string) => ({
      ...step('tool-Edit', { file_path: path }),
      state,
    });
    const failed = edit('/locked.ts', 'output-error');
    expect(summarizeWorkRun([edit('/a.ts', 'output-available'), failed])).toBe('Edited 1 file');
    expect(summarizeWorkRun([failed])).toBe('Tried to edit 1 file');
  });

  it('lowercases the second clause and leaves the rest to the opened run', () => {
    const parts = [step('tool-Read'), step('tool-Grep'), step('tool-WebFetch')];
    expect(summarizeWorkRun(parts)).toBe('Read 1 file, searched code');
  });

  it('names thinking only when the run did nothing else', () => {
    expect(summarizeWorkRun(times(3, 'tool-Thinking'))).toBe('Thought');
    expect(summarizeWorkRun([step('tool-Thinking'), step('tool-Bash')])).toBe('Ran 1 command');
  });
});
