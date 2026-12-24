import { randomUUID } from 'node:crypto';
import { and, inArray, isNull } from 'drizzle-orm';
import log from 'electron-log';
import type { Recap, RecapLine } from '../../../../shared/types/brief/recap';
import { answersOneShots } from '../../claude/one-shot';
import { getDatabase } from '../../db';
import { getPreference, setPreference } from '../../db/repos/composer-settings';
import { chats } from '../../db/schema';
import { captureContained } from '../../sentry';
import { claudeLoginOf, type Gathered, type Tab } from '../gather';
import { readCatchUp, readLeftOut, readPlainWords } from '../store';
import { isPast, movePoints, pointOf, type ReadPoints, readPoints } from '../read-points';
import { readUnread } from './unread';
import { ownLine, type RecapChat, writeRecap } from './write';

const RECAP_KEY = 'brief.recap';
/** Once seen, a recap stays this long before the brief is its usual self again. */
const SHOWN_MS = 30 * 60_000;
/** Asking again brings the last recap back until it is this old. */
const KEPT_MS = 24 * 3_600_000;

const NOT_WRITTEN = new Map<string, RecapLine[]>();

type SavedRecap = Omit<Recap, 'writing'> & {
  /** How far into each tab it goes, so seeing the recap counts as reading that far. */
  covers: ReadPoints;
  madeAt: number;
  shownAt: number | null;
};

type RecapHost = {
  gather: () => Promise<Pick<Gathered, 'needs' | 'done'>>;
  isVisible: () => boolean;
  changed: () => void;
  notify: (title: string, body: string) => void;
  write?: typeof writeRecap;
  now?: () => number;
};

const readSaved = () => getPreference<SavedRecap>(getDatabase(), RECAP_KEY) ?? null;
const save = (recap: SavedRecap) => setPreference(getDatabase(), RECAP_KEY, recap);

function toChat(tab: Tab, points: ReadPoints): RecapChat {
  return {
    chatId: tab.chatId,
    subChatId: tab.id,
    name: tab.chat,
    accountId: claudeLoginOf(tab),
    replies: readUnread(getDatabase(), tab.id, points[tab.id]),
    messageId: tab.reply.messageId,
  };
}

/** False for a Claude chat whose login was deleted: its words must not reach a different one. */
const canSend = ({ provider, accountId }: Tab) => accountId !== null || !answersOneShots(provider);

/** Only chats that are still open and not left out of catch-ups. */
function keepOpen(lines: RecapLine[]): RecapLine[] {
  const ids = lines.flatMap(({ target }) => ('chatId' in target ? [target.chatId] : []));
  const open = getDatabase()
    .select({ id: chats.id })
    .from(chats)
    .where(and(inArray(chats.id, ids), isNull(chats.archivedAt)))
    .all();
  const leftOut = readLeftOut();
  const kept = new Set(open.map(({ id }) => id).filter((id) => !leftOut.includes(id)));
  return lines.filter(({ target }) => 'chatId' in target && kept.has(target.chatId));
}

/** What to say on the way back: null when nothing happened. */
function backText(finished: number, needs: Gathered['needs'], awayFrom: number): string | null {
  if (finished === 0 && !needs.some(({ row }) => row.since > awayFrom)) return null;
  const chatsText = (count: number) => (count === 1 ? '1 chat' : `${count} chats`);
  if (finished === 0)
    return `${chatsText(needs.length)} ${needs.length === 1 ? 'needs' : 'need'} you.`;
  const waiting = needs.length && `${needs.length} ${needs.length === 1 ? 'needs' : 'need'} you.`;
  return [`${chatsText(finished)} finished.`, waiting].filter(Boolean).join(' ');
}

/** Tells the person how each chat they have not read turned out, when they come back or ask. */
export function createRecaps(host: RecapHost) {
  const { gather, isVisible, changed, notify, write = writeRecap, now = Date.now } = host;
  /** Being written. In memory only, so quitting part way marks nothing as read. */
  let draft: SavedRecap | null = null;
  let running: Promise<Recap | null> | null = null;

  /** The recap to show now, or null once it has been seen for a while. */
  function read(): Recap | null {
    const recap = draft ?? readSaved();
    if (!recap || (recap.shownAt !== null && now() - recap.shownAt >= SHOWN_MS)) return null;
    const { id, awayFrom } = recap;
    const lines = keepOpen(recap.lines);
    return lines.length > 0 ? { id, awayFrom, lines, writing: recap === draft } : null;
  }

  /** Says whether the last recap already tells how a tab turned out. */
  function told(): (tab: Tab) => boolean {
    const covers = (draft ?? readSaved())?.covers ?? {};
    return ({ id, reply }) => id in covers && !isPast(covers[id], pointOf(id, reply));
  }

  function bringBack(): Recap | null {
    const last = readSaved();
    if (!last || now() - last.madeAt >= KEPT_MS) return null;
    save({ ...last, shownAt: null });
    changed();
    return read();
  }

  async function make(awayFrom: number | null, points: ReadPoints): Promise<Recap | null> {
    const { needs, done } = await gather();
    const leftOut = readLeftOut();
    const unread = done.filter(
      ({ id, chatId, reply }) =>
        !leftOut.includes(chatId) && isPast(points[id], pointOf(id, reply)),
    );
    const isTold = told();
    const isNew = (tab: Tab) => awayFrom === null || (tab.at > awayFrom && !isTold(tab));
    const fresh = unread.filter(isNew);
    const news = awayFrom === null ? null : backText(fresh.length, needs, awayFrom);
    if (news && !isVisible()) notify('While you were away', news);
    // What was already waiting to be read when they left is never news by itself.
    if (fresh.length === 0) return awayFrom === null ? bringBack() : null;

    const recapChats = unread.map((tab) => toChat(tab, points));
    draft = {
      id: randomUUID(),
      awayFrom: fresh.length === unread.length ? awayFrom : null,
      lines: recapChats.flatMap(ownLine),
      covers: Object.fromEntries(unread.map(({ id, reply }) => [id, pointOf(id, reply)])),
      madeAt: now(),
      shownAt: null,
    };
    changed();
    const sent = recapChats.filter((_, index) => canSend(unread[index]));
    const written = readPlainWords() ? await write(sent) : NOT_WRITTEN;
    const lines = recapChats.flatMap((chat) => written.get(chat.subChatId) ?? ownLine(chat));
    save({ ...draft, lines });
    draft = null;
    changed();
    return read();
  }

  /** One at a time: asking during a run joins it. */
  function run(awayFrom: number | null, points: ReadPoints): Promise<Recap | null> {
    running ??= make(awayFrom, points).finally(() => {
      const isUnfinished = draft !== null;
      draft = null;
      running = null;
      if (isUnfinished) changed();
    });
    return running;
  }

  return {
    /** The person is back. Read points are copied now, before anything they do can move them. */
    onReturn(awayFrom: number): void {
      if (!readCatchUp()) return;
      run(awayFrom, readPoints()).catch((error) => {
        log.warn('[brief] no recap on return', error);
        captureContained(error, { surface: 'brief-recap' });
      });
    },
    /** A finished recap of everything unread, or the last one again. Null when nothing is new. A run
     * that found no news since the person left says nothing of older chats, so this looks again. */
    catchUp: async () => (await running?.catch(() => null)) ?? run(null, readPoints()),
    read,
    told,
    /** The person has seen this recap finished, so the chats it still shows count as read. */
    noteSeen(id: string): void {
      const recap = readSaved();
      if (recap?.id !== id || recap.shownAt !== null) return;
      save({ ...recap, shownAt: now() });
      const tabs = keepOpen(recap.lines).map(
        ({ target }) => 'subChatId' in target && target.subChatId,
      );
      movePoints(
        Object.fromEntries(Object.entries(recap.covers).filter(([id]) => tabs.includes(id))),
      );
    },
  };
}
