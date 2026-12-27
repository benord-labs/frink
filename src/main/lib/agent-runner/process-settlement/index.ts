export { createChildProcessCloseBarrier } from './child-process-close-barrier';
export { readProcessTable } from './process-table';
export { killProcessTree, processTreeGone, signalProcessTree } from './signal-process-tree';
export { STOP_GRACE_MS, stopProcessTree, treeGoneWithin } from './stop-process-tree';
export {
  adoptAgentProcess,
  groupsToSignal,
  keyOf,
  noteTaskGroupsNow,
  reapAllTaskGroupsSync,
  reapStoppedTaskGroups,
  signalGroup,
  TASK_GROUP_CONTROLS,
  type TaskGroupControls,
  trackAgentProcess,
  trackClaudeCli,
} from './task-group-reaper';
