import { atom } from 'jotai';
import { hasOpenModal } from '../has-open-dialog-layer';
import { atomWithWindowStorage } from '../window-storage';

// Selected agent chat ID - null means "new chat" view (persisted to restore on reload).
export const selectedAgentChatIdAtom = atomWithWindowStorage<string | null>(
  'agents:selectedChatId',
  null,
  { getOnInit: true },
);

/** Mutually exclusive full-page destinations layered over the chat surface. */
export type ActiveOverlay = 'app' | 'flows' | 'settings' | 'where-was-i' | 'workqueue' | null;
export const activeOverlayAtom = atom<ActiveOverlay>(null);

/**
 * The destination Settings temporarily replaced, restored when it closes. Typed rather than a
 * Work-Queue boolean because every destination that can reach the sidebar's Settings entry point
 * needs its own return path.
 */
const settingsReturnDestinationAtom = atom<ActiveOverlay>(null);

/** Back-compat settings facade that restores the destination it temporarily replaced. */
export const agentsSettingsDialogOpenAtom = atom(
  (get) => get(activeOverlayAtom) === 'settings',
  (get, set, value: boolean) => {
    if (value) {
      const activeOverlay = get(activeOverlayAtom);
      if (activeOverlay === 'settings') return;
      set(settingsReturnDestinationAtom, activeOverlay);
      set(activeOverlayAtom, 'settings');
    } else {
      if (get(activeOverlayAtom) === 'settings') {
        set(activeOverlayAtom, get(settingsReturnDestinationAtom));
      }
      set(settingsReturnDestinationAtom, null);
    }
  },
);

export const flowsSelectedFlowIdAtom = atom<string | null>(null);

/** One-shot request for the next opened flow editor to show this run; its Runs tab clears it. */
export const flowsFocusRunAtom = atom<{ flowId: string; runId: string } | null>(null);

/** Open a flow's editor on its Runs tab with one run selected. */
export const openFlowRunAtom = atom(null, (_get, set, focus: { flowId: string; runId: string }) => {
  set(flowsFocusRunAtom, focus);
  set(flowsSelectedFlowIdAtom, focus.flowId);
  set(activeOverlayAtom, 'flows');
});

/**
 * Flows is not an atomic destination. FlowsPage branches on the selection's truthiness, and both
 * the layout view policy and the sidebar need the same answer to frame it — so derive it once here
 * rather than repeating the comparison (with opposite polarity) at each consumer.
 */
export const flowsDashboardActiveAtom = atom(
  (get) => get(activeOverlayAtom) === 'flows' && !get(flowsSelectedFlowIdAtom),
);

/** The full-width flow editor holds the pane, so no sidebar and no destination dismissal. */
export const flowEditorOpenAtom = atom(
  (get) => get(activeOverlayAtom) === 'flows' && Boolean(get(flowsSelectedFlowIdAtom)),
);
export const flowEditorDirtyAtom = atom(false);

/**
 * Which transient destinations a caller may dismiss on the user's behalf. Work Queue, an app and
 * "Where was I" are always dismissable; the Flows dashboard is opt-in because the shared hotkey pre-action path
 * (EXIT_HOTKEY_ACTIONS) runs this for pane and search shortcuts that must act in place on Flows
 * rather than ejecting the user out of it. Only surfaces actually rendered beside Flows — the
 * unified sidebar — should opt in.
 */
type NavigationExitScope = { flows?: boolean };

/**
 * Exit a transient destination, including when Settings temporarily replaced it, before a
 * navigation action. Returns whether a destination was actually dismissed.
 */
export const exitTransientDestinationForNavigationAtom = atom(
  null,
  (get, set, scope?: NavigationExitScope): boolean => {
    const activeOverlay = get(activeOverlayAtom);
    // Settings stands in for whatever it replaced, so authority is decided against that origin.
    const effective =
      activeOverlay === 'settings' ? get(settingsReturnDestinationAtom) : activeOverlay;

    const canDismiss =
      effective === 'workqueue' ||
      effective === 'app' ||
      effective === 'where-was-i' ||
      // Never the flow editor: it is a full-width takeover with unsaved-draft state of its own.
      (effective === 'flows' && scope?.flows === true && !get(flowsSelectedFlowIdAtom));
    if (!canDismiss) return false;

    set(settingsReturnDestinationAtom, null);
    set(activeOverlayAtom, null);
    return true;
  },
);

/**
 * The unified sidebar's exit. It is the one surface rendered beside the Flows dashboard, so it is
 * the one caller allowed to dismiss it — the shared hotkey pre-action path must not.
 */
export const exitDestinationForSidebarNavigationAtom = atom(null, (_get, set): boolean =>
  set(exitTransientDestinationForNavigationAtom, { flows: true }),
);

/**
 * Leave the overlay stack for the chat surface — unless a flow editor sits beneath (it has
 * unsaved-draft state of its own and is never dismissed on a caller's behalf), then the whole
 * stack survives, Settings return target included, so nothing is discarded. Settings stands in
 * for whatever it replaced, so authority belongs to that origin — the editor can be two levels
 * down. Returns whether the stack was left.
 */
export const leaveOverlayStackForChatSurfaceAtom = atom(null, (get, set): boolean => {
  const activeOverlay = get(activeOverlayAtom);
  const effective =
    activeOverlay === 'settings' ? get(settingsReturnDestinationAtom) : activeOverlay;
  if (effective === 'flows' && get(flowsSelectedFlowIdAtom)) return false;
  set(settingsReturnDestinationAtom, null);
  set(activeOverlayAtom, null);
  return true;
});

/** Open a full-page destination from anywhere, unless a flow editor would be dismissed. */
export const openDestinationAtom = atom(
  null,
  (_get, set, destination: 'flows' | 'where-was-i' | 'workqueue') => {
    if (set(leaveOverlayStackForChatSurfaceAtom)) set(activeOverlayAtom, destination);
  },
);

/** Close the flow being edited, whose unsaved edits stay as a draft. Ask first while it is dirty. */
export const leaveFlowEditorAtom = atom(null, (_get, set) => {
  set(flowEditorDirtyAtom, false);
  set(flowsSelectedFlowIdAtom, null);
});

/** The Go to box, which finds a chat, a project, an app, a page or a setting. */
export const goToOpenAtom = atom(false);

/** Opens or closes the Go to box. It never opens over a dialog or a menu that waits for an answer. */
export const toggleGoToAtom = atom(null, (get, set) => {
  set(goToOpenAtom, !get(goToOpenAtom) && !hasOpenModal());
});

/** The added app the 'app' destination shows. */
export const activeAppIdAtom = atom<string | null>(null);

/** Grows each time the user opens an app, its own tab included, so its page takes the keyboard. */
export const appFocusRequestAtom = atom(0);

/** Open an added app's page, unless a flow editor would be dismissed. */
export const openAppAtom = atom(null, (_get, set, id: string) => {
  if (!set(leaveOverlayStackForChatSurfaceAtom)) return;
  set(activeAppIdAtom, id);
  set(appFocusRequestAtom, (count) => count + 1);
  set(activeOverlayAtom, 'app');
});

/**
 * Focus a user-requested chat without dismissing the Flows editor. Every other destination is a
 * transient stand-in for chat, so explicit chat focus exits it and consumes any Settings return
 * target — otherwise writers outside the sidebar (task notifications, agent chat-moves) would
 * select a chat that stays hidden behind the visible destination.
 */
export const focusAgentChatAtom = atom(null, (_get, set, chatId: string) => {
  set(leaveOverlayStackForChatSurfaceAtom);
  set(selectedAgentChatIdAtom, chatId);
});

/**
 * Write-only action atom: close the flows overlay and navigate to a specific agent chat.
 * The caller must check `flowEditorDirtyAtom` first and show a confirmation dialog if dirty.
 * This atom performs the navigation unconditionally (use for confirmed navigation).
 */
export const navigateToAgentChatAtom = atom(null, (_get, set, chatId: string) => {
  set(flowEditorDirtyAtom, false);
  set(activeOverlayAtom, null);
  set(selectedAgentChatIdAtom, chatId);
});
