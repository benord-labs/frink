import { atom } from 'jotai';
import { atomFamily, atomWithStorage, selectAtom } from 'jotai/utils';
import type { TerminalInstance } from './types';

// Where the terminal shows (side tab or bottom drawer) lives with the dock: lib/atoms/side-panel-dock.

/** Bottom panel height — shared across windows for consistent sizing */
export const terminalBottomHeightAtom = atomWithStorage<number>(
  'terminal-bottom-height',
  300,
  undefined,
  { getOnInit: true },
);

// Terminal cwd tracking - maps paneId to current working directory
export const terminalCwdAtom = atomWithStorage<Record<string, string>>(
  'terminal-cwds',
  {},
  undefined,
  { getOnInit: true },
);

// ============================================================================
// Multi-Terminal State Management
// ============================================================================

/**
 * Map of chatId -> terminal instances.
 * Each chat can have multiple terminal instances.
 */
export const terminalsAtom = atomWithStorage<Record<string, TerminalInstance[]>>(
  'terminals-by-chat',
  {},
  undefined,
  { getOnInit: true },
);

function terminalCwdsRecordEqual(a: Record<string, string>, b: Record<string, string>): boolean {
  if (a === b) return true;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k) => a[k] === b[k]);
}

/** Bundle for selectAtom — narrows cwd updates to this chat's pane ids only. */
const terminalCwdsBundleAtomFamily = atomFamily((chatId: string) =>
  atom((get) => ({
    terminals: get(terminalsAtom)[chatId] || [],
    allCwds: get(terminalCwdAtom),
  })),
);

/** Per-chat cwd map: only re-renders consumers when this chat's pane paths change. */
export const terminalCwdsForChatAtomFamily = atomFamily((chatId: string) =>
  selectAtom(
    terminalCwdsBundleAtomFamily(chatId),
    ({ terminals, allCwds }) => {
      const out: Record<string, string> = {};
      for (const t of terminals) {
        const v = allCwds[t.paneId];
        if (v !== undefined) out[t.paneId] = v;
      }
      return out;
    },
    terminalCwdsRecordEqual,
  ),
);

/**
 * Map of chatId -> active terminal id.
 * Tracks which terminal is currently active for each chat.
 */
export const activeTerminalIdAtom = atomWithStorage<Record<string, string | null>>(
  'active-terminal-by-chat',
  {},
  undefined,
  { getOnInit: true },
);

// ---------------------------------------------------------------------------
// Horizontal split: ordered terminal ids (left-to-right). Empty = single pane.
// ---------------------------------------------------------------------------

const terminalSplitPaneIdsStorageAtom = atomWithStorage<Record<string, string[]>>(
  'terminal-split-pane-ids-by-chat',
  {},
  undefined,
  { getOnInit: true },
);

/** Ordered pane session ids when two or more columns are visible. */
export const terminalSplitPaneIdsAtomFamily = atomFamily((chatId: string) =>
  atom(
    (get) => get(terminalSplitPaneIdsStorageAtom)[chatId] ?? [],
    (get, set, paneIds: string[]) => {
      const current = get(terminalSplitPaneIdsStorageAtom);
      set(terminalSplitPaneIdsStorageAtom, { ...current, [chatId]: paneIds });
    },
  ),
);

/**
 * Which terminal id receives keyboard input in split mode.
 * Not persisted — reset when split toggles or tab focus changes.
 */
export const terminalSplitKeyboardFocusIdAtomFamily = atomFamily((_chatId: string) =>
  atom<string | null>(null),
);
