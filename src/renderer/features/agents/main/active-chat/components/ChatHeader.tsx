import { Button } from '@benord-labs/frink-primitives';
import { useAtomValue } from 'jotai';
import { ListTodo, type LucideIcon, Timer, Undo2 } from 'lucide-react';
import { memo } from 'react';
import { Kbd } from '../../../../../components/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../../../components/ui/tooltip';
import { useBotLook } from '../../../../../lib/bot/bot-chat';
import { useIsBotChat } from '../../../../../lib/bot/use-is-bot-chat';
import { cn } from '../../../../../lib/utils';
import { isMacOS } from '../../../../../lib/utils/platform';
import { splitViewActivePaneIndexAtom } from '../../../atoms';
import { BotPaneToggle } from '../../../bot-chat/BotPaneToggle';
import { DeleteChatItem } from '../../../components/DeleteChatItem';
import { HeaderMenu } from '../../../components/HeaderMenu';
import { PaneUtilityButtons } from '../../../components/pane-utility-buttons';
import { useFileTreeToggle } from '../../../hooks/use-file-tree-toggle';
import { AccountIndicator } from '../../../ui/account-indicator';
import { AgentsHeaderControls } from '../../../ui/agents-header-controls';
import { HeaderBadge } from '../../../ui/header-badge';
import { MobileChatHeader } from '../../../ui/mobile-chat-header';
import { STRINGS } from '../../new-chat-form-constants';

type DiffStatsType = { isLoading: boolean; hasChanges: boolean };

type ChatHeaderProps = {
  // Layout state
  isMobileFullscreen: boolean;

  // Sidebar states
  isSidebarOpen: boolean;
  onToggleSidebar: () => void;
  /** When in split view, the 0-based pane index. undefined = not in split view. */
  splitPaneIndex?: number;
  hasAnyUnseenChanges: boolean;

  // Chat info
  chatId: string;
  gitContextPath: string | null;
  canOpenDiff: boolean;
  diffStats: DiffStatsType;
  isArchived: boolean;
  taskId: string | null; // Link to work queue task (null for regular chats)
  isTemporary: boolean;

  // Callbacks
  onBackToChats: () => void;
  onOpenDiff: () => void;
  onOpenTerminal: () => void;
  handleRestoreWorkspace: () => void;
  restoreWorkspaceMutationIsPending: boolean;
};

type ChatBadgeProps = { icon: LucideIcon; label: string; title: string };

/** Styled like the icon buttons beside it; its word goes with the account's provider. */
function ChatBadge({ icon: Icon, label, title }: ChatBadgeProps) {
  return (
    <HeaderBadge
      title={title}
      className="h-6 gap-1.5 rounded-md bg-transparent px-1.5 text-foreground shrink-0 @max-[26rem]/pane-header:w-6 @max-[26rem]/pane-header:justify-center @max-[26rem]/pane-header:px-0"
    >
      <Icon
        className="h-3 w-3 shrink-0 @max-[26rem]/pane-header:h-4 @max-[26rem]/pane-header:w-4"
        aria-hidden
      />
      <span className="@max-[26rem]/pane-header:sr-only">{label}</span>
    </HeaderBadge>
  );
}

function ChatBadges({ taskId, isTemporary }: Pick<ChatHeaderProps, 'taskId' | 'isTemporary'>) {
  return (
    <>
      {taskId && <ChatBadge icon={ListTodo} label="Task" title="Work Queue task" />}
      {isTemporary && (
        <ChatBadge icon={Timer} label={STRINGS.TEMPORARY_LABEL} title={STRINGS.TEMPORARY_HINT} />
      )}
    </>
  );
}

type RestoreButtonProps = { onRestore: () => void; isPending: boolean };

function RestoreButton({ onRestore, isPending }: RestoreButtonProps) {
  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          onClick={onRestore}
          disabled={isPending}
          className="h-6 px-2 gap-1.5 text-foreground shrink-0 rounded-md ml-2 flex"
          aria-label="Restore workspace"
        >
          <Undo2 className="h-4 w-4" />
          <span className="text-xs">Restore</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        Restore workspace
        <Kbd shortcutId="collapse-all-sidebar" />
      </TooltipContent>
    </Tooltip>
  );
}

type PaneActionsProps = Pick<
  ChatHeaderProps,
  | 'chatId'
  | 'isMobileFullscreen'
  | 'splitPaneIndex'
  | 'gitContextPath'
  | 'canOpenDiff'
  | 'diffStats'
  | 'isArchived'
  | 'handleRestoreWorkspace'
  | 'restoreWorkspaceMutationIsPending'
> & { isBotHome: boolean; showChatMenu: boolean };

/** The end of the header. A fixed column, so it stays visible in narrow multi-pane. */
function PaneActions({
  chatId,
  isBotHome,
  showChatMenu,
  isMobileFullscreen,
  splitPaneIndex,
  gitContextPath,
  canOpenDiff,
  diffStats,
  isArchived,
  handleRestoreWorkspace,
  restoreWorkspaceMutationIsPending,
}: PaneActionsProps) {
  const hasProject = !!gitContextPath;
  const { fileTreeOpen, toggleFileTree } = useFileTreeToggle({
    splitPaneIndex,
    projectPath: gitContextPath ?? undefined,
  });
  return (
    <div className="flex items-center gap-1 shrink-0">
      {showChatMenu && (
        <HeaderMenu
          label="Chat actions"
          tooltip="Chat actions"
          className="h-6 w-6 p-0 rounded-md text-foreground [&_svg]:size-4"
        >
          <DeleteChatItem chatId={chatId} />
        </HeaderMenu>
      )}
      {isBotHome && <BotPaneToggle chatId={chatId} />}
      {!isMobileFullscreen && !isBotHome && (
        <PaneUtilityButtons
          panelKey={chatId}
          showFileTree={splitPaneIndex !== undefined && hasProject}
          fileTreeOpen={fileTreeOpen}
          onToggleFileTree={toggleFileTree}
          canOpenChanges={canOpenDiff}
          canOpenTerminal={hasProject}
          hasChanges={diffStats.hasChanges}
        />
      )}
      {/* Restore Button - shows when viewing archived workspace (desktop only) */}
      {!isMobileFullscreen && isArchived && (
        <RestoreButton
          onRestore={handleRestoreWorkspace}
          isPending={restoreWorkspaceMutationIsPending}
        />
      )}
    </div>
  );
}

export const ChatHeader = memo(function ChatHeader({
  isMobileFullscreen,
  isSidebarOpen,
  onToggleSidebar,
  splitPaneIndex,
  hasAnyUnseenChanges,
  chatId,
  gitContextPath,
  canOpenDiff,
  diffStats,
  isArchived,
  taskId,
  isTemporary,
  onBackToChats,
  onOpenDiff,
  onOpenTerminal,
  handleRestoreWorkspace,
  restoreWorkspaceMutationIsPending,
}: ChatHeaderProps) {
  const isInSplitView = splitPaneIndex !== undefined;
  const activePaneIndex = useAtomValue(splitViewActivePaneIndexAtom);
  const isBotChat = useIsBotChat(chatId);
  const isBotHome = useBotLook(chatId) !== null;
  const canRestore = isArchived && !isBotChat;

  return (
    <div
      className={cn(
        'relative z-20 pointer-events-none shrink-0 p-2 pt-1.5 @container/pane-header',
        // Single-pane content starts beneath the macOS traffic lights. Split panes already have a
        // PaneHeader above this row, so only the top-level header needs vertical clearance.
        isMacOS() && !isSidebarOpen && splitPaneIndex === undefined && 'pt-7',
      )}
    >
      {/* Keep this row statically positioned: the relative outer header owns the split-pane
          sidebar button, so a pane file tree shifts that containing block instead of being covered. */}
      <div className="pointer-events-auto flex items-center justify-between gap-2 overflow-hidden">
        <div className="flex-1 min-w-0 flex items-center gap-1 overflow-hidden">
          {/* Mobile header - simplified with chat name as trigger */}
          {isMobileFullscreen ? (
            <MobileChatHeader
              onBackToChats={onBackToChats}
              onOpenDiff={onOpenDiff}
              canOpenDiff={canOpenDiff}
              diffStats={diffStats}
              onOpenTerminal={onOpenTerminal}
              canOpenTerminal={!!gitContextPath}
              isArchived={canRestore}
              onRestore={handleRestoreWorkspace}
              hasModes={!isBotHome}
            />
          ) : (
            <>
              {/* Header controls - desktop only (open sidebar toggle) */}
              <AgentsHeaderControls
                isSidebarOpen={isSidebarOpen}
                onToggleSidebar={onToggleSidebar}
                splitPaneIndex={splitPaneIndex}
                hasUnseenChanges={hasAnyUnseenChanges}
              />
              {/* Account badge - which Claude account is used */}
              {!isBotHome && <AccountIndicator chatId={chatId} />}
              <ChatBadges taskId={taskId} isTemporary={isTemporary} />

              {/* Empty header space doubles as the frameless window's drag handle. Drag regions
                  swallow mouse events, so an inactive split pane leaves it clickable to activate. */}
              <div
                className={cn(
                  'h-7 flex-1 min-w-0',
                  (!isInSplitView || splitPaneIndex === activePaneIndex) && 'drag-region',
                )}
              />
            </>
          )}
        </div>

        <PaneActions
          chatId={chatId}
          isBotHome={isBotHome}
          // A split pane has this menu in the PaneHeader above.
          showChatMenu={!isInSplitView && !isMobileFullscreen && !isBotChat}
          isMobileFullscreen={isMobileFullscreen}
          splitPaneIndex={splitPaneIndex}
          gitContextPath={gitContextPath}
          canOpenDiff={canOpenDiff}
          diffStats={diffStats}
          isArchived={canRestore}
          handleRestoreWorkspace={handleRestoreWorkspace}
          restoreWorkspaceMutationIsPending={restoreWorkspaceMutationIsPending}
        />
      </div>
    </div>
  );
});
