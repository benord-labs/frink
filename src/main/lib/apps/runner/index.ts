import { timingSafeEqual } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import log from 'electron-log';
import { LAUNCH_FLAGS } from '../../../../shared/launch-flags';
import type { AppRunState } from '../../../../shared/types/apps';
import { Listeners } from '../../../../shared/utils/listeners';
import { findApp, installedApps, isLocal, type LocalApp, requireApp } from '../installed';
import { appsBot } from '../host';
import { type AppRun, Halt, needsSetup, runOnce } from './attempt';
import { AppOutput } from './command';
import { endLeftovers } from './leftovers';
import { STOPPED } from './messages';

const RESTART_DELAY_MS = 1_000;
const MAX_RESTARTS = 3;
const RESTART_WINDOW_MS = 10 * 60_000;

type Attempt = { abort: AbortController; done: Promise<void> };
type Run = AppRun & {
  state: AppRunState;
  /** When the app ended by itself, since the owner last clicked. */
  crashes: number[];
  attempt: Attempt | null;
};

const runs = new Map<string, Run>();
const listeners = new Listeners();
let quitting = false;

/** Runs after any change to an app's state, its tools or the app list; returns the unsubscribe. */
export function onAppsChanged(listener: () => void): () => void {
  return listeners.subscribe(listener);
}

export function appsChanged(): void {
  for (const listener of listeners) listener();
}

function setState(run: Run, state: AppRunState): void {
  run.state = state;
  log.info(`[apps] ${run.id}: ${state.phase}`);
  appsChanged();
}

const nameOf = (id: string): string => findApp(id)?.name ?? id;

/** One that has run before and was not started yet is about to be: Frink is still opening. */
export function runStateOf({ id, name, local }: LocalApp): AppRunState {
  const run = runs.get(id);
  if (run) return run.state;
  if (local.hasRun) return { phase: 'starting' };
  return { phase: 'stopped', message: STOPPED.notSetUp(name) };
}

/** Whether the app is up, checked and started by this Frink. */
export function isAppRunning(id: string): boolean {
  return runs.get(id)?.state.phase === 'running';
}

/** The last lines the app's commands printed, with its token hidden. */
export function appOutput(id: string): string {
  const run = runs.get(id);
  return run ? run.output.read(run.token) : '';
}

/** The token of an app that is up. */
export function runningToken(id: string): string | null {
  return isAppRunning(id) ? (runs.get(id)?.token ?? null) : null;
}

/** The app a token belongs to, while a process Frink started has it. */
export function appOfToken(token: string): string | null {
  const given = Buffer.from(token);
  for (const { id, token: own, command } of runs.values()) {
    if (own === null || command === null) continue;
    const known = Buffer.from(own);
    if (known.length === given.length && timingSafeEqual(known, given)) return id;
  }
  return null;
}

/** The state after the app ended by itself: about to start again, unless it keeps happening. */
function afterCrash(run: Run): AppRunState {
  const now = Date.now();
  const recent = run.crashes.filter((at) => now - at < RESTART_WINDOW_MS);
  run.crashes = [...recent, now];
  if (recent.length < MAX_RESTARTS) return { phase: 'starting' };
  return { phase: 'stopped', message: STOPPED.keepsStopping(nameOf(run.id)) };
}

/** Starts the app and starts it again after a crash, until it stops for good. Never rejects. */
async function keepRunning(run: Run, signal: AbortSignal): Promise<void> {
  const report = (state: AppRunState): void => {
    if (!signal.aborted) setState(run, state);
  };
  try {
    do {
      await runOnce(run, { signal, report, crashed: () => report(afterCrash(run)) });
      if (signal.aborted || run.state.phase === 'stopped') return;
      await sleep(RESTART_DELAY_MS, null, { signal });
    } while (!signal.aborted);
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof Halt) return report(error.state);
    // Only the kind of error: its text may hold a command, a path or what the app printed.
    const kind = error instanceof Error ? error.name : 'not an Error';
    log.warn(`[apps] ${run.id}: start failed`, kind);
    report({ phase: 'stopped', message: STOPPED.failed(nameOf(run.id)) });
  }
}

/** Frink's exit does not wait for anything, so whatever is still running is ended at once. */
function killAll(): void {
  for (const run of runs.values()) run.command?.kill();
}

function newRun(id: string): Run {
  return {
    id,
    output: new AppOutput(),
    token: null,
    missedProgram: false,
    command: null,
    state: { phase: 'starting' },
    crashes: [],
    attempt: null,
  };
}

/** Starts an app, or restarts it. Returns at once; how it goes shows in its state. */
export function startApp(id: string): void {
  const app = requireApp(id);
  if (quitting || !isLocal(app)) return;
  if (!process.listeners('exit').includes(killAll)) process.once('exit', killAll);
  const run = runs.get(id) ?? newRun(id);
  runs.set(id, run);
  run.crashes = [];
  const last = run.attempt;
  last?.abort.abort();
  const abort = new AbortController();
  const done = Promise.resolve(last?.done).then(() => keepRunning(run, abort.signal));
  run.attempt = { abort, done };
  setState(run, { phase: needsSetup(app) ? 'setting_up' : 'starting' });
}

/** Stops an app that is still being set up or started. */
export function cancelApp(id: string): void {
  const run = runs.get(id);
  if (run?.state.phase !== 'setting_up' && run?.state.phase !== 'starting') return;
  run.attempt?.abort.abort();
  setState(run, { phase: 'stopped', message: STOPPED.cancelled(nameOf(id)) });
}

/** Stops an app and settles once its processes are gone. */
export async function stopApp(id: string): Promise<void> {
  const run = runs.get(id);
  if (!run) return;
  run.attempt?.abort.abort();
  setState(run, { phase: 'stopped', message: STOPPED.notRunning(nameOf(id)) });
  await run.attempt?.done;
  if (!findApp(id)) runs.delete(id);
}

/** Not started when Frink opens, but a setup that a Frink crash left running still has to end. */
function endUnfinishedSetup(app: LocalApp): void {
  const done = endLeftovers(app.id).catch(() => undefined);
  const attempt = { abort: new AbortController(), done };
  runs.set(app.id, { ...newRun(app.id), state: runStateOf(app), attempt });
}

/** Starts the bot, then the added apps that have run before, in the background. */
export function startInstalledApps(): void {
  if (!LAUNCH_FLAGS.inAppBrowser) return;
  appsBot()
    ?.start()
    .catch((error) => log.warn('[apps] the bot did not start', error));
  if (process.platform === 'win32') return;
  for (const app of installedApps()) {
    if (!isLocal(app) || runs.has(app.id)) continue;
    if (app.local.hasRun) startApp(app.id);
    else endUnfinishedSetup(app);
  }
}

/** Frink is quitting: stops every app, and starts none after this. */
export async function stopAllApps(): Promise<void> {
  quitting = true;
  await appsBot()
    ?.stop()
    .catch((error) => log.warn('[apps] the bot did not stop', error));
  for (const run of runs.values()) run.attempt?.abort.abort();
  await Promise.all([...runs.values()].map((run) => run.attempt?.done));
}

export function resetAppRunnerForTests(): void {
  quitting = false;
  runs.clear();
  listeners.clear();
}
