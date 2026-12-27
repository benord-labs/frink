import { z } from 'zod';
import {
  groupsToSignal,
  keyOf,
  readProcessTable,
  signalGroup,
  STOP_GRACE_MS,
  treeGoneWithin,
} from '../../agent-runner/process-settlement';
import { getPreference, setPreference } from '../../db/repos/composer-settings';
import { appStorage } from '../installed';

const RUNNING_KEY = 'apps.running';

/** Which processes each app has, kept on disk so a start after a Frink crash can end them. */
const runningSchema = z.record(
  z.string(),
  z.object({
    /** The Frink process that started them. */
    owner: z.string(),
    group: z.number().int(),
    members: z.array(z.string()),
  }),
);
type Running = z.infer<typeof runningSchema>;

function readRunning(): Running {
  const parsed = runningSchema.safeParse(getPreference(appStorage.getDatabase(), RUNNING_KEY));
  return parsed.success ? parsed.data : {};
}

/** Saves the processes in an app's group. */
export async function noteRunning(id: string, group: number): Promise<void> {
  const table = await readProcessTable();
  const frink = table?.find(({ pid }) => pid === process.pid);
  if (!table || !frink) return;
  const members = table.filter(({ pgid }) => pgid === group).map(keyOf);
  setPreference(appStorage.getDatabase(), RUNNING_KEY, {
    ...readRunning(),
    [id]: { owner: keyOf(frink), group, members },
  });
}

export function forgetRunning(id: string): void {
  const { [id]: _ended, ...others } = readRunning();
  setPreference(appStorage.getDatabase(), RUNNING_KEY, others);
}

/** Ends what a Frink that is gone left running for an app. Only processes whose id and start time
 * both match are touched, so a reused id is safe. */
export async function endLeftovers(id: string): Promise<void> {
  const left = readRunning()[id];
  const table = left && (await readProcessTable());
  if (!left || !table) return;
  const frink = table.find(({ pid }) => pid === process.pid);
  const owner = table.find((row) => keyOf(row) === left.owner);
  if (owner && owner !== frink) return;
  const recorded = new Map([[left.group, new Set(left.members)]]);
  const ownGroup = new Set(frink ? [frink.pgid] : []);
  for (const group of groupsToSignal(recorded, table, ownGroup)) {
    signalGroup(group, 'SIGTERM');
    if (await treeGoneWithin({ pid: group }, STOP_GRACE_MS)) continue;
    signalGroup(group, 'SIGKILL');
    await treeGoneWithin({ pid: group }, STOP_GRACE_MS);
  }
  forgetRunning(id);
}
