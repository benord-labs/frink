import { stat } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import log from 'electron-log';
import {
  type AppDescription,
  type AppRunState,
  appBrowserKey,
} from '../../../../shared/types/apps';
import { buildSafeEnv } from '../../terminal/env';
import { describeApp } from '../description';
import { appHost, appsBot } from '../host';
import { appChanges, findApp, installedApps, isLocal, type LocalApp, saveApp } from '../installed';
import { readPluginFolder, sameAsk } from '../plugin-folder';
import { markToolsDown, markToolsUp, readToken, setUpTools } from '../tools';
import { type AppCommand, type AppOutput, missingProgram, startCommand } from './command';
import { endLeftovers, forgetRunning, noteRunning } from './leftovers';
import { STOPPED } from './messages';
import { canConnect, choosePort, originAt, portFreeWithin, portOf, portOwner } from './port';

/** Tries are counted, not timed, so a computer that slept does not fail a start. */
export const TIMING = { readyTries: 120, readyPollMs: 500, portWaitMs: 3_000 };

/** What Frink remembers about an app between its starts, in memory only. */
export type AppRun = {
  readonly id: string;
  readonly output: AppOutput;
  /** Hidden from the output it is shown with. */
  token: string | null;
  /** The last start could not find a program, which may be installed by now. */
  missedProgram: boolean;
  command: AppCommand | null;
};

export type AttemptHooks = {
  signal: AbortSignal;
  report: (state: AppRunState) => void;
  /** The app was up and ended by itself. Runs before its page closes. */
  crashed: () => void;
};

/** Ends an attempt with the state the owner then sees. */
export class Halt extends Error {
  constructor(readonly state: AppRunState) {
    super(state.phase);
  }
}

function stopped(message: string): Halt {
  return new Halt({ phase: 'stopped', message });
}

export function needsSetup({ local }: LocalApp): boolean {
  return local.commands.setup !== null && local.setupDue;
}

/** The app as its folder describes it now, if Frink may run it: same app, same commands and sites. */
async function readAllowedApp(id: string): Promise<LocalApp> {
  const app = findApp(id);
  if (!app || !isLocal(app)) throw new Error('The app is gone');
  const { folder } = app.local;
  const plugin = await readPluginFolder(folder);
  if (!plugin) {
    const there = await stat(folder).then(
      (found) => found.isDirectory(),
      () => false,
    );
    throw stopped(there ? STOPPED.badFile(app.name) : STOPPED.folderGone(app.name, folder));
  }
  if (plugin.id !== id) throw stopped(STOPPED.otherApp(app.name));
  const { name, description, page, mcp, commands, bot } = plugin;
  if (!sameAsk(plugin, app.local)) {
    throw new Halt({ phase: 'changed', commands, ...(bot && { bot }) });
  }
  return { ...app, name, description, page, mcp };
}

/** The user's PATH and folders, without Frink's credentials or its own variables. */
async function appEnv(run: AppRun, signal: AbortSignal): Promise<Record<string, string>> {
  const shellEnv = run.missedProgram
    ? appHost.refreshLoginShellEnv()
    : appHost.ensureLoginShellEnv();
  // A slow shell profile takes many seconds, which quitting Frink cannot wait for.
  await Promise.race([shellEnv, untilAborted(signal)]);
  signal.throwIfAborted();
  run.missedProgram = false;
  const safe = Object.entries(buildSafeEnv(process.env));
  return Object.fromEntries(safe.filter(([key]) => !key.startsWith('AGENTS_')));
}

function untilAborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

/** Runs one of the app's commands while `during` lasts, then ends everything it started. */
async function withCommand(
  run: AppRun,
  line: string,
  { cwd, env, signal }: { cwd: string; env: Record<string, string>; signal: AbortSignal },
  during: (command: AppCommand, group: number) => Promise<void>,
): Promise<void> {
  signal.throwIfAborted();
  const command = await startCommand(line, { cwd, env, output: run.output });
  if (command.pid === undefined) throw new Error('The command could not start');
  // Frink's own exit looks here for what is still running.
  run.command = command;
  try {
    await noteRunning(run.id, command.pid);
    signal.throwIfAborted();
    await during(command, command.pid);
  } finally {
    await command.stop();
    // Its process id may name another program from now on.
    run.command = null;
    forgetRunning(run.id);
  }
}

/** Why a command that should not have ended did. */
function endedBadly(run: AppRun, app: LocalApp, code: number | null, otherwise: string): Halt {
  log.info(`[apps] ${run.id}: ended with code ${code}`);
  const program = missingProgram(run.output.read(run.token), code);
  if (program === null) return stopped(otherwise);
  run.missedProgram = true;
  return stopped(STOPPED.needsProgram(app.name, program));
}

async function setUp(
  run: AppRun,
  app: LocalApp,
  env: Record<string, string>,
  { signal }: AttemptHooks,
): Promise<void> {
  const { commands, folder } = app.local;
  if (commands.setup === null) return;
  // Without the port and the token: installers run other people's code.
  await withCommand(run, commands.setup, { cwd: folder, env, signal }, async (command) => {
    const code = await Promise.race([command.ended, untilAborted(signal)]);
    signal.throwIfAborted();
    if (code !== 0) throw endedBadly(run, app, code ?? null, STOPPED.setupFailed(app.name));
  });
}

/** Saves a change to an app that is still added, and that no newer click has taken over. */
async function saveIfCurrent(
  app: LocalApp,
  signal: AbortSignal,
  change: () => Promise<LocalApp>,
): Promise<LocalApp> {
  const changed = await change();
  signal.throwIfAborted();
  const now = findApp(app.id);
  if (!now?.local) throw new Error('The app is gone');
  // The owner may have changed what the app may ask of the bot while it was starting.
  const saved = { ...changed, local: { ...changed.local, bot: now.local.bot } };
  saveApp(saved);
  return saved;
}

/** The app with a port it can have: the one it keeps, or another while it has never run. */
async function claimPort(app: LocalApp, signal: AbortSignal): Promise<LocalApp> {
  const port = portOf(app.origin);
  if (await portFreeWithin(port, TIMING.portWaitMs)) return app;
  if (app.local.hasRun) throw stopped(STOPPED.portTaken(app.name, port));
  return appChanges.runExclusive(() =>
    saveIfCurrent(app, signal, async () => ({
      ...app,
      origin: originAt(await choosePort(installedApps())),
    })),
  );
}

type Answer = { ours: boolean; description: AppDescription | null };

/** Asks the app to describe itself, once the process Frink started is what listens on its port. */
async function askApp(app: LocalApp, group: number, signal: AbortSignal): Promise<Answer> {
  const port = portOf(app.origin);
  const owner = (await canConnect(port)) ? await portOwner(group, port) : 'not_ours';
  if (owner === 'no_lsof') throw stopped(STOPPED.noLsof());
  if (owner === 'open') throw stopped(STOPPED.openToNetwork(app.name));
  if (owner === 'not_ours') return { ours: false, description: null };
  const description = await describeApp(app.origin, signal).catch(() => null);
  if (description && description.id !== app.id) throw stopped(STOPPED.badAnswer(app.name));
  return { ours: true, description };
}

async function waitUntilReady(
  run: AppRun,
  app: LocalApp,
  { command, group, signal }: { command: AppCommand; group: number; signal: AbortSignal },
): Promise<AppDescription> {
  const ended = command.ended.then((code) => ({ code }));
  let answered = false;
  for (let tries = 0; tries < TIMING.readyTries; tries++) {
    const { ours, description } = await askApp(app, group, signal);
    signal.throwIfAborted();
    if (description) return description;
    answered ||= ours;
    const end = await Promise.race([ended, sleep(TIMING.readyPollMs, null, { signal })]);
    if (end) throw endedBadly(run, app, end.code, STOPPED.endedEarly(app.name));
  }
  const { name, origin } = app;
  throw stopped(answered ? STOPPED.badAnswer(name) : STOPPED.noAnswer(name, portOf(origin)));
}

/** The next start sets the app up again, in case that is what it lacked. */
async function setUpNextTime(app: LocalApp, signal: AbortSignal): Promise<void> {
  await appChanges.runExclusive(() =>
    saveIfCurrent(app, signal, async () => ({ ...app, local: { ...app.local, setupDue: true } })),
  );
}

/** Connects the tools of an app that answered, then lets its page open. */
async function goLive(
  run: AppRun,
  app: LocalApp,
  icon: string | null,
  { signal, report }: AttemptHooks,
): Promise<void> {
  await appChanges.runExclusive(async () => {
    const live = await saveIfCurrent(app, signal, async () => ({
      ...app,
      icon: icon ?? app.icon,
      local: { ...app.local, hasRun: true, setupDue: false },
    }));
    markToolsUp(live);
    // Already logged. The page works without the tools, and the menu can turn them on.
    await setUpTools(live, run.token ?? undefined, true).catch(() => undefined);
    report({ phase: 'running' });
  });
}

/** One start of an app, until its process is gone. Settles when the app was up and then ended or was
 * stopped; throws a Halt when it cannot run. */
export async function runOnce(run: AppRun, hooks: AttemptHooks): Promise<void> {
  const { signal, report } = hooks;
  run.output.clear();
  // First, so they are gone even when the app may not start.
  await endLeftovers(run.id);
  const allowed = await readAllowedApp(run.id);
  const env = await appEnv(run, signal);
  const token = await readToken(run.id).catch(() => {
    throw stopped(STOPPED.noToken(allowed.name));
  });
  run.token = token;
  if (needsSetup(allowed)) {
    report({ phase: 'setting_up' });
    await setUp(run, allowed, env, hooks);
  }
  report({ phase: 'starting' });
  const app = await claimPort(allowed, signal);
  const { folder, commands } = app.local;
  const botUrl = await appsBot()?.url();
  const startEnv = {
    ...env,
    PORT: String(portOf(app.origin)),
    FRINK_APP_TOKEN: token,
    ...(botUrl && { FRINK_BOT_URL: botUrl }),
  };
  await withCommand(
    run,
    commands.start,
    { cwd: folder, env: startEnv, signal },
    async (command, group) => {
      const { icon } = await waitUntilReady(run, app, { command, group, signal }).catch(
        async (error) => {
          if (!signal.aborted) await setUpNextTime(app, signal);
          throw error;
        },
      );
      // By now the group also has the process that listens.
      await noteRunning(run.id, group);
      try {
        await goLive(run, app, icon, hooks);
        const end = await Promise.race([
          command.ended.then((code) => ({ code })),
          untilAborted(signal),
        ]);
        if (end && !signal.aborted) {
          log.info(`[apps] ${run.id}: ended with code ${end.code}`);
          hooks.crashed();
        }
      } finally {
        markToolsDown(run.id);
        appHost.disposeChatBrowser(appBrowserKey(run.id));
      }
    },
  );
}
