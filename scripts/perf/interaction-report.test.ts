import { describe, expect, it } from 'vitest';
import {
  buildResult,
  formatTable,
  frameTiming,
  heapTrend,
  invalidRun,
  longTasks,
  parseArgs,
  restylesSinceAction,
  scenarioNames,
  sinceAction,
  summarizeInteractions,
  verdict,
  worstFrame,
} from './interaction-report.mjs';

const thread = (pid: number, tid: number, name: string) => ({
  ph: 'M',
  name: 'thread_name',
  pid,
  tid,
  args: { name },
});
type RunTask = {
  ph: string;
  name: string;
  pid: number;
  tid: number;
  ts: number;
  dur: number;
  tdur?: number;
};
function task(pid: number, tid: number, durMs: number, cpuMs?: number): RunTask {
  const event: RunTask = { ph: 'X', name: 'RunTask', pid, tid, ts: 0, dur: durMs * 1000 };
  if (cpuMs !== undefined) event.tdur = cpuMs * 1000;
  return event;
}

describe('longTasks', () => {
  const events = [
    thread(1, 1, 'CrBrowserMain'),
    thread(2, 1, 'CrRendererMain'),
    task(1, 1, 300, 290),
    task(2, 1, 120, 20),
    task(2, 1, 30, 30),
    task(2, 1, 80),
  ];

  it('keeps only the named thread, longest first, and marks tasks mostly spent off the CPU', () => {
    expect(longTasks(events, 'CrRendererMain')).toEqual([
      { ms: 120, cpuMs: 20, offCpu: true },
      { ms: 80, cpuMs: null, offCpu: false },
    ]);
    expect(longTasks(events, 'CrBrowserMain')).toEqual([{ ms: 300, cpuMs: 290, offCpu: false }]);
  });
});

describe('summarizeInteractions', () => {
  it('reports count, percentiles and the worst entry', () => {
    const entries = [10, 20, 30, 200].map((duration) => ({ name: 'keydown', duration }));
    const summary = summarizeInteractions(entries);
    expect(summary).toMatchObject({ count: 4, p50: 30, p95: 200 });
    expect(summary.worst?.duration).toBe(200);
    expect(summarizeInteractions([])).toMatchObject({ count: 0, p50: 0, worst: null });
  });
});

describe('worstFrame', () => {
  it('splits the slowest frame into script and style/layout and names its costliest script', () => {
    const frame = worstFrame([
      { duration: 60, styleAndLayoutDuration: 5, scripts: [] },
      {
        duration: 140,
        styleAndLayoutDuration: 70,
        scripts: [
          {
            duration: 20,
            invoker: 'click',
            sourceURL: 'file:///a/index.js',
            sourceFunctionName: '',
          },
          { duration: 45, sourceURL: 'file:///a/chunk.js', sourceFunctionName: 'renderRows' },
        ],
      },
    ]);
    expect(frame).toEqual({
      ms: 140,
      scriptMs: 65,
      styleLayoutMs: 70,
      topScript: 'renderRows chunk.js 45ms',
    });
    expect(worstFrame([])).toBeNull();
  });
});

describe('heapTrend', () => {
  const at = (...usedMb: number[]) => usedMb.map((mb) => ({ usedMb: mb }));
  it('tells steady growth from warm-up and noise', () => {
    expect(heapTrend(at(100, 130, 160))).toBe('linear');
    expect(heapTrend(at(100, 140, 141))).toBe('settles');
    expect(heapTrend(at(100, 101, 102))).toBe('flat');
    expect(heapTrend(at(100, 101, 140))).toBe('grows late');
    // Still growing after warm-up, just less: a leak that slows is not a heap that settled.
    expect(heapTrend(at(0, 20, 26))).toBe('slowing');
    expect(heapTrend(at(100, 101))).toBe('incomplete');
  });
});

describe('verdict', () => {
  const t = (ms: number, offCpu = false) => ({ ms, cpuMs: offCpu ? 1 : ms, offCpu });
  it('blames code only when the thread really ran', () => {
    expect(verdict({ frame: { ms: 20 }, renderer: [], browser: [] })).toBe('clean');
    expect(verdict({ frame: { ms: 90 }, renderer: [t(90)], browser: [] })).toBe('renderer cost');
    expect(verdict({ frame: null, renderer: [], browser: [t(400)] })).toBe('main-process cost');
    expect(verdict({ frame: { ms: 110 }, renderer: [t(110)], browser: [t(78)] })).toBe(
      'renderer cost',
    );
  });

  // Long Animation Frames start above 50 ms, so a rounded 50 is the shortest one there is.
  it('reads a frame at the budget as clean, not as a cost', () => {
    expect(verdict({ frame: { ms: 50 }, renderer: [], browser: [] })).toBe('clean');
    expect(verdict({ frame: { ms: 51 }, renderer: [], browser: [] })).toBe('renderer cost');
  });

  // A switch is judged on press-to-paint, which no frame or task captures; RAIL gives 100 ms.
  it('reads a chat switch slower than a response budget as a cost even with clean frames', () => {
    const quiet = { frame: null, renderer: [], browser: [] };
    expect(verdict({ ...quiet, switchMs: { '320 messages': 96, 'multi-MB': 65 } })).toBe('clean');
    expect(verdict({ ...quiet, switchMs: { '320 messages': 180 } })).toBe('slow response');
  });

  // Settings measured 106 ms wall / 10 ms CPU at load 5 on 10 cores: no core was short, so the
  // thread waited on something else (disk, paging, a lock), which is not the machine's fault.
  it('calls off-CPU time starvation only when the machine was oversubscribed', () => {
    const run = { frame: { ms: 90 }, renderer: [t(90, true)], browser: [t(106, true)] };
    expect(verdict(run, { oversubscribed: true })).toBe('starved');
    expect(verdict(run)).toBe('off-CPU wait');
  });
});

describe('invalidRun', () => {
  const ok = { hidden: false, keys: 0, streaming: 0 };
  it('accepts a visible run that did what its scenario needs', () => {
    expect(invalidRun({}, ok)).toBeNull();
    expect(invalidRun({ typed: 120, streams: 1 }, { ...ok, keys: 118, streaming: 1 })).toBeNull();
  });

  // Each of these leaves an idle or unseen app, whose clean numbers would read as refuted.
  it('rejects a window hidden at any point in the trace, even if visible again by its end', () => {
    expect(invalidRun({}, { ...ok, hidden: true })).toMatch(/hidden/);
  });
  it('rejects typing that did not reach the page', () => {
    expect(invalidRun({ typed: 120 }, { ...ok, keys: 40 })).toMatch(/typed 120 keys but timed 40/);
  });
  it('rejects a stream that stopped before the trace ended', () => {
    expect(invalidRun({ streams: 4 }, { ...ok, streaming: 3 })).toMatch(/4 chat\(s\).*3 still/);
  });
});

describe('formatTable', () => {
  it('ranks scenarios by their worst frame or task', () => {
    const base = {
      interactions: { count: 0, p50: 0, p95: 0, worst: null },
      renderer: [],
      browser: [],
    };
    const table = formatTable([
      {
        ...base,
        name: 'settings',
        verdict: 'clean',
        frame: { ms: 30, scriptMs: 10, styleLayoutMs: 5, topScript: null },
      },
      {
        ...base,
        name: 'queue',
        verdict: 'main-process cost',
        frame: null,
        browser: [{ ms: 374, cpuMs: 360, offCpu: false }],
      },
    ]);
    expect(
      formatTable([
        { ...base, name: 'chat-switch', verdict: 'clean', frame: null, switchMs: { a: 96, b: 65 } },
      ]),
    ).toMatch(/\| chat-switch \(a 96 ms, b 65 ms\) \| clean \|/);
    const rows = table.split('\n').slice(2);
    expect(rows[0]).toMatch(/^\| queue \| main-process cost \| — \|.*\| 374 \/ 360 \|$/);
    expect(rows[1]).toMatch(/^\| settings \| clean \| 30 \(script 10, style\+layout 5\) \|/);
  });
});

describe('sinceAction', () => {
  it('drops the tasks the trace start-up ran before the action marker', () => {
    const early = { ...task(1, 1, 140), ts: 10 };
    const late = { ...task(1, 1, 90), ts: 300_000 };
    const mark = {
      name: 'TimeStamp',
      ts: 200_000,
      args: { data: { message: 'perf:action-start' } },
    };
    expect(sinceAction([early, mark, late])).toEqual([mark, late]);
    expect(() => sinceAction([early])).toThrow(/no perf:action-start marker/);
  });

  // Dropping it hid the post-marker cost; keeping it whole counted the pre-marker time.
  it('keeps only the part of a task after the marker, with CPU time scaled to match', () => {
    const straddling = { ...task(1, 1, 60), ts: 15 };
    const mark = {
      name: 'TimeStamp',
      ts: 20_000,
      args: { data: { message: 'perf:action-start' } },
    };
    const cpuBound = { ...task(1, 1, 60, 30), ts: 0 };
    expect(sinceAction([cpuBound, mark])).toEqual([
      { ...cpuBound, ts: 20_000, dur: 40_000, tdur: 20_000 },
      mark,
    ]);
    expect(sinceAction([{ ...straddling, dur: 1_000 }, mark])).toEqual([mark]);
    // A begin/end RunTask has no `dur`; it is judged by its start rather than kept as NaN.
    const { dur: _dur, ...unsized } = straddling;
    expect(sinceAction([unsized, mark])).toEqual([mark]);
  });
});

describe('parseArgs', () => {
  it('reads the flags, with two runs and no heap check by default', () => {
    expect(
      parseArgs(['--scenario', 'typing', '--keep-traces'], { FRINK_QA_PORT: '40087' }),
    ).toMatchObject({
      port: '40087',
      scenario: 'typing',
      runs: 2,
      memory: 0,
      keepTraces: true,
    });
  });

  // `--runs 0` left no result and crashed the report; a negative or non-numeric `--memory` ran
  // no cycles and read "flat".
  it('refuses run and cycle counts that would measure nothing', () => {
    expect(() => parseArgs(['--runs', '0'], {})).toThrow(/--runs/);
    expect(() => parseArgs(['--memory', '-1'], {})).toThrow(/--memory/);
    expect(() => parseArgs(['--memory', 'lots'], {})).toThrow(/--memory/);
  });

  // A trailing `--scenario` ran the whole suite; `--out --keep-traces` made a dir named `--keep-traces`.
  it('refuses a flag whose value is missing instead of taking the next flag or the default', () => {
    expect(() => parseArgs(['--scenario'], {})).toThrow(/--scenario needs a value/);
    expect(() => parseArgs(['--out', '--keep-traces'], {})).toThrow(/--out needs a value/);
    expect(() => parseArgs(['--scenario='], {})).toThrow(/--scenario needs a value/);
    expect(() => parseArgs(['--memory='], {})).toThrow(/--memory needs a value/);
    expect(() => parseArgs(['--scenario=--typing'], {})).toThrow(/--scenario needs a value/);
  });

  it('reads the --flag=value form too', () => {
    expect(parseArgs(['--memory=3', '--scenario=typing'], {})).toMatchObject({
      memory: 3,
      scenario: 'typing',
    });
  });
});

describe('buildResult', () => {
  const perf = (keys: number[], events: number[]) => ({
    frames: [],
    keys: keys.map((duration) => ({ name: 'key', duration })),
    events: events.map((duration) => ({ name: 'click', duration })),
  });
  const events = [thread(2, 1, 'CrRendererMain'), task(2, 1, 120, 20)];
  const row = (p: ReturnType<typeof perf>, load: number) =>
    buildResult({ name: 'x', load, cores: 10, perf: p, events, extra: { switchMs: { a: 96 } } });

  // Event Timing drops keys under 16 ms, so typing must be read from the per-key timings.
  it('reads typing from per-key timings and other scenarios from Event Timing', () => {
    expect(row(perf([3, 5], [40]), 2).interactions.count).toBe(2);
    expect(row(perf([], [40]), 2).interactions).toMatchObject({ count: 1, p50: 40 });
  });

  it('judges off-CPU time against the load the run saw', () => {
    expect(row(perf([], []), 12.4)).toMatchObject({
      load: 12.4,
      verdict: 'starved',
      switchMs: { a: 96 },
    });
    expect(row(perf([], []), 4).verdict).toBe('off-CPU wait');
  });
});

describe('scenarioNames', () => {
  it('runs every scenario, the named one, or none when only the heap is checked', () => {
    expect(scenarioNames({ memory: 0, scenario: null }, ['a', 'b'])).toEqual(['a', 'b']);
    expect(scenarioNames({ memory: 0, scenario: 'b' }, ['a', 'b'])).toEqual(['b']);
    expect(scenarioNames({ memory: 15, scenario: 'b' }, ['a', 'b'])).toEqual([]);
  });

  // A typo used to reach SCENARIOS[name] as a TypeError, reported as "not measured" with exit 0.
  it('refuses a name that is not a scenario, listing the valid ones', () => {
    expect(() => scenarioNames({ memory: 0, scenario: 'typng' }, ['typing', 'panes'])).toThrow(
      '--scenario must be one of: typing, panes',
    );
  });
});

describe('frameTiming', () => {
  // Long Animation Frame entries carry styleAndLayoutStart, not a duration: copying a
  // styleAndLayoutDuration field read undefined, so every real frame showed 0 ms of style/layout.
  it('derives style/layout time from styleAndLayoutStart to the end of the frame', () => {
    const entry = { startTime: 100, duration: 140, styleAndLayoutStart: 170, scripts: [] };
    expect(frameTiming(entry)).toEqual({ duration: 140, styleAndLayoutDuration: 70, scripts: [] });
    expect(frameTiming({ ...entry, styleAndLayoutStart: 0 }).styleAndLayoutDuration).toBe(0);
  });

  it('keeps only the script fields the report reads', () => {
    const script = {
      duration: 45,
      invoker: 'click',
      sourceURL: 'a.js',
      sourceFunctionName: 'f',
      extra: 1,
    };
    expect(
      frameTiming({ startTime: 0, duration: 60, styleAndLayoutStart: 0, scripts: [script] })
        .scripts,
    ).toEqual([{ duration: 45, invoker: 'click', sourceURL: 'a.js', sourceFunctionName: 'f' }]);
  });
});

describe('restylesSinceAction', () => {
  // A slow recalc before the marker belongs to the trace's start-up, not the action.
  it('drops style recalcs and invalidation records from before the action marker', () => {
    const mark = { name: 'TimeStamp', ts: 1_000, args: { data: { message: 'perf:action-start' } } };
    const early = { name: 'UpdateLayoutTree', ph: 'X', ts: 500, dur: 30_000 };
    const earlyRecord = { name: 'StyleRecalcInvalidationTracking', ts: 400 };
    const late = { name: 'UpdateLayoutTree', ph: 'X', ts: 2_000, dur: 30_000 };
    const other = { name: 'RunTask', ph: 'X', ts: 10, dur: 5 };
    expect(restylesSinceAction([other, earlyRecord, early, mark, late])).toEqual([
      other,
      mark,
      late,
    ]);
  });
});
