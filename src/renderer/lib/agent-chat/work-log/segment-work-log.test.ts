import { describe, expect, it } from 'vitest';
import { type IndexedPart, newestPending, segmentWorkLog } from './segment-work-log';

type Part = { type: string; text?: string; toolCallId?: string; state?: string };

const tool = (id: string, type = 'tool-Read', state = 'output-available'): Part => ({
  type,
  toolCallId: id,
  state,
});
const text = (value: string): Part => ({ type: 'text', text: value });

function indexed(parts: Part[]): IndexedPart<Part>[] {
  return parts.map((part, index) => ({ part, index }));
}

type IsStandalone = (part: Part, index: number) => boolean;

const neverStandalone: IsStandalone = () => false;
const noNested = new Set<string>();

/** Each segment as a short string: a run lists its step indexes, a part its own index. */
function layoutOf(parts: Part[], isStandalone = neverStandalone, nested = noNested): string[] {
  return segmentWorkLog(indexed(parts), nested, isStandalone).map((segment) =>
    segment.kind === 'run'
      ? `run:${segment.entries.map(({ index }) => index).join(',')}`
      : `part:${segment.index}`,
  );
}

describe('segmentWorkLog', () => {
  it('folds consecutive steps into one run, keyed by its first step so it keeps state as it grows', () => {
    const segments = segmentWorkLog(
      indexed([tool('a'), tool('b'), tool('c', 'tool-Bash')]),
      noNested,
      neverStandalone,
    );
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ kind: 'run', key: 'a' });
  });

  it('breaks runs on text, but not on blank text or bookkeeping parts', () => {
    expect(
      layoutOf([
        tool('a'),
        { type: 'step-start' },
        text('  '),
        tool('b', 'tool-TaskOutput'),
        tool('c'),
        text('Found it.'),
        tool('d'),
      ]),
    ).toEqual(['run:0,4', 'part:5', 'run:6']);
  });

  it('renders standalone parts on their own, splitting the run around them', () => {
    const isStandalone = (_part: Part, index: number) => index === 1;
    expect(layoutOf([tool('a'), tool('b'), tool('c')], isStandalone)).toEqual([
      'run:0',
      'part:1',
      'run:2',
    ]);
  });

  it('keeps non-tool parts such as data cards out of runs', () => {
    expect(layoutOf([tool('a'), { type: 'data-compact' }, tool('b')])).toEqual([
      'run:0',
      'part:1',
      'run:2',
    ]);
  });

  it('leaves a subagent’s own steps to its card', () => {
    const subagent = tool('task', 'tool-Agent');
    const isStandalone = (part: Part) => part.type === 'tool-Agent';
    expect(
      layoutOf(
        [subagent, tool('task:1'), tool('task:2'), tool('b')],
        isStandalone,
        new Set(['task:1', 'task:2']),
      ),
    ).toEqual(['part:0', 'run:3']);
  });

  it('falls back to a positional key for a run whose first step has no id', () => {
    const [run] = segmentWorkLog(
      [{ part: { type: 'tool-Read' }, index: 4 }],
      noNested,
      neverStandalone,
    );
    expect(run).toMatchObject({ kind: 'run', key: 'run-4' });
  });
});

describe('newestPending', () => {
  const isPending = (part: Part) => part.state === 'input-available';
  const runs = (parts: Part[], isStandalone = neverStandalone) =>
    segmentWorkLog(indexed(parts), noNested, isStandalone).flatMap((s) =>
      s.kind === 'run' ? [s] : [],
    );

  it('finds an unfinished step even before a finished one, and the newest when several run', () => {
    const [run] = runs([tool('a', 'tool-Bash', 'input-available'), tool('b')]);
    expect(newestPending(run.entries, isPending)?.toolCallId).toBe('a');
    const [parallel] = runs([
      tool('a', 'tool-Bash', 'input-available'),
      tool('c', 'tool-Grep', 'input-available'),
    ]);
    expect(newestPending(parallel.entries, isPending)?.toolCallId).toBe('c');
  });

  it('keeps an earlier run live when a standalone card split it from a finished later run', () => {
    const isStandalone = (part: Part) => part.toolCallId === 'card';
    const [first, last] = runs(
      [tool('a', 'tool-Bash', 'input-available'), tool('card'), tool('b')],
      isStandalone,
    );
    expect(newestPending(first.entries, isPending)?.toolCallId).toBe('a');
    expect(newestPending(last.entries, isPending)).toBeUndefined();
  });
});
