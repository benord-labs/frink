import { useMemo, useState, type ReactNode } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { draftKey, waitingRows } from '@frink/shared/lib/brief/rows';
import { chatLinksIn } from '@frink/shared/lib/chat-links';
import type { BriefAnswer, BriefRow } from '@frink/shared/types/brief';
import type { ChatPeek } from '@frink/shared/types/brief/peek';
import { useResource } from '../../../lib/connection';
import { useDraft } from '../../../lib/drafts';
import { useRootNavigation } from '../../../navigation/routes';
import { Button } from '../../../ui/button';
import { ChatLinks } from '../../../ui/Markdown';
import { useTheme } from '../../../ui/theme';
import { useAnswers } from './use-answers';
import { WaitingRow } from './waiting-row';

/** Few enough that the reply above stays in sight; the rest are one tap away. */
const ROWS_SHOWN = 2;
type Seen = { peeks: ChatPeek[] | null; rows: BriefRow[] };
const NO_PEEKS: ChatPeek[] = [];
const NO_ANSWERS: BriefAnswer[] = [];
/** While an answer can still be taken back, how it goes on is asked for often. */
const HELD_MS = 1_000;
const LIVE_MS = 5_000;
const OLD_MS = 300_000;

type Open = (peek: ChatPeek) => void;

/** Opens a linked chat on top of this one, so Back comes back here. */
function useOpenPeek(): Open {
  const navigation = useRootNavigation();
  return ({ target }) => {
    // A second tap while the first one's screen slides in would open it twice.
    if (!('chatId' in target) || !navigation.isFocused()) return;
    Keyboard.dismiss();
    navigation.push('Chat', { id: target.chatId, subChatId: target.subChatId });
  };
}

/** What the linked chats wait for. A row being answered stays until that is done. */
function WaitingChats({
  peeks,
  listed,
  refresh,
  onOpen,
}: {
  peeks: ChatPeek[];
  listed: BriefAnswer[];
  refresh: () => void;
  onOpen: Open;
}) {
  const t = useTheme();
  const { answers, send, undo } = useAnswers(listed, refresh);
  // Kept outside this reply, so half-typed words are still there when a later reply names the chat.
  const drafts = useDraft<Record<string, string>>('waiting-answers', {});
  const [isAll, setIsAll] = useState(false);
  const [seen, setSeen] = useState<Seen>({ peeks: null, rows: [] });
  // One row shows its answers at a time, so the reply above stays in sight. No other opens by
  // itself: its answers would slide under a finger that meant the row before.
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [writingKey, setWritingKey] = useState<string | null>(null);

  const fresh = peeks.flatMap(({ row }) => row ?? []);
  const draftOf = (row: BriefRow) => drafts.value[draftKey(row)] ?? '';
  const { rows, answerOf } = waitingRows(seen.rows, fresh, answers, draftOf);
  if (peeks !== seen.peeks) setSeen({ peeks, rows });
  if (openKey === null && rows[0]) setOpenKey(rows[0].key);
  if (!rows.length) return null;

  const write = (row: BriefRow, words: string) =>
    drafts.update({ ...drafts.value, [draftKey(row)]: words });
  function answer(row: BriefRow, words: string) {
    setWritingKey(null);
    void send(row, words);
  }
  // One more row takes hardly more room than a button for it.
  const more = isAll || rows.length <= ROWS_SHOWN + 1 ? 0 : rows.length - ROWS_SHOWN;
  // The keyboard leaves room for one: what is being answered, and what can still be taken back.
  const isWriting = rows.some(({ key }) => key === writingKey);
  const shown = isWriting
    ? rows.filter(({ key }) => key === writingKey || answerOf.get(key)?.state === 'held')
    : rows.slice(0, rows.length - more);
  return (
    <View
      testID="waiting-chats"
      accessibilityLabel="Waiting for you"
      style={{ alignSelf: 'stretch', borderRadius: 20, borderWidth: 1, borderColor: t.border }}
    >
      {shown.map((row, index) => {
        const peek = peeks.find(({ id }) => id === row.subChatId);
        return (
          <View
            key={row.key}
            style={{
              borderTopWidth: index ? StyleSheet.hairlineWidth : 0,
              borderColor: t.border,
            }}
          >
            <WaitingRow
              row={row}
              isOpen={row.key === openKey || answerOf.has(row.key)}
              onShow={() => setOpenKey(row.key)}
              answer={answerOf.get(row.key)}
              draft={draftOf(row)}
              onDraft={(words) => write(row, words)}
              onWriting={(isOn) => setWritingKey(isOn ? row.key : null)}
              onAnswer={(words) => answer(row, words)}
              onUndo={(held) => void undo(held)}
              onOpen={() => peek && onOpen(peek)}
            />
          </View>
        );
      })}
      {more > 0 && !isWriting && (
        <Button small variant="plain" onPress={() => setIsAll(true)} style={{ minHeight: 44 }}>
          {`Show ${more} more`}
        </Button>
      )}
    </View>
  );
}

type Props = {
  /** Everything the reply says. */
  text: string;
  /** Nothing has been said since, so what it links to is kept up to date. */
  isNewest: boolean;
  /** Still being written. What those chats wait for is listed once it is done. */
  isRunning: boolean;
  children: ReactNode;
};

/** Around a reply: makes its links to other chats work, and lists below the newest one what those
 * chats wait for. It asks nothing for a reply without such a link, and stays the same wrapper when the first one
 * is written, so what the person opened in the reply stays open. */
export function LinkedChats({ text, isNewest, isRunning, children }: Props): ReactNode {
  const ids = useMemo(() => chatLinksIn(text), [text]);
  const [isHeld, setIsHeld] = useState(false);
  const interval = isHeld ? HELD_MS : isNewest ? LIVE_MS : OLD_MS;
  // A computer that cannot say leaves the links as words, which is no error to show.
  const { data, refresh } = useResource(
    { type: 'chatPeeks', ids },
    {
      enabled: ids.length > 0,
      interval,
      keep: true,
    },
  );
  const peeks = data?.peeks ?? NO_PEEKS;
  const listed = data?.answers ?? NO_ANSWERS;
  const held = listed.some(({ state }) => state === 'held');
  if (held !== isHeld) setIsHeld(held);
  const open = useOpenPeek();
  const links = useMemo(() => {
    const known = new Map(peeks.map((peek) => [peek.id, peek]));
    return {
      canOpen: (id: string) => known.has(id),
      open: (id: string) => {
        const peek = known.get(id);
        if (peek) open(peek);
      },
    };
  }, [peeks]);
  return (
    <ChatLinks.Provider value={links}>
      {children}
      {isNewest && !isRunning && (
        <WaitingChats peeks={peeks} listed={listed} refresh={refresh} onOpen={open} />
      )}
    </ChatLinks.Provider>
  );
}
