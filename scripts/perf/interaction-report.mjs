/** Pure summaries for scripts/perf/interactions.mjs: no CDP, no app, so each is unit-tested. */
import os from 'node:os';
import { join } from 'node:path';
import { threadsNamed } from './restyles.mjs';

const percentile = (values, p) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
};

/**
 * Long RunTasks on the named threads with wall time beside thread CPU time. A task whose CPU is
 * under half its wall time spent most of it off the CPU: waiting for a core, a disk, paging or a lock.
 */
export function longTasks(events, threadName, { minMs = 50 } = {}) {
  const threads = threadsNamed(events, threadName);
  return events
    .filter(
      (e) =>
        e.ph === 'X' &&
        e.name === 'RunTask' &&
        e.dur >= minMs * 1000 &&
        threads.has(`${e.pid}:${e.tid}`),
    )
    .map((e) => {
      const ms = Math.round(e.dur / 1000);
      const cpuMs = e.tdur === undefined ? null : Math.round(e.tdur / 1000);
      return { ms, cpuMs, offCpu: cpuMs !== null && cpuMs < ms / 2 };
    })
    .sort((a, b) => b.ms - a.ms);
}

export const ACTION_MARK = 'perf:action-start';

/**
 * Keep only what ran after the action began: starting a trace itself costs a long task on each
 * main thread, which would otherwise rank as the interaction's cost.
 */
function actionMark(events) {
  const mark = events.find((e) => e.name === 'TimeStamp' && e.args?.data?.message === ACTION_MARK);
  if (!mark) throw new Error(`the trace has no ${ACTION_MARK} marker`);
  return mark;
}

export function sinceAction(events) {
  const mark = actionMark(events);
  return events
    .filter((e) => !(e.name === 'RunTask' && e.ts + (e.dur ?? 0) <= mark.ts))
    .map((e) => (e.name === 'RunTask' && e.ts < mark.ts ? afterMark(e, mark.ts) : e));
}

/** The part of a task that ran after `at`; its CPU time is scaled by the same share. */
function afterMark(task, at) {
  const dur = task.ts + task.dur - at;
  const clipped = { ...task, ts: at, dur };
  if (task.tdur !== undefined) clipped.tdur = Math.round((task.tdur * dur) / task.dur);
  return clipped;
}

/** The trace for the restyle summary: no recalc, or record leading to one, from before the action. */
export function restylesSinceAction(events) {
  const { ts } = actionMark(events);
  const restyle = (e) => e.name === 'UpdateLayoutTree' || e.name.endsWith('InvalidationTracking');
  return events.filter((e) => !(restyle(e) && e.ts < ts));
}

/**
 * A Long Animation Frame entry, reduced to what the report reads. Style/layout runs from
 * styleAndLayoutStart to the end of the frame. Self-contained: the runner inlines its source
 * into the page's observer.
 */
export function frameTiming(e) {
  return {
    duration: e.duration,
    styleAndLayoutDuration: e.styleAndLayoutStart
      ? e.startTime + e.duration - e.styleAndLayoutStart
      : 0,
    scripts: e.scripts.map((s) => ({
      duration: s.duration,
      invoker: s.invoker,
      sourceURL: s.sourceURL,
      sourceFunctionName: s.sourceFunctionName,
    })),
  };
}

/** Event Timing entries (`{ name, duration, inputDelay, processing, presentation }`) → latency. */
export function summarizeInteractions(entries) {
  const durations = entries.map((e) => Math.round(e.duration));
  const worst = entries.reduce((a, b) => (b.duration > (a?.duration ?? -1) ? b : a), null);
  return {
    count: entries.length,
    p50: percentile(durations, 50),
    p95: percentile(durations, 95),
    worst,
  };
}

/** The slowest Long Animation Frame with its style/layout share and the script that cost most. */
export function worstFrame(frames) {
  const worst = frames.reduce((a, b) => (b.duration > (a?.duration ?? -1) ? b : a), null);
  if (!worst) return null;
  const scripts = worst.scripts ?? [];
  const scriptMs = scripts.reduce((sum, s) => sum + s.duration, 0);
  const top = scripts.reduce((a, b) => (b.duration > (a?.duration ?? -1) ? b : a), null);
  return {
    ms: Math.round(worst.duration),
    scriptMs: Math.round(scriptMs),
    styleLayoutMs: Math.round(worst.styleAndLayoutDuration ?? 0),
    topScript: top
      ? `${top.sourceFunctionName || top.invoker || '(anonymous)'} ${top.sourceURL?.split('/').pop() ?? ''} ${Math.round(top.duration)}ms`.trim()
      : null,
  };
}

/**
 * Heap after forced GC at 0, N and 2N cycles. Growth is "linear" only when both halves grow by
 * more than `minGrowthMb` and by similar amounts; one-off warm-up growth reads as "settles".
 */
export function heapTrend(samples, { minGrowthMb = 5 } = {}) {
  const [a, b, c] = samples.map((s) => s.usedMb);
  if (c === undefined) return 'incomplete';
  const first = b - a;
  const second = c - b;
  if (second < minGrowthMb) return first < minGrowthMb ? 'flat' : 'settles';
  if (first < minGrowthMb) return 'grows late';
  return second >= first / 2 ? 'linear' : 'slowing';
}

/**
 * A scenario's verdict. A slow frame is a code cost only when the main thread really ran for it.
 * Off-CPU time is the machine's fault ("starved") only when it was oversubscribed; otherwise the
 * thread waited on something else, which is worth a look but is not slow code either.
 */
export function verdict(result, { budgetMs = 50, responseMs = 100, oversubscribed = false } = {}) {
  const tasks = [...result.renderer, ...result.browser];
  const worstMs = Math.max(result.frame?.ms ?? 0, ...tasks.map((t) => t.ms));
  if (worstMs <= budgetMs)
    return slowResponse(result.switchMs, responseMs) ? 'slow response' : 'clean';
  if (tasks.length > 0 && tasks.every((t) => t.offCpu))
    return oversubscribed ? 'starved' : 'off-CPU wait';
  return costSide(result);
}

const slowResponse = (switchMs = {}, responseMs) =>
  Object.values(switchMs).some((ms) => ms > responseMs);

/** Which thread's on-CPU time made the run slow: the main process, or the renderer. */
function costSide({ frame, renderer, browser }) {
  const ran = (list) => Math.max(0, ...list.filter((t) => !t.offCpu).map((t) => t.ms));
  return ran(browser) > Math.max(ran(renderer), frame?.ms ?? 0)
    ? 'main-process cost'
    : 'renderer cost';
}

/** Why a run's numbers cannot be trusted, or null. Each case leaves an idle or unseen app. */
export function invalidRun(plan, { hidden, keys, streaming }) {
  if (hidden) return 'the window was hidden during the trace, so it drew no frames';
  if (plan.typed && keys < plan.typed * 0.9)
    return `typed ${plan.typed} keys but timed ${keys}; typing did not reach the page`;
  if (plan.streams && streaming < plan.streams)
    return `${plan.streams} chat(s) should have streamed through the trace; ${streaming} still were`;
  return null;
}

/** Scenarios worst-first, as a Markdown table for the PR body. */
export function formatTable(results) {
  const ranked = [...results].sort((a, b) => worstMs(b) - worstMs(a));
  const rows = ranked.map((r) => {
    const top = (tasks) => (tasks[0] ? `${tasks[0].ms} / ${tasks[0].cpuMs ?? '?'}` : '—');
    const input = r.interactions.count
      ? `${r.interactions.p50} / ${r.interactions.p95} (${r.interactions.count})`
      : '—';
    const frame = r.frame
      ? `${r.frame.ms} (script ${r.frame.scriptMs}, style+layout ${r.frame.styleLayoutMs})`
      : '—';
    const name = r.switchMs
      ? `${r.name} (${Object.entries(r.switchMs)
          .map(([k, ms]) => `${k} ${ms} ms`)
          .join(', ')})`
      : r.name;
    return `| ${name} | ${r.verdict} | ${frame} | ${r.frame?.topScript ?? '—'} | ${input} | ${top(r.renderer)} | ${top(r.browser)} |`;
  });
  return [
    '| Scenario | Verdict | Worst frame ms | Top script in it | Input p50 / p95 ms (n) | Renderer long task wall / CPU ms | Main-process long task wall / CPU ms |',
    '|---|---|---|---|---|---|---|',
    ...rows,
  ].join('\n');
}

const worstMs = (r) => Math.max(r.frame?.ms ?? 0, r.renderer[0]?.ms ?? 0, r.browser[0]?.ms ?? 0);

/** The runner's flags. Counts that would measure nothing are refused rather than reported. */
export function parseArgs(argv, env) {
  const value = (flag, fallback) => {
    const inline = argv.find((arg) => arg.startsWith(`${flag}=`));
    if (!inline && !argv.includes(flag)) return fallback;
    // Both forms get one check, so `--flag=` and a trailing `--flag` fail alike.
    const given = inline ? inline.slice(flag.length + 1) : argv[argv.indexOf(flag) + 1];
    if (!given || given.startsWith('--')) throw new Error(`${flag} needs a value`);
    return given;
  };
  const count = (flag, fallback, min) => {
    const n = Number(value(flag, fallback));
    if (!Number.isInteger(n) || n < min)
      throw new Error(`${flag} must be a whole number of at least ${min}`);
    return n;
  };
  return {
    port: value('--port', env.FRINK_QA_PORT || '9223'),
    scenario: value('--scenario', null),
    runs: count('--runs', '2', 1),
    memory: count('--memory', '0', 0),
    out: value('--out', join(os.tmpdir(), `frink-interactions-${Date.now()}`)),
    keepTraces: argv.includes('--keep-traces'),
  };
}

/** One scenario's result row. Typing is timed per key; other scenarios use Event Timing. */
export function buildResult({ name, load, cores, perf, events, extra }) {
  const result = {
    name,
    load: Number(load.toFixed(1)),
    frame: worstFrame(perf.frames),
    interactions: summarizeInteractions(perf.keys.length ? perf.keys : perf.events),
    renderer: longTasks(events, 'CrRendererMain'),
    browser: longTasks(events, 'CrBrowserMain'),
    ...extra,
  };
  result.verdict = verdict(result, { oversubscribed: load > cores });
  return result;
}

/** The scenarios to run: none when only the heap is checked, one when named, otherwise all. */
export function scenarioNames({ memory, scenario }, all) {
  if (memory) return [];
  if (!scenario) return all;
  if (!all.includes(scenario)) throw new Error(`--scenario must be one of: ${all.join(', ')}`);
  return [scenario];
}
