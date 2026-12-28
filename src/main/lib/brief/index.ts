import { Notification, powerMonitor } from 'electron';
import {
  BRIEF_CHANGED,
  type Brief,
  type BriefAnswer,
  type BriefReplyKey,
  type BriefRoute,
  type BriefRow,
  type BriefSettings,
} from '../../../shared/types/brief';
import {
  getBriefShortcut,
  isBriefVisible,
  saveBriefShortcut,
  showBrief,
} from '../../windows/brief';
import { showFrinkAt } from '../../windows/tray';
import { dismissBotRow } from '../bot';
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
  /** Shows a system notification that opens the brief. */
  notify: (title: string, body: string) => void;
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
    if (!isVisible()) notify(`Not sent to ${chat}`, reason);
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

/** Held on to, because a notification nothing refers to can lose its click. */
let notification: Notification | null = null;

function notify(title: string, body: string): void {
  notification = new Notification({ title, body });
  notification.on('click', showBrief);
  notification.show();
}

export const {
  answerRow,
  catchUp,
  dismissRow,
  listAnswers,
  look,
  noteRecapSeen,
  noteSeenHere,
  readBrief,
  readNeeds,
  routeAnswer,
  startCatchUps,
  startLooseEnds,
  undoAnswer,
} = createBriefService({
  isVisible: isBriefVisible,
  changed: () => broadcastToRenderer(BRIEF_CHANGED, {}),
  notify,
  power: {
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    state: () => powerMonitor.getSystemIdleState(1),
  },
});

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
