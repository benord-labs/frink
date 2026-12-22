import { Notification } from 'electron';
import {
  BRIEF_CHANGED,
  type Brief,
  type BriefAnswer,
  type BriefReplyKey,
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
import { assertCurrent, createBriefAnswers, deliverAnswer } from './answer';
import { type GatheredRow, gatherBrief } from './gather';
import { readPlainWords, savePlainWords, storeRows } from './store';
import { createLineWriter } from './summarise';

type RowReply = { rowKey: string; reply: BriefReplyKey | null };

type BriefHost = {
  isVisible: () => boolean;
  /** What the panel shows may have changed. */
  changed: () => void;
  /** Shows a system notification that opens the brief. */
  notify: (title: string, body: string) => void;
};

/** What the panel shows and the answers it sends. */
export function createBriefService({ isVisible, changed, notify }: BriefHost) {
  const writer = createLineWriter(changed);
  const answers = createBriefAnswers({
    check: assertCurrent,
    deliver: (entry, text, requestId) => deliverAnswer(entry, text, requestId, showFrinkAt),
    changed,
    // With the panel hidden, nothing else would say that an answer never left.
    notSent: (chat, reason) => {
      if (!isVisible()) notify(`Not sent to ${chat}`, reason);
    },
  });
  /** Every row shown since launch, so an answer acts on the row the person read. */
  const shown = new Map<string, GatheredRow>();

  return {
    async readBrief(includeOlder: boolean): Promise<Brief> {
      const { brief, needs, older } = await gatherBrief(includeOlder);
      const rows = [...needs, ...older];
      for (const entry of rows) shown.set(entry.row.key, entry);
      writer.start(rows);
      return {
        ...brief,
        needs: needs.map(({ row }) => row),
        older: older.map(({ row }) => row),
        writing: writer.isWriting(),
      };
    },
    answerRow: (input: RowReply & { text: string }): Promise<BriefAnswer> =>
      answers.answer(shown.get(input.rowKey), input),
    undoAnswer: answers.undo,
    listAnswers: answers.list,
    /** "Not needed": hides the row until its chat says something new. */
    dismissRow({ rowKey, reply }: RowReply): void {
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

export const { answerRow, dismissRow, listAnswers, readBrief, undoAnswer } = createBriefService({
  isVisible: isBriefVisible,
  changed: () => broadcastToRenderer(BRIEF_CHANGED, {}),
  notify,
});

export function readBriefSettings(): BriefSettings {
  const { shortcut, taken } = getBriefShortcut();
  return { shortcut, shortcutTaken: taken, plainWords: readPlainWords() };
}

export function saveBriefSettings(
  change: Partial<Pick<BriefSettings, 'shortcut' | 'plainWords'>>,
): BriefSettings {
  if (change.shortcut !== undefined) saveBriefShortcut(change.shortcut);
  if (change.plainWords !== undefined) savePlainWords(change.plainWords);
  return readBriefSettings();
}
