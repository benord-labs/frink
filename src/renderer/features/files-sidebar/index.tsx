/* eslint-disable max-lines, max-lines-per-function */

import { Button } from '@benord-labs/frink-primitives';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import type { ReactElement } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ResizableSidebar } from '@/components/ui/resizable-sidebar';
import { openFileAtom } from '@/lib/code-editor/state';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';
import { useMainRootOpen } from '@/lib/workspace-context/use-main-root-open';
import { useTreeProjects } from '@/lib/workspace-context/use-tree-projects';
import { recentlyOpenedFilesAtom, selectedProjectAtom } from '../agents/atoms';
import { SidebarHeaderWithSearch } from '../sidebar/components/SidebarHeaderWithSearch';
import {
  type FilesSidebarTab,
  filesSidebarActiveTabAtom,
  filesSidebarOpenAtom,
  filesSidebarWidthAtom,
} from './atoms';
import { ContentSearchOptionsRow } from './ContentSearchOptionsRow';
import { FILES_SIDEBAR_SEARCH_INPUT_CLASS, filesSidebarTabButtonClass } from './chrome';
import {
  FILE_TREE_KEY_SHORTCUTS,
  FILES_FETCH_LIMIT,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
} from './constants';
import { FilesSidebarFooter } from './FilesSidebarFooter';
import { FileTree } from './FileTree';
import { InlineInput } from './FileTree/InlineInput';
import { ModifiedFilterContext } from './FileTree/modified-filter-context';
import { RefreshContext } from './FileTree/RefreshContext';
import { LoadingState } from './LoadingState';
import { ModifiedOnlyToggle } from './ModifiedOnlyToggle';
import { RootCreateContextMenu } from './RootCreateContextMenu';
import { invalidateFileTreeQueries, useFileTreeRefreshListeners } from './refresh-trigger';
import { useFileTreeEditing } from './tree-editing/use-file-tree-editing';
import { AddProjectButton } from './tree-roots/AddProjectButton';
import { SearchRootsLayout } from './tree-roots/SearchRootsLayout';
import { focusChatTree, TreeRootsLayout } from './tree-roots/TreeRootsLayout';
import { useChatContextFile } from './use-chat-context-file';
import { useContentSearchTab } from './use-content-search-tab';
import { useFileTreeHotkeys } from './use-file-tree-hotkeys';
import { useFileTreeNavigation } from './use-file-tree-navigation';
import { useSearchDebounce } from './use-search-debounce';
import { useFileTreeNodes } from './utils/build-file-tree';
import {
  activateSearchTabAndFocus,
  openContentSearchMatchInEditor,
} from './utils/content-search-actions';
import {
  resolveActiveWorktreePath,
  resolveEffectiveProjectPath,
  resolveScopedChatWorktreePath,
} from './utils/resolve-effective-project-path';

type Props = {
  /** Chat ID for per-chat context file tracking */
  chatId?: string;
  /** Current chat worktree path (when chat is running in a worktree). */
  worktreePath?: string;
  /** The chat's loaded message texts, for listing the projects they name first in Link project */
  getMentionTexts?: () => string[];
};

export function FilesSidebar({
  chatId,
  worktreePath,
  getMentionTexts,
}: Props): ReactElement | null {
  const [isOpen, setIsOpen] = useAtom(filesSidebarOpenAtom);
  const [activeTab, setActiveTab] = useAtom(filesSidebarActiveTabAtom);
  const selectedProject = useAtomValue(selectedProjectAtom);
  const openFile = useSetAtom(openFileAtom);
  const setRecentlyOpenedFiles = useSetAtom(recentlyOpenedFilesAtom);
  const { setContextFileFromPath } = useChatContextFile(chatId, 'FilesSidebar');
  const { data: fileTreeChatData } = trpc.chats.get.useQuery(
    { id: chatId ?? '' },
    { enabled: !!chatId },
  );

  const rawWorktreePath = resolveScopedChatWorktreePath({
    activeChatId: chatId,
    queriedChatId: fileTreeChatData?.id,
    queriedWorktreePath: fileTreeChatData?.worktreePath,
    fallbackWorktreePath: worktreePath,
  });
  const activeWorktreePath = resolveActiveWorktreePath({
    rawWorktreePath,
    selectedProjectPath: selectedProject?.path,
  });
  const effectiveProjectPath = resolveEffectiveProjectPath({
    worktreePath: activeWorktreePath,
    selectedProjectPath: selectedProject?.path,
  });
  // Single derived gate for all queries, effects, and rendering that need a local project path.
  const canAccessFiles = isOpen && !!effectiveProjectPath;
  const treeProjects = useTreeProjects(chatId);
  const hasExtraRoots = treeProjects.extras.length > 0;
  const mainRoot = useMainRootOpen(chatId, hasExtraRoots);

  // Files tree name search
  const {
    searchQuery: fileSearchQuery,
    debouncedQuery: fileDebouncedQuery,
    setSearchQuery: setFileSearchQuery,
  } = useSearchDebounce();
  const isSearching = activeTab === 'files' && fileDebouncedQuery.length > 0;
  const [showModifiedOnly, setShowModifiedOnly] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);

  const utils = trpc.useUtils();

  // Lazy loading: Fetch only root level contents (no search query)
  const { data: rawRootContents, isLoading: isLoadingRoot } = trpc.files.listDirectory.useQuery(
    {
      projectPath: effectiveProjectPath || '',
      relativePath: '',
    },
    {
      enabled: canAccessFiles && !isSearching,
      refetchOnMount: 'always',
    },
  );

  const { refreshTrigger, setRefreshTrigger, pathToExpandAfterDrop, setPathToExpandAfterDrop } =
    useFileTreeRefreshListeners({ projectPath: effectiveProjectPath });

  const rootContents = Array.isArray(rawRootContents) ? rawRootContents : [];

  // Search mode: Fetch filtered results (when searching)
  const { data: rawSearchResults, isLoading: isLoadingSearch } = trpc.files.search.useQuery(
    {
      projectPath: effectiveProjectPath || '',
      query: fileDebouncedQuery,
      limit: FILES_FETCH_LIMIT,
    },
    {
      enabled: canAccessFiles && isSearching,
      refetchOnMount: 'always',
    },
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
    projectPath: effectiveProjectPath || '',
    canSearch: canAccessFiles,
    isSearchTabActive: activeTab === 'search',
  });

  const isLoading =
    activeTab === 'search' ? isLoadingContentSearch : isSearching ? isLoadingSearch : isLoadingRoot;

  const { nodes, hasGitDiff } = useFileTreeNodes({
    rootContents,
    searchResults,
    isSearching,
    showModifiedOnly,
  });

  // Invalidate list + search and bump refresh (shared helper) after every change made here
  const invalidateTree = useCallback(
    () => invalidateFileTreeQueries(utils, setRefreshTrigger),
    [utils],
  );

  const treeContainerRef = useRef<HTMLDivElement>(null);
  const editing = useFileTreeEditing({
    projectPath: effectiveProjectPath,
    invalidateTree,
    treeContainerRef,
    setPathToExpandAfterDrop,
    hasGitDiff,
    showModifiedOnly,
    setShowModifiedOnly,
    acceptsExternalFiles: canAccessFiles && !isSearching,
  });
  const { multiSelect, setRenamingPath, rootCreating, setRootCreating, externalFileDrop } = editing;

  const handleClose = useCallback(() => {
    setIsOpen(false);
    multiSelect.clearSelection();
    setRenamingPath(null);
  }, [setIsOpen, multiSelect.clearSelection, setRenamingPath]);

  const handleFileClick = useCallback(
    (filePath: string) => {
      const fileName = filePath.split('/').pop() ?? filePath;
      openFile({
        path: filePath,
        name: fileName,
        projectPath: effectiveProjectPath,
        sourceChatId: chatId,
        isWorktreeContext: Boolean(activeWorktreePath),
        intent: 'preview',
      });
      setRecentlyOpenedFiles((prev) =>
        [filePath, ...prev.filter((p) => p !== filePath)].slice(0, 50),
      );
      setContextFileFromPath(filePath);
    },
    [
      chatId,
      openFile,
      setContextFileFromPath,
      effectiveProjectPath,
      activeWorktreePath,
      setRecentlyOpenedFiles,
    ],
  );

  const toggleNodeExpansion = useCallback((path: string) => {
    const el = treeContainerRef.current?.querySelector(
      `[data-tree-path="${CSS.escape(path)}"]`,
    ) as HTMLButtonElement | null;
    if (el) el.click();
  }, []);

  const handleIsExpanded = useCallback((path: string): boolean => {
    const el = treeContainerRef.current?.querySelector(`[data-tree-path="${CSS.escape(path)}"]`);
    if (!el) return false;
    // The chevron rotates 90deg when expanded
    const chevron = el.querySelector('.lucide-chevron-right');
    return chevron?.classList.contains('rotate-90') ?? false;
  }, []);

  // Focus the tree when requested by the toggle-files shortcut (Cmd+Shift+F opening), or its
  // "Main" row while that row has the tree closed
  useEffect(() => {
    const handleFocusTree = () => focusChatTree(treeContainerRef.current);
    window.addEventListener('file-tree:focus', handleFocusTree);
    return () => window.removeEventListener('file-tree:focus', handleFocusTree);
  }, []);

  // Switch to "Search" tab + focus search input when requested by shortcut
  useEffect(() => {
    const handleActivateSearch = () => {
      activateSearchTabAndFocus(setActiveTab, searchInputRef);
    };
    window.addEventListener('file-tree:activate-search', handleActivateSearch);
    return () => window.removeEventListener('file-tree:activate-search', handleActivateSearch);
  }, [setActiveTab]);

  const getSelectedPaths = useCallback(
    () => Array.from(multiSelect.selection.paths),
    [multiSelect.selection.paths],
  );

  // --- Global file shortcuts (auto-open sidebar if closed, then perform action) ---
  const openSidebar = useCallback(() => setIsOpen(true), [setIsOpen]);
  useFileTreeHotkeys({
    projectPath: canAccessFiles ? effectiveProjectPath : undefined,
    isOpen,
    onOpen: openSidebar,
    onSetRootCreating: setRootCreating,
    onDeleteFile: editing.handleDeleteFile,
    selectedNodePath: multiSelect.getPrimary()?.path ?? null,
    isInlineActive: editing.isInlineActive,
    treeContainerRef,
    onBatchDelete: editing.handleBatchDelete,
    getSelectedPaths,
    isMainRootHidden: mainRoot.isHidden,
  });

  // Keyboard hook (focus-dependent shortcuts: rename, duplicate, copy, paste, arrows)
  useFileTreeNavigation(treeContainerRef, {
    ...editing.navigation,
    onExpand: toggleNodeExpansion,
    onCollapse: toggleNodeExpansion,
    isExpanded: handleIsExpanded,
    onOpenFile: handleFileClick,
  });

  // Don't render if no project is selected. Returning null while keeping the open atom
  // preserves the user's file tree preference.
  if (!selectedProject || !effectiveProjectPath) {
    return null;
  }

  const headerSearchQuery = activeTab === 'search' ? contentSearchQuery : fileSearchQuery;
  const headerSearchPlaceholder =
    activeTab === 'search' ? 'Search inside files...' : 'Search files...';
  const handleHeaderSearchChange = (query: string) => {
    if (activeTab === 'search') {
      setContentSearchQuery(query);
      return;
    }
    setFileSearchQuery(query);
  };
  const handleSelectContentMatch = (
    relativePath: string,
    lineNumber: number,
    startColumn: number,
    endColumn: number,
  ) => {
    if (!effectiveProjectPath) return;
    openContentSearchMatchInEditor(
      effectiveProjectPath,
      relativePath,
      lineNumber,
      startColumn,
      endColumn,
      handleFileClick,
    );
  };

  const renderTabButton = (tab: FilesSidebarTab, label: string) => (
    <Button
      variant="ghost"
      size="sm"
      key={tab}
      onClick={() => setActiveTab(tab)}
      className={filesSidebarTabButtonClass(activeTab === tab)}
      aria-pressed={activeTab === tab}
    >
      {label}
    </Button>
  );

  return (
    <ResizableSidebar
      isOpen={isOpen}
      onClose={handleClose}
      widthAtom={filesSidebarWidthAtom}
      side="left"
      minWidth={SIDEBAR_MIN_WIDTH}
      maxWidth={SIDEBAR_MAX_WIDTH}
      animationDuration={0}
      initialWidth={0}
      exitWidth={0}
      showResizeTooltip={true}
      className="bg-transparent"
    >
      <div className="mx-1 flex h-full min-h-0 flex-col py-2">
        <div
          className={cn(
            'unified-sidebar-glass flex min-h-0 flex-1 select-none flex-col overflow-hidden rounded-xl',
            activeWorktreePath && 'file-tree-worktree',
          )}
        >
          <SidebarHeaderWithSearch
            title="Files"
            searchPlaceholder={headerSearchPlaceholder}
            searchQuery={headerSearchQuery}
            onSearchChange={handleHeaderSearchChange}
            searchInputRef={searchInputRef}
            onClose={handleClose}
            closeTooltipLabel="Close files"
            closeShortcutId="toggle-files"
            showClearInInput
            searchAccessory={
              treeProjects.canAdd ? (
                <AddProjectButton chatId={chatId} getMentionTexts={getMentionTexts} />
              ) : undefined
            }
            searchInputClassName={FILES_SIDEBAR_SEARCH_INPUT_CLASS}
            className="@container/files-header"
          />
          <div className="flex flex-wrap items-center gap-1.5 border-b border-border/25 px-3 pb-2">
            {renderTabButton('files', 'Files')}
            {renderTabButton('search', 'Search')}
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
              mainPath={effectiveProjectPath}
              searchQuery={fileDebouncedQuery}
              manageDnd
              mainExpanded={mainRoot.open}
              onMainExpandedChange={mainRoot.setOpen}
              onCreateInMain={setRootCreating}
            >
              <RootCreateContextMenu onCreate={setRootCreating}>
                {/* role="tree" + tabIndex makes the container focusable for keyboard shortcuts */}
                <div
                  ref={treeContainerRef}
                  role="tree"
                  aria-label={`${selectedProject.name} file tree`}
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
                  onDragOver={externalFileDrop.onDragOver}
                  onDragLeave={externalFileDrop.onDragLeave}
                  onDrop={externalFileDrop.onDrop}
                  onPaste={editing.handlePasteEvent}
                >
                  {/* Announces drop acceptance to screen readers during external file drag-over */}
                  <span className="sr-only" role="status" aria-live="polite">
                    {externalFileDrop.isDragOver
                      ? `Drop files to copy into ${selectedProject.name} file tree`
                      : ''}
                  </span>
                  {/* Inline input for root-level creation (from empty-space context menu) */}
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
                          key={`${effectiveProjectPath}-${isSearching ? 'search' : 'browse'}`}
                          nodes={nodes}
                          projectPath={effectiveProjectPath}
                          onFileClick={handleFileClick}
                          searchQuery={fileDebouncedQuery}
                          {...(isSearching ? undefined : editing.treeProps)}
                          onBatchDragComplete={multiSelect.clearSelection}
                          pathToExpandAfterDrop={isSearching ? undefined : pathToExpandAfterDrop}
                        />
                      </RefreshContext.Provider>
                    </ModifiedFilterContext.Provider>
                  )}
                </div>
              </RootCreateContextMenu>
            </TreeRootsLayout>
          ) : (
            <SearchRootsLayout
              projects={treeProjects}
              chatId={chatId ?? ''}
              mainPath={effectiveProjectPath}
              isLoading={isLoading}
              query={contentDebouncedQuery}
              invalidRegex={contentSearchInvalidRegex}
              timedOut={contentSearchTimedOut}
              matches={contentMatches}
              onSelectMatch={handleSelectContentMatch}
            />
          )}

          <FilesSidebarFooter
            projectName={selectedProject.name}
            projectPath={effectiveProjectPath}
            worktreePath={activeWorktreePath}
            selectedCount={multiSelect.count}
            projectCount={treeProjects.extras.length + 1}
          />
        </div>
      </div>
    </ResizableSidebar>
  );
}
