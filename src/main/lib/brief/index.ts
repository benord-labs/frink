import { powerMonitor } from 'electron';
import {
  BRIEF_CHANGED,
  type Brief,
  type BriefAnswer,
  type BriefReplyKey,
  type BriefRoute,
  type BriefRow,
  type BriefSettings,
} from '../../../shared/types/brief';
import type { ChatPeek } from '../../../shared/types/brief/peek';
import type { Notice } from '../../../shared/types/notice';
import {
  getBriefShortcut,
  isBriefVisible,
  saveBriefShortcut,
  showBrief,
} from '../../windows/brief';
import { notify } from '../../windows/notice';
import { showFrinkAt } from '../../windows/tray';
import { dismissBotRow } from '../bot';
import { homeHost } from '../bot/home/host';
import { getDatabase } from '../db';
import { createAwayWatch, type PowerState } from '../power/away';
import { broadcastToRenderer } from '../socket/client';
import { subscribeTurnFinalized } from '../socket/streaming/live-stream/completion-events';
import { assertCurrent, createBriefAnswers, deliverAnswer } from './answer';
import { type GatheredRow, gatherBrief, listOpenTabs, type Tab } from './gather';
import { createLook } from './look';
import { createLooseEnds } from './loose-ends';
import { noteAgentWorktrees } from './loose-ends/agent-worktrees';
import { createRecaps } from './recap';
import { peekTabs } from './peek';
import { noteSeen, startReadPoints } from './read-points';
import { askForRoute } from './route';
import {
  readCatchUp,
  readLeftOut,
  readPlainWords,
  saveCatchUp,
  saveLeftOut,
  savePlainWords,
  storeRows,
} from './store';
import { createLineWriter } from './summarise';

type RowReply = { rowKey: string; reply: BriefReplyKey | null };

type RouteInput = { text: string; openKey: string; rowKeys: string[] };

type BriefHost = {
  isVisible: () => boolean;
  /** What the panel shows may have changed. */
  changed: () => void;
  /** Shows a notification that opens the brief. */
  notify: (title: string, body: string, sound?: Notice['sound']) => void;
  power: PowerState;
};

/** What the panel shows, and the answers and pictures it sends. */
export function createBriefService({ isVisible, changed, notify, power }: BriefHost) {
  const writer = createLineWriter(changed);
  const looseEnds = createLooseEnds(changed);
  const recaps = createRecaps({
    gather: () => gatherBrief(false),
    isVisible,
    changed,
    notify,
  });
  const awayWatch = createAwayWatch(power, recaps.onReturn);
  /** With the panel hidden, nothing else would say that an answer never left. */
  function notSent(chat: string, reason: string): void {
    if (!isVisible()) notify(`Not sent to ${chat}`, reason, 'failed');
  }
  const answers = createBriefAnswers({
    check: assertCurrent,
    deliver: (entry, text, requestId) => deliverAnswer(entry, text, requestId, showFrinkAt),
    changed,
    notSent,
  });
  /** The finished tabs the brief lists: not those a recap tells, or that the person left out. */
  function listed(done: Tab[]): Tab[] {
    const leftOut = readLeftOut();
    const isTold = recaps.told();
    return done.filter((tab) => !leftOut.includes(tab.chatId) && !isTold(tab));
  }
  /** Work left behind by chats that neither wait, work nor carry on after their usage limit. */
  function unfinishedBeside(rows: GatheredRow[], working: Brief['working']): GatheredRow[] {
    const busy = working.map(({ target }) => (target && 'chatId' in target ? target.chatId : null));
    return looseEnds.read(new Set([...rows.map(({ row }) => row.chatId), ...busy]));
  }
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
    /** Follows what the person has read, and notices when they come back after a while. */
    startCatchUps(): void {
      startReadPoints(listOpenTabs(getDatabase()).map(({ id }) => id));
      awayWatch.start();
    },
    /** The person has just seen a tab's end in Frink. A return is noticed first, so the chat they
     * left in front of them still counts as unread. */
    noteSeenHere(subChatId: string, messageId: string): void {
      awayWatch.check(Date.now());
      noteSeen(subChatId, messageId);
    },
    /** Everything that finished unread, told chat by chat. Null when nothing is new. */
    catchUp: recaps.catchUp,
    noteRecapSeen: recaps.noteSeen,
    async readBrief(includeOlder: boolean): Promise<Brief> {
      const { brief, needs, older } = await gatherBrief(includeOlder, listed);
      const rows = [...needs, ...older];
      const unfinished = unfinishedBeside(rows, brief.working);
      const leftBehind = new Set(unfinished.map(({ row }) => row.chatId));
      for (const entry of [...rows, ...unfinished]) shown.set(entry.row.key, entry);
      writer.start(rows);
      return {
        ...brief,
        recap: recaps.read(),
        finished: brief.finished.filter(
          ({ target }) => !target || !('chatId' in target) || !leftBehind.has(target.chatId),
        ),
        unfinished: unfinished.map(({ row }) => row),
        needs: needs.map(({ row }) => row),
        older: older.map(({ row }) => row),
        writing: writer.isWriting(),
      };
    },
    /** What waits for the person, newest first. Unlike opening the brief, it never starts a model. */
    readNeeds: async (): Promise<BriefRow[]> =>
      (await gatherBrief(false)).needs.map(({ row }) => row),
    /** The same, then the unfinished work. It starts no model either. */
    async readWaiting(): Promise<BriefRow[]> {
      const { needs, older, brief } = await gatherBrief(false);
      const unfinished = unfinishedBeside([...needs, ...older], brief.working);
      return [...needs, ...unfinished].map(({ row }) => row);
    },
    /** The chats that links name, as they stand now. One that is gone is left out. */
    async peekChats(ids: string[]): Promise<ChatPeek[]> {
      const { peeks, rows } = await peekTabs(ids);
      for (const entry of rows) shown.set(entry.row.key, entry);
      return peeks;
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
      if (dismissBotRow(rowKey) || looseEnds.dismiss(rowKey)) return;
      const subChatId = shown.get(rowKey)?.row.subChatId;
      if (subChatId && reply) storeRows([{ subChatId, textHash: reply.textHash, dismissed: true }]);
    },
  };
}

const brief = createBriefService({
  isVisible: isBriefVisible,
  changed: () => broadcastToRenderer(BRIEF_CHANGED, {}),
  notify: (title, body, sound) => notify({ title, body }, showBrief, { sound }),
  power: {
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    state: () => powerMonitor.getSystemIdleState(1),
  },
});

export const {
  answerRow,
  catchUp,
  dismissRow,
  listAnswers,
  look,
  noteRecapSeen,
  noteSeenHere,
  peekChats,
  readBrief,
  readNeeds,
  routeAnswer,
  startCatchUps,
  startLooseEnds,
  undoAnswer,
} = brief;

export { readLeftOut };

export function setLeftOut(chatId: string, leftOut: boolean): void {
  saveLeftOut(chatId, leftOut);
  broadcastToRenderer(BRIEF_CHANGED, {});
}

export function readBriefSettings(): BriefSettings {
  const open = getBriefShortcut('open');
  const lookAt = getBriefShortcut('look');
  const talk = getBriefShortcut('talk');
  return {
    shortcut: open.shortcut,
    shortcutTaken: open.taken,
    lookShortcut: lookAt.shortcut,
    lookShortcutTaken: lookAt.taken,
    talkShortcut: talk.shortcut,
    talkShortcutTaken: talk.taken,
    plainWords: readPlainWords(),
    catchUp: readCatchUp(),
  };
}

export function saveBriefSettings(
  change: Partial<
    Pick<BriefSettings, 'shortcut' | 'lookShortcut' | 'talkShortcut' | 'plainWords' | 'catchUp'>
  >,
): BriefSettings {
  if (change.shortcut !== undefined) saveBriefShortcut('open', change.shortcut);
  if (change.lookShortcut !== undefined) saveBriefShortcut('look', change.lookShortcut);
  if (change.talkShortcut !== undefined) saveBriefShortcut('talk', change.talkShortcut);
  if (change.plainWords !== undefined) savePlainWords(change.plainWords);
  if (change.catchUp !== undefined) saveCatchUp(change.catchUp);
  return readBriefSettings();
}

homeHost.waitingInFrink = brief.readWaiting;
