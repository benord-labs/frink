import type { ChildProcess } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { killProcessTree, processTreeGone, signalProcessTree } from './signal-process-tree';
import { noteTaskGroupsNow } from './task-group-reaper';

/** How long a stop waits to note what the process's commands started before signalling. */
const PRE_STOP_NOTE_MS = 2_000;
/** Time a process gets to stop on its own before its process group is killed. */
export const STOP_GRACE_MS = 1500;
const STOP_TIMEOUT_MS = 5000;
const STOP_POLL_MS = 25;

/** Whether the process group is empty, waiting up to `withinMs` for that. */
export async function treeGoneWithin(
  leader: Pick<ChildProcess, 'pid'>,
  withinMs: number,
): Promise<boolean> {
  const deadline = Date.now() + withinMs;
  while (!processTreeGone(leader)) {
    if (Date.now() >= deadline) return false;
    await sleep(STOP_POLL_MS);
  }
  return true;
}

/** Asks the group to stop, then force-stops whatever is left, even after its leader itself exited. */
export async function stopProcessTree(
  child: ChildProcess,
  closed: Promise<void>,
  graceMs: number,
): Promise<void> {
  // A command started since the last note would otherwise end unlinked to the agent.
  const noted = noteTaskGroupsNow({ teardown: true, closing: child.pid });
  await Promise.race([noted, sleep(PRE_STOP_NOTE_MS)]);
  signalProcessTree(child, 'SIGTERM');
  await treeGoneWithin(child, graceMs);
  killProcessTree(child);
  if (!(await treeGoneWithin(child, STOP_TIMEOUT_MS))) {
    throw new Error('The agent process did not stop');
  }
  await closed;
}
