import type { Getter, WritableAtom } from 'jotai';
import { useAtom, useAtomValue } from 'jotai';
import { useCallback, useRef } from 'react';
import { splitViewChatIdsAtom } from '../../atoms';

type PaneMap<T> = Record<number, T>;
type SettableAtom<T> = WritableAtom<T, [T | ((prev: T) => T)], void>;

/** Where a new-chat setting is kept: one value for every chat, and each split pane's own. */
type PaneChoice<T> = { global: SettableAtom<T>; byPane: SettableAtom<PaneMap<T>> };

/** A new-chat setting for a pane: its own choice while a split is open, else the global one. */
export function readPaneChoice<T>(get: Getter, choice: PaneChoice<T>, paneIndex: number | null): T {
  const paneMap = get(choice.byPane);
  const isSplitActive = get(splitViewChatIdsAtom).length >= 2;
  return paneIndex !== null && isSplitActive && paneIndex in paneMap
    ? paneMap[paneIndex]
    : get(choice.global);
}

/** Subscribed `readPaneChoice`, plus a stable setter that skips writing an unchanged value. */
export function usePaneChoice<T>(
  choice: PaneChoice<T>,
  splitPaneIndex: number | undefined,
): [T, (value: T) => void] {
  const [globalValue, setGlobalValue] = useAtom(choice.global);
  const [paneMap, setPaneMap] = useAtom(choice.byPane);
  const isSplitActive = useAtomValue(splitViewChatIdsAtom).length >= 2;

  // Mirrored each render so the stable setter below always compares against the latest state.
  const globalValueRef = useRef(globalValue);
  const paneMapRef = useRef(paneMap);
  globalValueRef.current = globalValue;
  paneMapRef.current = paneMap;

  const setValue = useCallback(
    (value: T) => {
      if (splitPaneIndex === undefined || !isSplitActive) {
        if (globalValueRef.current !== value) setGlobalValue(value);
      } else if (paneMapRef.current[splitPaneIndex] !== value) {
        setPaneMap((prev) => ({ ...prev, [splitPaneIndex]: value }));
      }
    },
    [splitPaneIndex, isSplitActive, setGlobalValue, setPaneMap],
  );

  const hasPaneChoice = splitPaneIndex !== undefined && isSplitActive && splitPaneIndex in paneMap;
  return [hasPaneChoice ? paneMap[splitPaneIndex] : globalValue, setValue];
}
