import type { TrayLive } from '../../../windows/tray/model';
import { clip } from '../asks';
import type { GatheredRow, OpenTab } from '../gather';
import type { TalkChats } from './chats';
import type { TurnEvent } from './turn';

/** The most of a chat's question that is read out. */
const ASKED_CHARS = 200;
const LOOK_MS = 2_000;
/** A chat can publish a reply and carry straight on, so it has to stay quiet for two looks. */
const QUIET_LOOKS = 2;

export type News = {
  subChatId: string;
  kind: 'finished' | 'failed' | 'question' | 'permission';
};

export type NewsSources = {
  onCompletion: (listener: (event: { subChatId: string }) => void) => () => void;
  live: () => Pick<TrayLive, 'permissions' | 'questions' | 'working'>;
  isBusy: (subChatId: string) => boolean;
  /** The chat's last response ended with an error. */
  hasFailed: (subChatId: string) => boolean;
  /** Why the chat is stopped and what Frink does next, when it waits to be carried on. */
  waitOf: (subChatId: string) => Promise<string | null>;
};

/** Reports what chats do while Talk is open. What already waited when it opened is not news. */
export function watchNews(sources: NewsSources, onNews: (news: News) => void): () => void {
  /** Chats that may have finished, by how many looks they have been quiet for. */
  const finishing = new Map<string, number>();
  const waitsNow = () => {
    const { permissions, questions } = sources.live();
    return new Map<string, News>([
      ...permissions.map(({ subChatId, requestId }): [string, News] => [
        `permission:${requestId}`,
        { subChatId, kind: 'permission' },
      ]),
      ...questions.map(({ subChatId }): [string, News] => [
        `question:${subChatId}`,
        { subChatId, kind: 'question' },
      ]),
    ]);
  };
  /** A chat may have carried on, and failed, since it was heard to finish. */
  const endOf = (subChatId: string): News => ({
    subChatId,
    kind: sources.hasFailed(subChatId) ? 'failed' : 'finished',
  });
  const workingNow = () => new Set(sources.live().working.map(({ subChatId }) => subChatId));
  let waits = waitsNow();
  let working = workingNow();

  function look(): void {
    const [nextWaits, nextWorking] = [waitsNow(), workingNow()];
    for (const [key, news] of nextWaits) if (!waits.has(key)) onNews(news);
    for (const subChatId of working) {
      if (nextWorking.has(subChatId) || finishing.has(subChatId)) continue;
      if (sources.hasFailed(subChatId)) onNews({ subChatId, kind: 'failed' });
    }
    for (const [subChatId, looks] of finishing) {
      const quiet = sources.isBusy(subChatId) ? 0 : looks + 1;
      finishing.set(subChatId, quiet);
      if (quiet < QUIET_LOOKS) continue;
      finishing.delete(subChatId);
      onNews(endOf(subChatId));
    }
    [waits, working] = [nextWaits, nextWorking];
  }

  const unsubscribe = sources.onCompletion(({ subChatId }) => void finishing.set(subChatId, 0));
  const timer = setInterval(look, LOOK_MS);
  return () => {
    unsubscribe();
    clearInterval(timer);
  };
}

/** News with the names a person knows. `asks`: what the chat now waits for. `waits`: for a usage
 * limit or a restart, not for the person. */
export type NamedNews = {
  name: string;
  kind: 'finished' | 'failed' | 'waits' | 'permission' | 'plan' | 'questions' | 'asks';
  asks: string;
};

const LIST = new Intl.ListFormat('en-GB');

function aboutOne({ name, kind, asks }: NamedNews): string {
  switch (kind) {
    case 'waits':
      return `${name}: ${asks}`;
    case 'finished':
      return `${name} finished.`;
    case 'failed':
      return `${name} stopped with an error.`;
    case 'permission':
      return `${name} wants permission to do something. Say open it to look.`;
    case 'plan':
      return `${name} has a plan for you to read. Say open it to look.`;
    case 'questions':
      return `${name} has several questions for you. Say open it to look.`;
    case 'asks':
      return `${name} needs you: ${asks}`;
  }
}

function aboutMany({ kind, asks }: NamedNews, names: string[]): string {
  const count = `${names.length} chats`;
  const list = LIST.format(names);
  if (kind === 'waits') return `${list}: ${asks}`;
  if (kind === 'finished') return `${count} finished: ${list}.`;
  if (kind === 'failed') return `${count} stopped with an error: ${list}.`;
  return `${count} need you: ${list}.`;
}

/** The news as Frink says it, two of a kind in one sentence. */
export function newsLine(news: NamedNews[]): string {
  const groups = new Map<string, NamedNews[]>();
  for (const item of news) {
    const own = item.kind === 'waits' ? item.asks : item.kind;
    const group = ['finished', 'failed', 'waits'].includes(item.kind) ? own : 'needs';
    groups.set(group, [...(groups.get(group) ?? []), item]);
  }
  return [...groups.values()]
    .map((items) =>
      items.length === 1
        ? aboutOne(items[0])
        : aboutMany(
            items[0],
            items.map(({ name }) => name),
          ),
    )
    .join(' ');
}

type Teller = {
  rowOfTab: (tab: OpenTab) => Promise<GatheredRow | null>;
  waitOf: NewsSources['waitOf'];
  /** Nobody is speaking, and nothing is being answered. */
  isQuiet: () => boolean;
  /** The chat still waits for an answer. */
  isAsking: (subChatId: string) => boolean;
  chats: TalkChats;
  dispatch: (event: TurnEvent) => void;
  /** What Claude should know was said. */
  onTold: (line: string) => void;
};

/** What Frink brings up by itself, once nobody is speaking. Claude has no part in it. */
export function createTeller(deps: Teller) {
  const { chats, rowOfTab, waitOf, isQuiet, isAsking, dispatch, onTold } = deps;
  let news: News[] = [];
  let lines: string[] = [];

  async function nameNews({ subChatId, kind }: News): Promise<NamedNews | null> {
    const chat = chats.ofTab(subChatId);
    if (!chat?.tab) return null;
    const { name } = chat;
    const wait = kind === 'failed' || kind === 'finished' ? await waitOf(subChatId) : null;
    if (wait) return { name, kind: 'waits', asks: wait };
    if (kind === 'failed' || kind === 'permission') return { name, kind, asks: '' };
    const row = (await rowOfTab(chat.tab))?.row;
    if (row?.kind === 'plan') return { name, kind: 'plan', asks: '' };
    if (row) return { name, kind: 'asks', asks: clip(row.title, ASKED_CHARS) };
    if (kind === 'finished') return { name, kind, asks: '' };
    // Several questions at once are no one row, and can only be answered in Frink.
    return isAsking(subChatId) ? { name, kind: 'questions', asks: '' } : null;
  }

  return {
    add(item: News): void {
      news.push(item);
      dispatch({ kind: 'news' });
    },
    addLine(line: string): void {
      lines.push(line);
      dispatch({ kind: 'news' });
    },
    async tell(): Promise<void> {
      const [items, own] = [news, lines];
      news = [];
      lines = [];
      const named = await Promise.all(items.map(nameNews)).catch(() => []);
      await chats.refresh().catch(() => undefined);
      // They began to speak meanwhile, so it waits until they have been answered.
      if (!isQuiet()) {
        news.unshift(...items);
        lines.unshift(...own);
        return dispatch({ kind: 'news' });
      }
      const told = newsLine(named.flatMap((item) => item ?? []));
      const line = [...own, told].filter(Boolean).join(' ');
      if (told) onTold(told);
      if (line) dispatch({ kind: 'line', text: line });
    },
  };
}
