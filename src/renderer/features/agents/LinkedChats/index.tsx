import { type ReactElement, type ReactNode, useMemo, useRef, useState } from 'react';
import { BotChip, BotWaitingChat } from '@/features/bot';
import { currentAnswers, draftKey, keepRows } from '@/lib/brief/brief-rows';
import { useBriefAnswers } from '@/lib/brief/use-brief-answers';
import { ChatPeeksContext } from '@/lib/chat-links/chat-peeks-context';
import { useChatPeeks } from '@/lib/chat-links/use-chat-peeks';
import { trpc } from '@/lib/trpc';
import { chatLinksIn } from '../../../../shared/lib/chat-links';
import type { BriefRow } from '../../../../shared/types/brief';
import type { ChatPeek } from '../../../../shared/types/brief/peek';

type Props = {
  /** Everything the reply says. */
  text: string;
  /** Nothing has been said since, so what it links to is kept up to date. */
  isNewest: boolean;
  isStreaming: boolean;
  children: ReactNode;
};

/** As many as are open at once; the rest are one press away. */
const ROWS_SHOWN = 4;

/** The rows drawn last, and what they were drawn from. */
type Seen = { peeks: ReadonlyMap<string, ChatPeek> | null; rows: BriefRow[] };

type WaitingProps = { peeks: ReadonlyMap<string, ChatPeek>; onOpen: (peek: ChatPeek) => void };

/** What the chats in a reply wait for. A row being answered stays until that is done. */
function WaitingChats({ peeks, onOpen }: WaitingProps): ReactElement | null {
  const { answers, send, undo } = useBriefAnswers();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [isAll, setIsAll] = useState(false);
  const [seen, setSeen] = useState<Seen>({ peeks: null, rows: [] });
  const sending = useRef<string | null>(null);

  const fresh = [...peeks.values()].flatMap(({ row }) => row ?? []);
  const answerOf = currentAnswers(answers, fresh, 0);
  const draftOf = (row: BriefRow) => drafts[draftKey(row)] ?? '';
  // Words stay until they are sent, so refused ones come back. Left as they were, they hold nothing.
  const isTyping = (key: string) => {
    const row = seen.rows.find((one) => one.key === key);
    const words = row && draftOf(row).trim();
    const given = answerOf.get(key);
    return (
      !!words && given?.state !== 'sent' && !(given?.state === 'refused' && given.text === words)
    );
  };
  const rows = keepRows(seen.rows, fresh, {
    isKept: (key) => answerOf.has(key) || isTyping(key),
    isTyping,
  });
  if (peeks !== seen.peeks) setSeen({ peeks, rows });
  if (rows.length === 0) return null;

  function answer({ key, reply }: BriefRow, text: string): void {
    // A second press can come before the first one shows.
    if (sending.current === key) return;
    sending.current = key;
    send.mutate({ rowKey: key, reply, text }, { onSettled: () => (sending.current = null) });
  }

  const more = isAll ? 0 : rows.length - ROWS_SHOWN;
  return (
    <ul
      aria-label="Waiting for you"
      className="mx-2 max-w-[min(82%,520px)] divide-y divide-border rounded-[19px] ring-1 ring-border"
    >
      {(more > 0 ? rows.slice(0, ROWS_SHOWN) : rows).map((row) => {
        const peek = peeks.get(row.subChatId ?? '');
        return (
          <BotWaitingChat
            key={row.key}
            row={row}
            answer={answerOf.get(row.key)}
            draft={draftOf(row)}
            onDraft={(words) => setDrafts((all) => ({ ...all, [draftKey(row)]: words }))}
            onAnswer={(text) => answer(row, text)}
            onUndo={({ id }) => undo.mutate({ id })}
            onOpen={() => peek && onOpen(peek)}
          />
        );
      })}
      {more > 0 && (
        <li className="py-1">
          <BotChip
            className="px-[15px] text-muted-foreground inset-ring-0"
            onClick={() => setIsAll(true)}
          >
            Show {more} more
          </BotChip>
        </li>
      )}
    </ul>
  );
}

/** Around a reply: its links to other chats work, and under the newest one is what those wait for.
 * Always drawn, as a link can arrive halfway and what the reply shows has to stay as it is. */
export function LinkedChats({ text, isNewest, isStreaming, children }: Props): ReactElement {
  const ids = useMemo(() => chatLinksIn(text), [text]);
  const peeks = useChatPeeks(ids, isNewest);
  const { mutate } = trpc.brief.openTarget.useMutation();
  const linked = useMemo(
    () => ({ peeks, open: ({ target }: ChatPeek) => mutate(target) }),
    [peeks, mutate],
  );
  const isListing = isNewest && !isStreaming && ids.length > 0;
  return (
    <ChatPeeksContext.Provider value={linked}>
      <div className="flex flex-col gap-1.5">
        {children}
        {isListing && <WaitingChats peeks={peeks} onOpen={linked.open} />}
      </div>
    </ChatPeeksContext.Provider>
  );
}
