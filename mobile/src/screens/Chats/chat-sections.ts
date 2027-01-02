import { GENERAL_CHATS } from '@frink/shared/lib/chat-status';
import type { MobileChatSummary, MobileProject } from '@frink/shared/types/remote/mobile';

export type ChatSection = {
  key: string;
  title: string;
  projectId: string | null;
  data: MobileChatSummary[];
};

/** Every project from A to Z, also one without a chat, then the chats that have none. Chats keep the
 * server's newest-first order. */
export function chatSections(
  chats: MobileChatSummary[],
  projects: Pick<MobileProject, 'id' | 'name'>[] = [],
): ChatSection[] {
  const sections = new Map<string | null, ChatSection>();
  const sectionOf = (projectId: string | null, title: string) => {
    const known = sections.get(projectId);
    if (known) return known;
    const section: ChatSection = { key: JSON.stringify(projectId), title, projectId, data: [] };
    sections.set(projectId, section);
    return section;
  };
  for (const { id, name } of projects) sectionOf(id, name);
  for (const chat of chats)
    sectionOf(chat.projectId, chat.projectName ?? GENERAL_CHATS).data.push(chat);
  return [...sections.values()].sort(
    (a, b) =>
      Number(a.projectId === null) - Number(b.projectId === null) || a.title.localeCompare(b.title),
  );
}

/** History follows each chat's last activity, grouped by the phone's local calendar day. */
export function recentSections(chats: MobileChatSummary[], now = new Date()): ChatSection[] {
  const today = now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const sections = new Map<string, ChatSection>();
  const ordered = [...chats].sort(
    (a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt),
  );
  for (const chat of ordered) {
    const date = new Date(chat.lastActiveAt);
    const key = date.toDateString();
    if (!sections.has(key)) {
      const title =
        key === today
          ? 'Today'
          : key === yesterday.toDateString()
            ? 'Yesterday'
            : date.toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
                year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
              });
      sections.set(key, { key, title, projectId: null, data: [] });
    }
    sections.get(key)!.data.push(chat);
  }
  return [...sections.values()];
}

/** Whether a name has what is searched for in it; without a search every name does. */
export function nameMatcher(search: string): (name: string) => boolean {
  const wanted = search.trim().toLowerCase();
  return (name) => name.toLowerCase().includes(wanted);
}

type ListView = {
  byProject: boolean;
  /** The bot's chat, which has a row of its own above the list. */
  botChatId: string | null | undefined;
  projects: Pick<MobileProject, 'id' | 'name'>[] | undefined;
  search: string;
  /** How much a chat waits for the person, 0 when it does not. */
  waits: (chat: MobileChatSummary) => number;
};

/** The section of the chats that wait for the person. */
export const WAITING_KEY = 'waiting';
const WAITING_SHOWN = 5;

/** How many waiting chats show at first, so that they never push the day's own chats far down. One
 * more than that shows too, as its row takes no more room than a button for it. */
export const shownAtFirst = (count: number) => (count > WAITING_SHOWN + 1 ? WAITING_SHOWN : count);

/** The list as it is shown. The chats are the computer's answer to the search; the projects are all
 * there are, and wait for the chats, which say whether one is empty. */
export function listSections(
  chats: MobileChatSummary[] | undefined,
  { byProject, botChatId, projects, search, waits }: ListView,
): ChatSection[] {
  const items = (chats ?? []).filter(({ id }) => id !== botChatId);
  if (!byProject) {
    const waiting = items.filter(waits).sort((a, b) => waits(b) - waits(a));
    const rest = recentSections(items.filter((chat) => !waits(chat)));
    if (!waiting.length) return rest;
    return [
      { key: WAITING_KEY, title: 'Waiting for you', projectId: null, data: waiting },
      ...rest,
    ];
  }
  const matches = nameMatcher(search);
  return chatSections(items, chats && projects?.filter(({ name }) => matches(name)));
}
