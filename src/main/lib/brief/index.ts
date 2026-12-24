import { Notification } from 'electron';
import {
  BRIEF_CHANGED,
  type Brief,
  type BriefAnswer,
  type BriefReplyKey,
  type BriefRoute,
  type BriefSettings,
} from '../../../shared/types/brief';
import {
  getBriefShortcut,
  isBriefVisible,
  saveBriefShortcut,
  showBrief,
} from '../../windows/brief';
import { showFrinkAt } from '../../windows/tray';
import { broadcastToRenderer } from '../socket/client';
import { subscribeTurnFinalized } from '../socket/streaming/live-stream/completion-events';
import { assertCurrent, createBriefAnswers, deliverAnswer } from './answer';
import { type GatheredRow, gatherBrief } from './gather';
import { createLook } from './look';
import { createLooseEnds } from './loose-ends';
import { noteAgentWorktrees } from './loose-ends/agent-worktrees';
import { noteSeen } from './read-points';
import { askForRoute } from './route';
import { readPlainWords, savePlainWords, storeRows } from './store';
import { createLineWriter } from './summarise';

type RowReply = { rowKey: string; reply: BriefReplyKey | null };

type RouteInput = { text: string; openKey: string; rowKeys: string[] };

type BriefHost = {
  isVisible: () => boolean;
  /** What the panel shows may have changed. */
  changed: () => void;
  /** Shows a system notification that opens the brief. */
  notify: (title: string, body: string) => void;
};

/** What the panel shows, and the answers and pictures it sends. */
export function createBriefService({ isVisible, changed, notify }: BriefHost) {
  const writer = createLineWriter(changed);
  const looseEnds = createLooseEnds(changed);
  /** With the panel hidden, nothing else would say that an answer never left. */
  function notSent(chat: string, reason: string): void {
    if (!isVisible()) notify(`Not sent to ${chat}`, reason);
  }
  const answers = createBriefAnswers({
    check: assertCurrent,
    deliver: async (entry, text, requestId) => {
      await deliverAnswer(entry, text, requestId, showFrinkAt);
      const { subChatId, reply } = entry.row;
      // Answering a reply shows it was read, but says nothing about what came after it.
      if (subChatId && reply) noteSeen(subChatId, reply.messageId);
    },
    changed,
    notSent,
  });
  /** Every row shown since launch, so an answer acts on the row the person read. */
  const shown = new Map<string, GatheredRow>();

  return {
    /** Pictures of the screen, and sending them to chats. */
    look: createLook({ changed, notSent }),
    /** Starts looking for unfinished work, so it is ready before the brief opens. */
    startLooseEnds(): void {
      subscribeTurnFinalized(noteAgentWorktrees);
      looseEnds.start();
    },
    async readBrief(includeOlder: boolean): Promise<Brief> {
      const { brief, needs, older } = await gatherBrief(includeOlder);
      const rows = [...needs, ...older];
      // A chat still at work, or due to carry on after its usage limit, left nothing behind.
      const working = brief.working.map(({ target }) =>
        target && 'chatId' in target ? target.chatId : null,
      );
      const unfinished = looseEnds.read(
        new Set([...rows.map(({ row }) => row.chatId), ...working]),
      );
      const leftBehind = new Set(unfinished.map(({ row }) => row.chatId));
      for (const entry of [...rows, ...unfinished]) shown.set(entry.row.key, entry);
      writer.start(rows);
      return {
        ...brief,
        finished: brief.finished.filter(
          ({ target }) => !target || !('chatId' in target) || !leftBehind.has(target.chatId),
        ),
        unfinished: unfinished.map(({ row }) => row),
        needs: needs.map(({ row }) => row),
        older: older.map(({ row }) => row),
        writing: writer.isWriting(),
      };
    },
    answerRow: (input: RowReply & { text: string }): Promise<BriefAnswer> =>
      answers.answer(shown.get(input.rowKey), input),
    undoAnswer: answers.undo,
    listAnswers: answers.list,
    /** Works out which waiting rows a typed message answers. Null when that cannot be told. */
    async routeAnswer({ text, openKey, rowKeys }: RouteInput): Promise<BriefRoute | null> {
      const rows = rowKeys.flatMap((key) => shown.get(key)?.row ?? []);
      const route = await askForRoute(text, openKey, rows);
      // Nothing leaves unseen: with the panel closed meanwhile, the person is asked first.
      return route && { ...route, sure: route.sure && isVisible() };
    },
    /** "Not needed": hides the row until its chat says something new, or its unfinished work changes. */
    dismissRow({ rowKey, reply }: RowReply): void {
      if (looseEnds.dismiss(rowKey)) return;
      const subChatId = shown.get(rowKey)?.row.subChatId;
      if (subChatId && reply) storeRows([{ subChatId, textHash: reply.textHash, dismissed: true }]);
    },
  };
}

function notify(title: string, body: string): void {
  const notification = new Notification({ title, body });
  notification.on('click', showBrief);
  notification.show();
}

export const {
  answerRow,
  dismissRow,
  listAnswers,
  look,
  readBrief,
  routeAnswer,
  startLooseEnds,
  undoAnswer,
} = createBriefService({
  isVisible: isBriefVisible,
  changed: () => broadcastToRenderer(BRIEF_CHANGED, {}),
  notify,
});

export function readBriefSettings(): BriefSettings {
  const open = getBriefShortcut('open');
  const lookAt = getBriefShortcut('look');
  return {
    shortcut: open.shortcut,
    shortcutTaken: open.taken,
    lookShortcut: lookAt.shortcut,
    lookShortcutTaken: lookAt.taken,
    plainWords: readPlainWords(),
  };
}

export function saveBriefSettings(
  change: Partial<Pick<BriefSettings, 'shortcut' | 'lookShortcut' | 'plainWords'>>,
): BriefSettings {
  if (change.shortcut !== undefined) saveBriefShortcut('open', change.shortcut);
  if (change.lookShortcut !== undefined) saveBriefShortcut('look', change.lookShortcut);
  if (change.plainWords !== undefined) savePlainWords(change.plainWords);
  return readBriefSettings();
}
