import type { ClipboardEvent, RefObject } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useMultiSelect } from '../../FileTree/use-multi-select';
import { useExternalFileDrop } from '../../use-external-file-drop';
import { mutateWithLoadingToast } from '../../utils/batch-result-toasts';
import { getVisiblePaths } from '../../utils/get-visible-paths';
import { pasteCopiedPath } from '../../utils/internal-copy-paste';
import { createMetaLookupFromDOM } from '../../utils/meta-lookup-from-dom';
import { useFileTreeMutations } from '../use-file-tree-mutations';

type Params = {
  projectPath: string | undefined;
  /** Re-reads the tree after a change; the sidebar and a split pane each have their own way. */
  invalidateTree: () => void;
  treeContainerRef: RefObject<HTMLDivElement | null>;
  setPathToExpandAfterDrop: (path: string) => void;
  hasGitDiff: boolean;
  showModifiedOnly: boolean;
  setShowModifiedOnly: (show: boolean) => void;
  /** Whether files dropped or pasted from outside the app are copied in. */
  acceptsExternalFiles: boolean;
};

/** The folder a paste goes into: the selected folder, or the one the selected file is in. */
function pasteFolderFor(primary: ReturnType<ReturnType<typeof useMultiSelect>['getPrimary']>) {
  if (!primary) return '';
  if (primary.type === 'folder') return primary.path;
  return primary.path.slice(0, Math.max(0, primary.path.lastIndexOf('/')));
}

/** Selecting by click, modifier click and keyboard range, over the rows the tree shows. */
function useTreeSelection(
  { selectOne, selectRange, toggleItem }: ReturnType<typeof useMultiSelect>,
  treeContainerRef: Params['treeContainerRef'],
) {
  const handleSelect = useCallback(
    (path: string, name: string, type: 'file' | 'folder') => selectOne(path, { name, type }),
    [selectOne],
  );

  const metaLookupFromDOM = useCallback(
    (path: string) => createMetaLookupFromDOM(treeContainerRef.current)(path),
    [treeContainerRef],
  );

  /** Extends the selection to a path (Shift+Click, Shift+Arrow) */
  const extendSelectionTo = useCallback(
    (toPath: string) =>
      selectRange(toPath, getVisiblePaths(treeContainerRef.current), metaLookupFromDOM),
    [selectRange, metaLookupFromDOM, treeContainerRef],
  );

  const handleModifiedClick = useCallback(
    (
      path: string,
      name: string,
      type: 'file' | 'folder',
      modifiers: { shift: boolean; meta: boolean },
    ) => {
      if (modifiers.shift) extendSelectionTo(path);
      else if (modifiers.meta) toggleItem(path, { name, type });
    },
    [extendSelectionTo, toggleItem],
  );

  return { handleSelect, handleModifiedClick, extendSelectionTo, metaLookupFromDOM };
}

/** The path copied inside the tree, and pasting it as a duplicate (a "copy" variant, like VS Code). */
function useCopiedPath(
  onDuplicate: Parameters<typeof pasteCopiedPath>[0]['onDuplicate'],
  setPathToExpandAfterDrop: Params['setPathToExpandAfterDrop'],
) {
  const copiedPathRef = useRef<string | null>(null);
  const [hasCopiedItem, setHasCopiedItem] = useState(false);

  const setCopiedPath = useCallback((path: string | null) => {
    copiedPathRef.current = path;
    setHasCopiedItem(path !== null);
  }, []);

  const handlePaste = useCallback(
    (targetFolder: string) => {
      if (targetFolder) setPathToExpandAfterDrop(targetFolder);
      pasteCopiedPath({
        copiedPath: copiedPathRef.current,
        targetFolder,
        onDuplicate,
        clearCopiedPath: () => setCopiedPath(null),
      });
    },
    [onDuplicate, setPathToExpandAfterDrop, setCopiedPath],
  );

  return { copiedPathRef, hasCopiedItem, setCopiedPath, handlePaste };
}

/** The row being renamed and the new entry being named, each typed in place in the tree. */
function useInlineNaming({
  handleCreateFile,
  handleCreateFolder,
  handleRenameFile,
}: Pick<
  ReturnType<typeof useFileTreeMutations>,
  'handleCreateFile' | 'handleCreateFolder' | 'handleRenameFile'
>) {
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [rootCreating, setRootCreating] = useState<'file' | 'folder' | null>(null);

  const handleRootCreateConfirm = (relativePath: string) => {
    if (rootCreating === 'file') handleCreateFile(relativePath);
    else handleCreateFolder(relativePath);
    setRootCreating(null);
  };

  const handleRenameConfirm = useCallback(
    (newName: string) => {
      if (!renamingPath) return;
      handleRenameFile(renamingPath, newName);
      setRenamingPath(null);
    },
    [renamingPath, handleRenameFile],
  );
  const handleRenameCancel = useCallback(() => setRenamingPath(null), []);

  return {
    renamingPath,
    setRenamingPath,
    rootCreating,
    setRootCreating,
    isInlineActive: !!rootCreating || !!renamingPath,
    handleRootCreateConfirm,
    handleRenameConfirm,
    handleRenameCancel,
  };
}

/** Selection, rename, create, copy/paste and delete, shared by FilesSidebar and PaneFileTree. */
export function useFileTreeEditing({
  projectPath,
  invalidateTree,
  treeContainerRef,
  setPathToExpandAfterDrop,
  hasGitDiff,
  showModifiedOnly,
  setShowModifiedOnly,
  acceptsExternalFiles,
}: Params) {
  const {
    batchDeleteFiles,
    copyExternalFiles,
    handleBatchMoveFiles,
    handleCreateFile,
    handleCreateFolder,
    handleDeleteFile,
    handleDuplicateFile,
    handleMoveFile,
    handleRenameFile,
  } = useFileTreeMutations({ projectPath, invalidateTree });
  const multiSelect = useMultiSelect();
  const { clearSelection, selectOne, selectAll } = multiSelect;
  const { copiedPathRef, hasCopiedItem, setCopiedPath, handlePaste } = useCopiedPath(
    handleDuplicateFile,
    setPathToExpandAfterDrop,
  );
  const {
    renamingPath,
    setRenamingPath,
    rootCreating,
    setRootCreating,
    isInlineActive,
    handleRootCreateConfirm,
    handleRenameConfirm,
    handleRenameCancel,
  } = useInlineNaming({ handleCreateFile, handleCreateFolder, handleRenameFile });

  // A copied path or a selection from one project must not act on the next one.
  const projectPathRef = useRef(projectPath);
  useEffect(() => {
    if (projectPath === projectPathRef.current) return;
    clearSelection();
    setCopiedPath(null);
    setShowModifiedOnly(false);
    projectPathRef.current = projectPath;
  }, [projectPath, clearSelection, setCopiedPath, setShowModifiedOnly]);

  useEffect(() => {
    if (hasGitDiff || !showModifiedOnly) return;
    setShowModifiedOnly(false);
    clearSelection();
  }, [hasGitDiff, showModifiedOnly, clearSelection, setShowModifiedOnly]);

  const getDestinationFolderForPaste = useCallback(
    () => pasteFolderFor(multiSelect.getPrimary()),
    [multiSelect],
  );

  const externalFileDrop = useExternalFileDrop({
    projectPath: projectPath ?? '',
    treeContainerRef,
    enabled: acceptsExternalFiles,
    copyExternalFilesMutate: copyExternalFiles,
    getDestinationFolder: getDestinationFolderForPaste,
  });

  // Tries external files (clipboard file URIs) first, then the copied path. Cmd+V is not handled
  // on keydown, so that this event can fire.
  const handlePasteEvent = useCallback(
    (e: ClipboardEvent) => {
      externalFileDrop.onPaste(e);
      if (!e.defaultPrevented && copiedPathRef.current) {
        handlePaste(getDestinationFolderForPaste());
        e.preventDefault();
      }
    },
    [externalFileDrop.onPaste, copiedPathRef, handlePaste, getDestinationFolderForPaste],
  );

  const { handleSelect, handleModifiedClick, extendSelectionTo, metaLookupFromDOM } =
    useTreeSelection(multiSelect, treeContainerRef);

  const handleBatchDelete = useCallback(
    (paths: string[]) => {
      const count = paths.length;
      if (!projectPath || !window.confirm(`Move ${count} items to Trash?`)) return;
      mutateWithLoadingToast({
        mutate: batchDeleteFiles,
        input: { projectPath, relativePaths: paths },
        loadingMessage: `Moving ${count} items to Trash...`,
        errorMessage: 'Batch delete failed',
      });
      clearSelection();
    },
    [projectPath, batchDeleteFiles, clearSelection],
  );

  return {
    handleDeleteFile,
    handleBatchDelete,
    batchDeleteFiles,
    multiSelect,
    setRenamingPath,
    rootCreating,
    setRootCreating,
    isInlineActive,
    externalFileDrop,
    handleRootCreateConfirm,
    handlePasteEvent,
    /** What both trees give FileTree while it is not showing search results. */
    treeProps: {
      onMoveFile: handleMoveFile,
      onBatchMoveFiles: handleBatchMoveFiles,
      onCreateFile: handleCreateFile,
      onCreateFolder: handleCreateFolder,
      onDeleteFile: handleDeleteFile,
      onSelect: handleSelect,
      renamingPath,
      onRenameConfirm: handleRenameConfirm,
      onRenameCancel: handleRenameCancel,
      onStartRename: setRenamingPath,
      onCopyItem: setCopiedPath,
      onPasteIntoFolder: handlePaste,
      hasCopiedItem,
      selectionStore: multiSelect.selectionStore,
      onModifiedClick: handleModifiedClick,
      onBatchDelete: handleBatchDelete,
      deselectDescendants: multiSelect.deselectDescendants,
    },
    /** What both trees give useFileTreeNavigation. */
    navigation: {
      selectedNode: multiSelect.getPrimary(),
      getVisiblePaths: () => getVisiblePaths(treeContainerRef.current),
      isInlineActive,
      onSelectByPath: (path: string) => selectOne(path, metaLookupFromDOM(path)),
      onClearSelection: clearSelection,
      onStartRename: setRenamingPath,
      onDuplicate: handleDuplicateFile,
      onCopy: setCopiedPath,
      onExtendSelection: extendSelectionTo,
      onSelectAll: () => selectAll(getVisiblePaths(treeContainerRef.current), metaLookupFromDOM),
    },
  };
}
