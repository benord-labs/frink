import { spawn } from 'node:child_process';
import path from 'node:path';
import type { IPty } from 'node-pty';
import { isInstalledApp } from '../platform/installed-app';

type WindowsPty = IPty & { _agent: { _getConsoleProcessList(): Promise<number[]> } };
type EndTree = (pid: number, done: () => void) => void;

/** Windows' own way to end a program and everything it started. Detached, so it also finishes
 * when Frink is quitting: Windows would end an ordinary child together with Frink. */
const endTree: EndTree = (pid, done) => {
  const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
  const args = ['/PID', String(pid), '/T', '/F'];
  const ending = spawn(taskkill, args, { detached: true, stdio: 'ignore', windowsHide: true });
  ending.once('exit', () => done()).once('error', () => done());
};

/** To end what runs in a terminal, node-pty starts Frink itself as plain Node to list it. An
 * installed Frink refuses that and would open a second time instead. */
export function closeWithoutNode(term: IPty, end: EndTree = endTree): IPty {
  // SAFETY: node-pty's Windows terminal has this agent; the packaged smoke test closes one with it.
  (term as WindowsPty)._agent._getConsoleProcessList = async () => [];
  const close = term.kill.bind(term);
  term.kill = () => end(term.pid, () => close());
  return term;
}

/** The same terminal, closed in that way where node-pty's own would not work. */
export const withClose = (term: IPty, proc: NodeJS.Process = process): IPty =>
  proc.platform === 'win32' && isInstalledApp(proc) ? closeWithoutNode(term) : term;
