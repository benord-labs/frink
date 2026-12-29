import { useAtomValue } from 'jotai';
import { memo, type ReactNode } from 'react';
import { SidePanelDockPortal } from '../../../../../components/SidePanelDock';
import { SidePanel } from '../../../../../features/side-panel';
import { useBotLook } from '../../../../../lib/bot/bot-chat';
import { LinkChatContext } from '../../../../../lib/browser/links/use-open-link';
import { AgentsPanel } from '../../../AgentsPanel';
import { splitViewChatIdsAtom } from '../../../atoms';
import { BotSide } from '../../../bot-chat/BotSide';

type Props = {
  /** Whether this pane is the active one */
  isActive?: boolean;
  isMobileFullscreen: boolean;
  /** The chat's diff panel; null when the chat has no worktree to diff */
  diffPanel: ReactNode;
  changesCount: number;
  gitContextPath: string | null;
  chatId: string;
};

/** The chat's right-hand dock. Narrow fullscreen opens its panels as whole screens instead. */
export const SidebarsSection = memo(function SidebarsSection({
  isActive,
  isMobileFullscreen,
  diffPanel,
  changesCount,
  gitContextPath,
  chatId,
}: Props): ReactNode {
  // A single chat docks its panels right of the main pane. Only split view (2+ chats) mounts
  // SplitPane's @container/pane, so its panels stay inside and keep the pane size classes
  const isSplitView = useAtomValue(splitViewChatIdsAtom).length >= 2;
  const bot = useBotLook(chatId);
  if (bot) {
    return (
      <BotSide
        chatId={chatId}
        profile={bot}
        isPaneActive={isActive ?? true}
        isMobile={isMobileFullscreen}
      />
    );
  }
  if (isMobileFullscreen) return null;
  return (
    <SidePanelDockPortal docked={!isSplitView}>
      <LinkChatContext.Provider value={chatId}>
        <SidePanel
          chatId={chatId}
          changes={diffPanel}
          changesCount={changesCount}
          AgentsView={AgentsPanel}
          cwd={gitContextPath}
          isPaneActive={isActive}
        />
      </LinkChatContext.Provider>
    </SidePanelDockPortal>
  );
});
