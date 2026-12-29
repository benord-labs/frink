import { type Atom, atom, useAtomValue, useSetAtom } from 'jotai';
import { selectAtom } from 'jotai/utils';
import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';
import { BotHello, BotWork } from '@/features/bot';
import { chatPanelsAtomFamily } from '@/lib/atoms/side-panel-dock';
import {
  BotColourContext,
  botHomeAtom,
  botPageAtom,
  botShownItemAtom,
  useBotLook,
  focusMessageBox,
} from '@/lib/bot/bot-chat';
import { useBotWork } from '@/lib/bot/use-bot-work';
import { useOpenJob } from '@/lib/bot/use-open-job';
import { createBrowserActions } from '@/lib/browser/browser-actions';
import {
  dayText,
  liftOpen,
  type Turn,
  type Weave,
  weave,
  type Woven,
} from '../../../../../shared/lib/bot/weave';
import { outsideQueue } from '../../../../../shared/lib/bot/queue';
import type { BotItem, BotProfile } from '../../../../../shared/types/bot';
import { agentChatStore } from '../../stores/agent-chat-store';
import {
  assistantIdsForSubChatMsgAtomFamily,
  isStreamingForSubChatAtomFamily,
  messageAtomFamily,
  userMessageIdsForSubChatAtomFamily,
} from '../../stores/message-store';
import { ImageFullscreen } from '../../ui/ImageFullscreen';

function sameTurns(a: Turn[], b: Turn[]): boolean {
  return a.length === b.length && a.every(({ id, at }, i) => id === b[i].id && at === b[i].at);
}

/** Every message a person sent in a chat, with when its first reply began. That is known once the
 * reply is over, so a message being answered goes by when this window first saw it. */
function turnsAtom(subChatId: string): Atom<Turn[]> {
  const firstSeen = new Map<string, number>();
  const turns = atom((get) => {
    const ids = get(userMessageIdsForSubChatAtomFamily(subChatId));
    const isStreaming = get(isStreamingForSubChatAtomFamily(subChatId));
    return ids.map((id, index): Turn => {
      const replies = get(assistantIdsForSubChatMsgAtomFamily(`${subChatId}:${id}`));
      const known = replies
        .map((reply) => get(messageAtomFamily(reply))?.metadata?.startedAt)
        .find((at) => at !== undefined);
      if (known !== undefined) return { id, at: known };
      if (isStreaming && index === ids.length - 1 && !firstSeen.has(id)) {
        firstSeen.set(id, Date.now());
      }
      return { id, at: firstSeen.get(id) ?? null };
    });
  });
  return selectAtom(turns, (all) => all, sameTurns);
}

type Timeline = { weave: Weave; renderItem: (item: BotItem) => ReactNode };
const TimelineContext = createContext<Timeline | null>(null);
const NO_ITEMS: BotItem[] = [];

function Day({ at }: { at: number }) {
  return (
    <p className="py-3 text-center text-[13px] leading-5 text-muted-foreground">
      {dayText(at, Date.now())}
    </p>
  );
}

function Entries({ entries, renderItem }: { entries: Woven[] } & Pick<Timeline, 'renderItem'>) {
  if (entries.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5 px-2">
      {entries.map((entry) =>
        entry.kind === 'day' ? (
          <Day key={`day-${entry.at}`} at={entry.at} />
        ) : (
          <div key={entry.item.id} data-bot-item={entry.item.id} className="scroll-mt-16">
            {renderItem(entry.item)}
          </div>
        ),
      )}
    </div>
  );
}

type TurnProps = { userMsgId: string };

/** The line above a message that begins a day of the bot's chat. Nothing in any other chat. */
export function BotTurnDay({ userMsgId }: TurnProps): ReactNode {
  const at = useContext(TimelineContext)?.weave.days.get(userMsgId);
  return at === undefined ? null : <Day at={at} />;
}

/** The background work from after a message and its replies. Nothing in any other chat. */
export function BotTurnWork({ userMsgId }: TurnProps): ReactNode {
  const timeline = useContext(TimelineContext);
  const entries = timeline?.weave.after.get(userMsgId);
  return timeline && entries && <Entries entries={entries} renderItem={timeline.renderItem} />;
}

type Props = {
  chatId: string;
  subChatId: string;
  /** Older messages are not loaded yet, so what is over from before the first one waits for them. */
  hasOlder: boolean;
  children: ReactNode;
};

function useRenderItem(chatId: string, items: BotItem[]) {
  const [picture, setPicture] = useState<BotItem | null>(null);
  const [openedAt] = useState(Date.now);
  const work = useBotWork();
  const openPage = useOpenJob();
  const setPage = useSetAtom(botPageAtom);
  const openProof = ({ proofLink }: BotItem): void => {
    if (!proofLink) return;
    setPage({ chatId, itemId: null });
    createBrowserActions(chatId).openPage(proofLink);
  };
  const viewer = picture?.picture && (
    <ImageFullscreen
      images={[{ id: picture.id, filename: picture.title, url: picture.picture }]}
      onClose={() => setPicture(null)}
    />
  );
  /** The button is gone once it is pressed, so the keyboard goes back to the message box. */
  const thenType =
    <T,>(act: (value: T) => void) =>
    (value: T): void => {
      act(value);
      focusMessageBox(chatId);
    };
  const question = items.find(({ state, ask }) => state === 'needs_you' && ask === 'question');
  const renderItem = (item: BotItem): ReactNode => (
    <BotWork
      item={item}
      isBusy={work.busyId === item.id}
      isLater={item.ask === 'question' && item.id !== question?.id}
      isNew={item.at > openedAt}
      onDecide={thenType(work.decide)}
      onDone={thenType((id) => work.answer(id, 'I’m done'))}
      onStop={thenType(work.stop)}
      onRetry={thenType(work.retry)}
      onOpenPage={openPage}
      onOpenPicture={setPicture}
      onOpenProof={openProof}
    />
  );
  return { renderItem, viewer };
}

function say(subChatId: string, text: string): void {
  void agentChatStore
    .get(subChatId)
    ?.sendMessage({ role: 'user', parts: [{ type: 'text', text }] });
}

/** Fills the view below the header and above the message box. */
const FULL_HEIGHT = {
  minHeight: 'calc(var(--chat-container-height) - var(--chat-dock-height) - 1.5rem)',
};

function BotMessages({
  chatId,
  subChatId,
  hasOlder,
  profile,
  children,
}: Props & { profile: BotProfile }) {
  const home = useAtomValue(botHomeAtom);
  const turns = useAtomValue(useMemo(() => turnsAtom(subChatId), [subChatId]));
  const isPaneOpen = useAtomValue(chatPanelsAtomFamily(chatId)).open;
  const items = home?.items ?? NO_ITEMS;
  const shownId = useAtomValue(botShownItemAtom);
  const woven = useMemo(() => {
    const all = weave(turns, outsideQueue(items, shownId));
    return hasOlder ? liftOpen(all, shownId) : all;
  }, [turns, items, hasOlder, shownId]);
  const { renderItem, viewer } = useRenderItem(chatId, items);
  const isEmpty = home !== null && turns.length + items.length === 0 && !hasOlder;
  return (
    <TimelineContext.Provider value={{ weave: woven, renderItem }}>
      <BotColourContext.Provider value={profile.colour}>
        {isEmpty && (
          <div className="grid" style={FULL_HEIGHT}>
            <BotHello
              profile={profile}
              mood={home.status}
              withCharacter={!isPaneOpen}
              onSay={(text) => say(subChatId, text)}
            />
          </div>
        )}
        <Entries entries={woven.before} renderItem={renderItem} />
        {children}
      </BotColourContext.Provider>
      {viewer}
    </TimelineContext.Provider>
  );
}

/** Around a chat's messages: in the bot's chat it says hello and weaves in the background work, and in
 * any other it does nothing. */
export function BotTimeline(props: Props): ReactNode {
  const profile = useBotLook(props.chatId);
  return profile ? <BotMessages {...props} profile={profile} /> : props.children;
}
