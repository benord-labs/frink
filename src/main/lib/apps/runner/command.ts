import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import {
  adoptAgentProcess,
  killProcessTree,
  STOP_GRACE_MS,
  stopProcessTree,
} from '../../agent-runner/process-settlement';
import { resolveCommandShell } from '../../platform/command-shell';

const KEPT_CHARS = 16_000;
const SHOWN_LINES = 40;
/** How long an ended command's last output may take, when something it started holds it open. */
const LAST_OUTPUT_MS = 250;

/** The last output of an app's commands. In memory only, and never logged. */
export class AppOutput {
  private text = '';
  private cut = false;

  readonly add = (chunk: string): void => {
    const text = this.text + chunk;
    this.cut ||= text.length > KEPT_CHARS;
    this.text = text.slice(-KEPT_CHARS);
  };

  clear(): void {
    this.text = '';
    this.cut = false;
  }

  /** The last lines as plain text, with the token hidden. */
  read(token: string | null): string {
    // The first line may start in the middle of a token, which could then not be recognized.
    const whole = this.cut ? this.text.replace(/^[^\n]*\n?/, '') : this.text;
    const plain = stripVTControlCharacters(whole)
      .replace(/\r\n?/g, '\n')
      .replace(/(?![\n\t])[\p{Cc}\p{Cf}]/gu, '');
    const safe = token ? plain.replaceAll(token, '[hidden]') : plain;
    return safe.trimEnd().split('\n').slice(-SHOWN_LINES).join('\n');
  }
}

export type AppCommand = {
  /** Also its process group; undefined when it could not start. */
  pid: number | undefined;
  /** The exit code once the command itself has ended; null when a signal ended it. */
  ended: Promise<number | null>;
  /** Stops its whole process group and settles once that is gone. */
  stop: () => Promise<void>;
  /** Force-stops the group at once, for when Frink exits. */
  kill: () => void;
};

/** Runs one command line in the app's folder, in a process group of its own. */
export async function startCommand(
  line: string,
  { cwd, env, output }: { cwd: string; env: Record<string, string>; output: AppOutput },
): Promise<AppCommand> {
  const child = spawn(line, [], {
    cwd,
    env,
    shell: (await resolveCommandShell()) ?? true,
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  adoptAgentProcess(child);
  child.stdout.setEncoding('utf8').on('data', output.add);
  child.stderr.setEncoding('utf8').on('data', output.add);
  const closed = new Promise<void>((resolve) => {
    child.once('close', () => resolve());
    child.on('error', () => resolve());
  });
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', resolve);
    child.on('error', () => resolve(null));
  });
  let stopped: Promise<void> | undefined;
  return {
    pid: child.pid,
    ended: exited.then(async (code) => {
      await Promise.race([closed, sleep(LAST_OUTPUT_MS)]);
      return code;
    }),
    stop: () => (stopped ??= stopProcessTree(child, closed, STOP_GRACE_MS)),
    kill: () => killProcessTree(child),
  };
}

const PROGRAM = String.raw`(?<![\w.+-])([\w.+-]{1,40})`;
/** How shells and bun name a program they cannot find. zsh and bun put it last, after their own. */
const NOT_FOUND = [
  new RegExp(`command not found: ([\\w.+-]{1,40})(?![\\w.+-])`),
  new RegExp(`${PROGRAM}: command not found`),
  new RegExp(`sh: (?:(?:line )?\\d+: )?${PROGRAM}: not found`),
];
const EXIT_NOT_FOUND = 127;

/** The program a failed command could not find, '' when it does not say which, or null when that is
 * not why it failed. */
export function missingProgram(output: string, code: number | null): string | null {
  for (const pattern of NOT_FOUND) {
    const name = pattern.exec(output)?.[1];
    if (name) return name;
  }
  return code === EXIT_NOT_FOUND ? '' : null;
}
