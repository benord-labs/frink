import { useAtomValue } from 'jotai';
import { type ReactElement, useMemo } from 'react';
import { useUncommittedFiles } from '../../../../../lib/agent-chat/use-uncommitted-files';
import { botHomeAtom, useBotLook } from '@/lib/bot/bot-chat';
import { botSendsAtom } from '@/lib/bot/bot-sends';
import { asksOf } from '../../../../../../shared/lib/bot/queue';
import { useBotQueue } from '../../../../../lib/bot/use-bot-queue';
import { activeGoalAtom } from '../../../../../lib/commands/goal';
import { wakeHeldAtomFamily } from '../../../../../lib/stores/active-transport-registry';
import { trpc } from '../../../../../lib/trpc';
import { useChatReading } from '../../../../../lib/voice/read-aloud';
import type { SubChatFileChange } from '../../../atoms';
import { BotQueue } from '../../../bot-chat/BotQueue';
import type { AgentQueueItem } from '../../../lib/queue-utils';
import { agentChatStore } from '../../../stores/agent-chat-store';
import { messageAtomFamily, perSubChatMessageIdsAtomFamily } from '../../../stores/message-store';
import { GoalCard } from '../../../ui/GoalCard';
import { AgentQueueIndicator } from '../../../ui/agent-queue-indicator';
import { ReadAloudPlayer } from '../../../ui/ReadAloudPlayer';
import { SubChatStatusCard } from '../../../ui/sub-chat-status-card';

type Props = {
  queue: AgentQueueItem[];
  changedFilesForSubChat: SubChatFileChange[];
  parentChatId: string;
  subChatId: string;
  isStreaming: boolean;
  isCompacting: boolean;
  projectPath?: string;
  handleRemoveFromQueue: (itemId: string) => void;
  handleSendFromQueue: (itemId: string, canSteer: boolean) => void;
  handleEditFromQueue: (itemId: string) => void;
  handleReorderQueue: (fromIndex: number, toIndex: number) => void;
  editingItemId: string | null;
  inputHasContent: boolean;
  handleStop: () => Promise<void>;
};

/**
 * Allow-list, not a deny-list: the type is undefined while the query loads, and a deny-list would
 * then advertise "Steer" on a runtime with no channel. Keep in step with `steerActiveTurn`.
 */
function useSteerSupported(parentChatId: string): boolean {
  const { data: resolvedAccount } = trpc.claudeCode.getResolvedAccount.useQuery(
    { chatId: parentChatId },
    { enabled: !!parentChatId, staleTime: 30_000 },
  );
  return resolvedAccount?.type === 'claude-code' || resolvedAccount?.type === 'codex';
}

type StackedCardsInput = Pick<
  Props,
  'parentChatId' | 'subChatId' | 'queue' | 'changedFilesForSubChat' | 'projectPath' | 'isStreaming'
>;

/** Whether the bot waits for an answer above the message box of this chat. */
function useIsBotAsking(chatId: string): boolean {
  const home = useAtomValue(botHomeAtom);
  const hasSends = useAtomValue(botSendsAtom).waiting.length > 0;
  return home?.chatId === chatId && (hasSends || asksOf(home.items).length > 0);
}

const NO_FILES: SubChatFileChange[] = [];

/** What the stacked cards show: uncommitted files, Claude's running goal, and a reply read aloud.
 * The bot's chat is not about code, so its files are not offered for review. */
function useStackedCards({
  parentChatId,
  subChatId,
  queue,
  changedFilesForSubChat,
  projectPath,
  isStreaming,
}: StackedCardsInput) {
  const isBotHome = useBotLook(parentChatId) !== null;
  const changedFiles = isBotHome ? NO_FILES : changedFilesForSubChat;
  const uncommittedFiles = useUncommittedFiles(changedFiles, projectPath, isStreaming);
  const goalAtom = useMemo(
    () => activeGoalAtom(perSubChatMessageIdsAtomFamily(subChatId), messageAtomFamily),
    [subChatId],
  );
  const goal = useAtomValue(goalAtom);
  const waiting = useAtomValue(wakeHeldAtomFamily(subChatId)) !== null;
  const reading = useChatReading(subChatId);
  const botJobs = useBotQueue(parentChatId);
  const botAsked = useIsBotAsking(parentChatId);
  const queueAbove = botAsked || botJobs.length + queue.length > 0;
  const cardAbove = queueAbove || uncommittedFiles.length > 0;
  const aboveReading = cardAbove || goal !== null;
  const stacked = aboveReading || reading !== null || undefined;
  return {
    botJobs,
    botCardAbove: botAsked || botJobs.length > 0,
    uncommittedFiles,
    goal,
    waiting,
    reading,
    queueAbove,
    cardAbove,
    aboveReading,
    stacked,
  };
}

function clearGoal(subChatId: string): void {
  void agentChatStore.get(subChatId)?.sendMessage({
    role: 'user',
    parts: [{ type: 'text', text: '/goal clear' }],
  });
}

export function StatusAndQueueSection({
  queue,
  changedFilesForSubChat,
  parentChatId,
  subChatId,
  isStreaming,
  isCompacting,
  projectPath,
  handleRemoveFromQueue,
  handleSendFromQueue,
  handleEditFromQueue,
  handleReorderQueue,
  editingItemId,
  inputHasContent,
  handleStop,
}: Props): ReactElement {
  const steerSupported = useSteerSupported(parentChatId);
  const cards = useStackedCards({
    parentChatId,
    subChatId,
    queue,
    changedFilesForSubChat,
    projectPath,
    isStreaming,
  });
  const { botJobs, uncommittedFiles, goal, waiting, reading, cardAbove, aboveReading } = cards;

  return (
    // `data-stacked-cards` squares the top of the surface below (`composer-slot-surface`).
    <div className="px-2 relative z-10" data-stacked-cards={cards.stacked}>
      {/* The glass cards sit flush on the surface below them (each drops its bottom border), never
          tucked under it: glass behind glass shows through as a denser band. */}
      {/* Same column as that surface, so card and surface share both edges. */}
      <div className="w-full max-w-2xl mx-auto">
        {/* What the bot does next, in its own chat - top card */}
        <BotQueue chatId={parentChatId} jobs={botJobs} />
        {/* Queue indicator card */}
        {queue.length > 0 && (
          <AgentQueueIndicator
            queue={queue}
            onRemoveItem={handleRemoveFromQueue}
            onSendNow={handleSendFromQueue}
            onEditItem={handleEditFromQueue}
            onReorder={handleReorderQueue}
            editingItemId={editingItemId}
            inputHasContent={inputHasContent}
            isStreaming={isStreaming}
            steerSupported={steerSupported}
            hasCardAbove={cards.botCardAbove}
          />
        )}
        {/* Status card - bottom card, only while changed files are still uncommitted */}
        {uncommittedFiles.length > 0 && (
          <SubChatStatusCard
            chatId={parentChatId}
            subChatId={subChatId}
            isStreaming={isStreaming}
            isCompacting={isCompacting}
            uncommittedFiles={uncommittedFiles}
            onStop={handleStop}
            hasQueueCardAbove={cards.queueAbove}
          />
        )}
        {/* Goal card - by the composer, whose next message continues the goal */}
        {goal && (
          <GoalCard
            goal={goal}
            isStreaming={isStreaming}
            waiting={waiting}
            hasCardAbove={cardAbove}
            onClear={() => clearGoal(subChatId)}
          />
        )}
        <ReadAloudPlayer reading={reading} hasCardAbove={aboveReading} />
      </div>
    </div>
  );
}
