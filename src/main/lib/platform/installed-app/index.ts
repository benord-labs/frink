import { app } from 'electron';

/** Read when a copy built or run from source starts, and by nothing else. */
const DEV_ENV = ['ELECTRON_RENDERER_URL', 'FRINK_CDP_PORT', 'FRINK_QA_BUNDLE'] as const;

/** Chromium switches that let another program watch or drive Frink. A script runs before Chromium
 * reads these; `build.electronFuses` in package.json closes the ones read earlier. */
const WATCHING_SWITCHES = [
  'remote-debugging-port',
  'remote-debugging-pipe',
  'remote-debugging-address',
  'log-net-log',
  'net-log-capture-mode',
  'ssl-key-log-file',
] as const;

/** Chromium writes the keys of Frink's encrypted connections to the file this names. */
const KEY_LOG_ENV = 'SSLKEYLOGFILE';

/** Whether this is a packaged Frink, not `electron <folder>`. */
export const isInstalledApp = (proc: NodeJS.Process = process): boolean =>
  Boolean(proc.versions.electron) && !proc.defaultApp;

type CommandLine = { removeSwitch(name: string): void };

/** Nobody may point an installed Frink at a page of theirs or open a debugging port. Runs before the
 * app is ready, when Chromium opens that port. */
export function closeDebugging(
  proc: NodeJS.Process = process,
  commandLine: () => CommandLine = () => app.commandLine,
): void {
  if (!isInstalledApp(proc)) return;
  for (const name of [...DEV_ENV, KEY_LOG_ENV]) delete proc.env[name];
  for (const name of WATCHING_SWITCHES) commandLine().removeSwitch(name);
}
