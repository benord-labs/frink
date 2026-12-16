import { describe, expect, it } from 'vitest';
import { summarizeWorkRun } from './summarize-work-run';

type StepInput = { file_path?: string };
type Part = { type: string; toolName?: string; input?: StepInput };

const step = (type: string, input?: StepInput): Part => ({ type, input });
const times = (count: number, type: string): Part[] =>
  Array.from({ length: count }, () => step(type));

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
    expect(summarizeWorkRun(parts).label).toBe(label);
  });

  it('shows at most two clauses, weightiest first-seen, in the order they happened', () => {
    const parts = [
      step('tool-Read', { file_path: '/a.ts' }),
      step('tool-Bash'),
      step('tool-Grep'),
      step('tool-Edit', { file_path: '/a.ts' }),
      step('tool-WebFetch'),
    ];
    expect(summarizeWorkRun(parts).label).toBe('Ran 1 command, edited 1 file, and 3 other actions');
  });

  it('lowercases the second clause and counts a single leftover as one action', () => {
    const parts = [step('tool-Read'), step('tool-Grep'), step('tool-WebFetch')];
    expect(summarizeWorkRun(parts).label).toBe('Read 1 file, searched code, and 1 other action');
  });

  it('names thinking only when the run did nothing else', () => {
    expect(summarizeWorkRun(times(3, 'tool-Thinking')).label).toBe('Thought');
    expect(summarizeWorkRun([step('tool-Thinking'), step('tool-Bash')]).label).toBe(
      'Ran 1 command',
    );
  });

  it('leads with the weightiest action’s first step, for the row icon', () => {
    const edit = step('tool-Edit', { file_path: '/a.ts' });
    expect(summarizeWorkRun([step('tool-Read'), edit, step('tool-Edit')]).lead).toBe(edit);
  });
});
