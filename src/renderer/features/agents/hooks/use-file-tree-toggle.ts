import { useAtom } from 'jotai';
import { useCallback } from 'react';
import { splitPaneFileTreesAtom } from '../../../features/files-sidebar/atoms';

type UseFileTreeToggleOptions = {
  /** 0-based pane index in split view. undefined = not in split view. */
  splitPaneIndex?: number;
  /** The pane's project path; the tree needs one. */
  projectPath?: string;
};

type UseFileTreeToggleResult = {
  isInSplitView: boolean;
  hasProject: boolean;
  fileTreeOpen: boolean;
  toggleFileTree: () => void;
};

/**
 * Shared hook for split-pane file tree toggle state.
 * Used by ChatHeader (active chat), NewChatFormHeader (new chat).
 */
export function useFileTreeToggle({
  splitPaneIndex,
  projectPath,
}: UseFileTreeToggleOptions): UseFileTreeToggleResult {
  const isInSplitView = splitPaneIndex !== undefined;
  const hasProject = !!projectPath;

  const [openFileTrees, setOpenFileTrees] = useAtom(splitPaneFileTreesAtom);
  const fileTreeOpen = isInSplitView && openFileTrees.has(splitPaneIndex);

  const toggleFileTree = useCallback(() => {
    if (splitPaneIndex === undefined) return;
    setOpenFileTrees((prev: Set<number>) => {
      const next = new Set(prev);
      if (next.has(splitPaneIndex)) next.delete(splitPaneIndex);
      else next.add(splitPaneIndex);
      return next;
    });
  }, [splitPaneIndex, setOpenFileTrees]);

  return { isInSplitView, hasProject, fileTreeOpen, toggleFileTree };
}
