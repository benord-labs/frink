/* eslint-disable max-lines, max-lines-per-function */
/**
 * Lightweight per-pane file tree for split view.
 * Unlike FilesSidebar, this accepts `projectPath` as a prop instead of
 * reading from the global selectedProjectAtom, allowing multiple instances.
 */

import { Button } from '@benord-labs/frink-primitives';
import { useDndContext, useDroppable } from '@dnd-kit/core';
import { useComposedRefs } from '@radix-ui/react-compose-refs';
import { useSetAtom } from 'jotai';
import type { HTMLAttributes, ReactNode } from 'react';
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { openFileAtom } from '@/lib/code-editor/state';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';
import { useMainRootOpen } from '@/lib/workspace-context/use-main-root-open';
import { useTreeProjects } from '@/lib/workspace-context/use-tree-projects';
import { SidebarHeaderWithSearch } from '../sidebar/components/SidebarHeaderWithSearch';
import type { FilesSidebarTab } from './atoms';
import { ContentSearchOptionsRow } from './ContentSearchOptionsRow';
import { FILES_SIDEBAR_SEARCH_INPUT_CLASS, filesSidebarTabButtonClass } from './chrome';
import {
  FILE_TREE_KEY_SHORTCUTS,
  FILES_FETCH_LIMIT,
  PANE_FILE_TREE_READY_EVENT,
} from './constants';
import { FilesSidebarFooter } from './FilesSidebarFooter';
import { FileTree } from './FileTree';
import { InlineInput } from './FileTree/InlineInput';
import { ModifiedFilterContext } from './FileTree/modified-filter-context';
import { RefreshContext } from './FileTree/RefreshContext';
import type { TreeNodeDropData } from './FileTree/TreeNode';
import { LoadingState } from './LoadingState';
import { ModifiedOnlyToggle } from './ModifiedOnlyToggle';
import { RootCreateContextMenu } from './RootCreateContextMenu';
import { triggerFileTreeRefresh, useFileTreeRefreshListeners } from './refresh-trigger';
import { useFileTreeEditing } from './tree-editing/use-file-tree-editing';
import { AddProjectButton } from './tree-roots/AddProjectButton';
import { SearchRootsLayout } from './tree-roots/SearchRootsLayout';
import { TreeRootsLayout } from './tree-roots/TreeRootsLayout';
import { useChatContextFile } from './use-chat-context-file';
import { useContentSearchTab } from './use-content-search-tab';
import { useFileTreeNavigation } from './use-file-tree-navigation';
import { useSearchDebounce } from './use-search-debounce';
import { useFileTreeNodes } from './utils/build-file-tree';
import {
  activateSearchTabAndFocus,
  openContentSearchMatchInEditor,
  shouldHandlePaneSearchActivation,
} from './utils/content-search-actions';

/**
 * Tree-container wrapper that owns the root `useDroppable` + `useDndContext` subscriptions so the
 * full PaneFileTree doesn't re-render on every dnd-kit state update. Its `children` are passed from
 * PaneFileTree (which doesn't subscribe to DndContext), so their element references stay stable and
 * React skips re-reconciling the tree subtree on drag updates.
 */
type PaneTreeDropRootProps = HTMLAttributes<HTMLDivElement> & {
  dropId: string;
  dropData: TreeNodeDropData;
  overClassName?: string;
  children: ReactNode;
};

const PaneTreeDropRoot = memo(
  forwardRef<HTMLDivElement, PaneTreeDropRootProps>(function PaneTreeDropRoot(
    { dropId, dropData, overClassName, className, children, ...rest },
    forwardedRef,
  ) {
    const { setNodeRef, isOver } = useDroppable({ id: dropId, data: dropData });
    const { active } = useDndContext();
    const refCallback = useComposedRefs(setNodeRef, forwardedRef);
    const showOver = !!active && isOver;
    return (
      <div ref={refCallback} className={cn(className, showOver && overClassName)} {...rest}>
        {children}
      </div>
    );
  }),
);
PaneTreeDropRoot.displayName = 'PaneTreeDropRoot';

type PaneFileTreeProps = {
  /** Absolute path of the project to display */
  projectPath: string;
  /** Chat ID for per-chat context file tracking */
  chatId?: string;
  /** Pane index (0-based) for editor tab association in split view */
  paneIndex?: number;
  /** Whether this pane is currently scoped to a worktree path */
  isWorktree?: boolean;
  /** Collapses the file tree in split view (header close control). */
  onClose?: () => void;
  /** The chat's loaded message texts, for listing the projects they name first in Link project */
  getMentionTexts?: () => string[];
};

/** Imperative API exposed to parent via ref for shortcut integration. */
export type PaneFileTreeHandle = {
  /** Start inline creation of a file or folder at root level. */
  setRootCreating: (type: 'file' | 'folder') => void;
  /** Path of the currently selected node (for delete shortcut). */
  getSelectedNodePath: () => string | null;
  /** Whether an inline input (rename/create) is currently active. */
  getIsInlineActive: () => boolean;
  /** Focus the tree container. */
  focusTree: () => void;
  /** Delete the currently selected node. */
  deleteSelectedNode: () => void;
  /** Get all selected paths (multi-select). */
  getSelectedPaths: () => string[];
  /** Get all selected items with metadata (for batch DnD). */
  getSelectedItems: () => Array<{ path: string; name: string; type: 'file' | 'folder' }>;
  /** Batch delete selected paths (called from SplitViewContainer shortcuts). */
  batchDelete?: (paths: string[]) => void;
  /** Clear multi-selection (called after batch DnD in SplitViewContainer). */
  clearSelection?: () => void;
  /** Activate "Search" tab in this pane's file tree. */
  activateSearch?: () => void;
  /** Whether the chat's own tree is collapsed under its "Main" row. */
  getIsMainRootHidden?: () => boolean;
};

export const PaneFileTree = forwardRef<PaneFileTreeHandle, PaneFileTreeProps>(function PaneFileTree(
  { projectPath, chatId, paneIndex, isWorktree, onClose, getMentionTexts },
  ref,
) {
  const openFile = useSetAtom(openFileAtom);
  const { setContextFileFromPath } = useChatContextFile(chatId, 'PaneFileTree');
  const [activeTab, setActiveTab] = useState<FilesSidebarTab>('files');
  const [showModifiedOnly, setShowModifiedOnly] = useState(false);
  const {
    searchQuery: fileSearchQuery,
    debouncedQuery: fileDebouncedQuery,
    setSearchQuery: setFileSearchQuery,
  } = useSearchDebounce();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const isSearching = activeTab === 'files' && fileDebouncedQuery.length > 0;
  const projectName = projectPath.split('/').pop() ?? 'project';
  const treeProjects = useTreeProjects(chatId);
  const hasExtraRoots = treeProjects.extras.length > 0;
  const mainRoot = useMainRootOpen(chatId, hasExtraRoots);

  // ---- Data fetching ----

  // staleTime ensures multiple PaneFileTree instances for the same project share
  // a single React Query subscription without redundant refetches.
  const { data: rawRootContents, isLoading: isLoadingRoot } = trpc.files.listDirectory.useQuery(
    { projectPath, relativePath: '' },
    { enabled: !!projectPath && !isSearching, refetchOnMount: 'always', staleTime: 5_000 },
  );
  const rootContents = Array.isArray(rawRootContents) ? rawRootContents : [];

  const { data: rawSearchResults, isLoading: isLoadingSearch } = trpc.files.search.useQuery(
    { projectPath, query: fileDebouncedQuery, limit: FILES_FETCH_LIMIT },
    { enabled: !!projectPath && isSearching, refetchOnMount: 'always', staleTime: 5_000 },
  );
  const searchResults = Array.isArray(rawSearchResults) ? rawSearchResults : [];

  const {
    contentSearchQuery,
    contentDebouncedQuery,
    setContentSearchQuery,
    contentSearchOptions,
    setContentSearchOptions,
    contentMatches,
    contentSearchInvalidRegex,
    contentSearchTimedOut,
    isLoadingContentSearch,
  } = useContentSearchTab({
    projectPath,
    paneIndex,
    isSearchTabActive: activeTab === 'search',
    staleTime: 5_000,
  });

  const isLoading =
    activeTab === 'search' ? isLoadingContentSearch : isSearching ? isLoadingSearch : isLoadingRoot;

  // ---- Refresh triggers ----

  const { refreshTrigger, pathToExpandAfterDrop, setPathToExpandAfterDrop } =
    useFileTreeRefreshListeners({ projectPath });

  // ---- Node conversion ----

  const { nodes, hasGitDiff } = useFileTreeNodes({
    rootContents,
    searchResults,
    isSearching,
    showModifiedOnly,
  });

  // ---- Editing ----

  // Broadcast a forced refresh so every pane on this project (including this one, via its
  // own FILE_TREE_REFRESH_EVENT listener) re-fetches root + expanded subfolders. `force`
  // bypasses the listener's throttle so rapid successive mutations aren't dropped.
  const invalidateTree = useCallback(
    () => triggerFileTreeRefresh(projectPath, { force: true }),
    [projectPath],
  );

  const treeContainerRef = useRef<HTMLDivElement>(null);
  const editing = useFileTreeEditing({
    projectPath,
    invalidateTree,
    treeContainerRef,
    setPathToExpandAfterDrop,
    hasGitDiff,
    showModifiedOnly,
    setShowModifiedOnly,
    acceptsExternalFiles: !!projectPath && !isSearching,
  });
  const {
    multiSelect,
    rootCreating,
    setRootCreating,
    isInlineActive,
    externalFileDrop,
    handleDeleteFile,
    batchDeleteFiles,
  } = editing;

  // Make the tree scroll container a root drop target so dropping on empty
  // space moves items to project root (no need to scroll to the bottom).
  const rootDropData = useMemo<TreeNodeDropData>(
    () => ({ type: 'tree-root', folderPath: '', projectPath }),
    [projectPath],
  );
  const rootDropId = `pane-tree-root-${projectPath}`;

  // Expose imperative API for shortcut integration from SplitViewContainer
  useImperativeHandle(
    ref,
    () => ({
      setRootCreating,
      getSelectedNodePath: () => multiSelect.getPrimary()?.path ?? null,
      getIsInlineActive: () => isInlineActive,
      focusTree: () => treeContainerRef.current?.focus(),
      deleteSelectedNode: () => {
        const primary = multiSelect.getPrimary();
        if (primary?.path) handleDeleteFile(primary.path);
      },
      getSelectedPaths: () => Array.from(multiSelect.selection.paths),
      getSelectedItems: () => multiSelect.getSelectedItems(),
      batchDelete: (paths: string[]) => {
        batchDeleteFiles({ projectPath, relativePaths: paths });
        multiSelect.clearSelection();
      },
      clearSelection: multiSelect.clearSelection,
      activateSearch: () => {
        activateSearchTabAndFocus(setActiveTab, searchInputRef);
      },
      // Live, since split view keeps calling whichever handle it cached before the row toggled.
      getIsMainRootHidden: mainRoot.isHidden,
    }),
    [
      multiSelect,
      setRootCreating,
      isInlineActive,
      handleDeleteFile,
      batchDeleteFiles,
      projectPath,
      mainRoot.isHidden,
    ],
  );

  const handleFileClick = useCallback(
    (filePath: string) => {
      const fileName = filePath.split('/').pop() ?? filePath;
      openFile({
        path: filePath,
        name: fileName,
        projectPath,
        sourcePaneIndex: paneIndex,
        sourceChatId: chatId,
        isWorktreeContext: Boolean(isWorktree),
        intent: 'preview',
      });
      setContextFileFromPath(filePath);
    },
    [openFile, setContextFileFromPath, projectPath, paneIndex, chatId, isWorktree],
  );

  const handleSelectContentMatch = useCallback(
    (relativePath: string, lineNumber: number, startColumn: number, endColumn: number) => {
      openContentSearchMatchInEditor(
        projectPath,
        relativePath,
        lineNumber,
        startColumn,
        endColumn,
        handleFileClick,
      );
    },
    [handleFileClick, projectPath],
  );

  // No expand callbacks: in a pane the arrow keys and Space leave folders as they are.
  useFileTreeNavigation(treeContainerRef, { ...editing.navigation, onOpenFile: handleFileClick });

  useEffect(() => {
    const handleActivateSearch = (event: Event) => {
      const customEvent = event as CustomEvent<{ paneIndex?: number }>;
      if (!shouldHandlePaneSearchActivation(customEvent.detail, paneIndex)) return;
      activateSearchTabAndFocus(setActiveTab, searchInputRef);
    };
    window.addEventListener('pane-file-tree:activate-search', handleActivateSearch);
    return () => window.removeEventListener('pane-file-tree:activate-search', handleActivateSearch);
  }, [paneIndex]);

  // Signal that activate-search listener is registered (split panes only).
  useEffect(() => {
    if (paneIndex === undefined) return;
    window.dispatchEvent(
      new CustomEvent<{ paneIndex: number }>(PANE_FILE_TREE_READY_EVENT, {
        detail: { paneIndex },
      }),
    );
  }, [paneIndex]);

  const headerSearchQuery = activeTab === 'search' ? contentSearchQuery : fileSearchQuery;
  const headerPlaceholder = activeTab === 'search' ? 'Search inside files...' : 'Search files...';
  const handleHeaderSearchChange = (value: string) => {
    if (activeTab === 'search') {
      setContentSearchQuery(value);
      return;
    }
    setFileSearchQuery(value);
  };
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden p-1.5">
      <div
        className={cn(
          'unified-sidebar-glass flex min-h-0 flex-1 select-none flex-col overflow-hidden rounded-xl',
          isWorktree && 'file-tree-worktree',
        )}
      >
        <SidebarHeaderWithSearch
          title="Files"
          searchPlaceholder={headerPlaceholder}
          searchQuery={headerSearchQuery}
          onSearchChange={handleHeaderSearchChange}
          searchInputRef={searchInputRef}
          onClose={onClose}
          closeTooltipLabel="Close files"
          closeShortcutId="toggle-files"
          showClearInInput
          searchAccessory={
            treeProjects.canAdd ? (
              <AddProjectButton chatId={chatId} getMentionTexts={getMentionTexts} />
            ) : undefined
          }
          searchInputClassName={FILES_SIDEBAR_SEARCH_INPUT_CLASS}
          className="@container/files-header pt-3! px-2 pb-0"
        />
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border/25 px-3 pb-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setActiveTab('files')}
            aria-pressed={activeTab === 'files'}
            className={filesSidebarTabButtonClass(activeTab === 'files')}
          >
            Files
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setActiveTab('search')}
            aria-pressed={activeTab === 'search'}
            className={filesSidebarTabButtonClass(activeTab === 'search')}
          >
            Search
          </Button>
          {activeTab === 'search' && (
            <ContentSearchOptionsRow
              options={contentSearchOptions}
              onChange={setContentSearchOptions}
            />
          )}
          {activeTab === 'files' && hasGitDiff && !isSearching && (
            <ModifiedOnlyToggle
              active={showModifiedOnly}
              onToggle={() => {
                multiSelect.clearSelection();
                setShowModifiedOnly((prev) => !prev);
              }}
            />
          )}
        </div>

        {activeTab === 'files' ? (
          <TreeRootsLayout
            projects={treeProjects}
            chatId={chatId ?? ''}
            mainPath={projectPath}
            paneIndex={paneIndex}
            searchQuery={fileDebouncedQuery}
            mainExpanded={mainRoot.open}
            onMainExpandedChange={mainRoot.setOpen}
            onCreateInMain={setRootCreating}
          >
            <RootCreateContextMenu onCreate={setRootCreating}>
              <PaneTreeDropRoot
                ref={treeContainerRef}
                dropId={rootDropId}
                dropData={rootDropData}
                role="tree"
                aria-label={`${projectName} file tree`}
                aria-multiselectable="true"
                aria-keyshortcuts={FILE_TREE_KEY_SHORTCUTS}
                aria-busy={isLoading ? 'true' : undefined}
                tabIndex={0}
                data-drop-target="root"
                className={cn(
                  // With other projects in the tree, the layout around it scrolls them all together.
                  hasExtraRoots
                    ? 'px-2 py-1.5 outline-hidden transition-colors'
                    : 'flex-1 overflow-y-auto overflow-x-hidden px-2 py-1.5 scrollbar-thin outline-hidden transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40',
                  externalFileDrop.isDragOver && 'bg-primary/5 ring-1 ring-inset ring-primary/30',
                )}
                overClassName="bg-primary/5 ring-1 ring-inset ring-primary/20"
                onDragOver={externalFileDrop.onDragOver}
                onDragLeave={externalFileDrop.onDragLeave}
                onDrop={externalFileDrop.onDrop}
                onPaste={editing.handlePasteEvent}
              >
                {/* Announces drop acceptance to screen readers during external file drag-over */}
                <span className="sr-only" role="status" aria-live="polite">
                  {externalFileDrop.isDragOver
                    ? `Drop files to copy into ${projectName} file tree`
                    : ''}
                </span>
                {rootCreating && (
                  <div className="mb-0.5">
                    <InlineInput
                      type={rootCreating}
                      level={0}
                      onConfirm={editing.handleRootCreateConfirm}
                      onCancel={() => setRootCreating(null)}
                    />
                  </div>
                )}
                {isLoading ? (
                  <LoadingState />
                ) : (
                  <ModifiedFilterContext.Provider value={showModifiedOnly && !isSearching}>
                    <RefreshContext.Provider value={refreshTrigger}>
                      <FileTree
                        key={`${projectPath}-${isSearching ? 'search' : 'browse'}`}
                        nodes={nodes}
                        projectPath={projectPath}
                        paneIndex={paneIndex}
                        manageDnd={false}
                        onFileClick={handleFileClick}
                        searchQuery={fileDebouncedQuery}
                        {...(isSearching ? undefined : editing.treeProps)}
                        pathToExpandAfterDrop={isSearching ? undefined : pathToExpandAfterDrop}
                      />
                    </RefreshContext.Provider>
                  </ModifiedFilterContext.Provider>
                )}
              </PaneTreeDropRoot>
            </RootCreateContextMenu>
          </TreeRootsLayout>
        ) : (
          <SearchRootsLayout
            projects={treeProjects}
            chatId={chatId ?? ''}
            mainPath={projectPath}
            paneIndex={paneIndex}
            isLoading={isLoading}
            query={contentDebouncedQuery}
            invalidRegex={contentSearchInvalidRegex}
            timedOut={contentSearchTimedOut}
            matches={contentMatches}
            onSelectMatch={handleSelectContentMatch}
          />
        )}

        <FilesSidebarFooter
          projectName={projectName}
          projectPath={projectPath}
          worktreePath={isWorktree ? projectPath : undefined}
          selectedCount={multiSelect.count}
          compact
          projectCount={treeProjects.extras.length + 1}
        />
      </div>
    </div>
  );
});
