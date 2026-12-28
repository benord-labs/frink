import { LAUNCH_FLAGS } from '../../../../../shared/launch-flags';
import { toggleGoToAtom } from '../../../../lib/atoms/agent-navigation-atoms';
import { appStore } from '../../../../lib/jotai-store';
import type { AgentActionContext, AgentActionDefinition } from '../types';

function navigationAction(
  id: string,
  label: string,
  hotkey: string,
  run: (context: AgentActionContext) => void,
): AgentActionDefinition {
  return {
    id,
    label,
    category: 'navigation',
    hotkey,
    handler: (context) => {
      run(context);
      return { success: true };
    },
  };
}

function destinationAction(
  id: string,
  label: string,
  hotkey: string,
  destination: 'flows' | 'workqueue',
  enabled: boolean,
): AgentActionDefinition {
  return {
    ...navigationAction(id, label, hotkey, (context) => context.openDestination?.(destination)),
    isAvailable: (context) => enabled && context.openDestination !== undefined,
  };
}

/** The Go to box, and shortcuts that open a full-page destination, gated by the same launch flags
 * as the sidebar. */
export const DESTINATION_ACTIONS = [
  navigationAction('go-to-anything', 'Go to anything', 'cmd+k', () => appStore.set(toggleGoToAtom)),
  destinationAction('open-flows', 'Flows', 'cmd+1', 'flows', LAUNCH_FLAGS.flows),
  destinationAction('open-work-queue', 'Work Queue', 'cmd+2', 'workqueue', LAUNCH_FLAGS.workQueue),
];
