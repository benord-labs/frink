import type { BriefRow, LookTarget, LookTo } from '../../../../shared/types/brief';
import { getDatabase } from '../../db';
import { getChatById } from '../../db/repos/chats';
import { getAiAccountType, getNewChatAccountId } from '../../db/repos/project-ai-accounts';
import { getProjectById, listProjectsByRecentActivity } from '../../db/repos/projects';
import { resolveMobileAttachments, storeMobileAttachment } from '../../mobile/domain/attachments';
import { createMobileChat, sendMobileMessage, subChatActivity } from '../../mobile/domain/chat';
import { MobileApiError } from '../../mobile/domain/errors';
import { assertLogin } from '../answer';
import { listOpenTabs, RUN_TIME } from '../gather';
import type { Picture } from './pictures';

/** A picture on its way to one chat. */
export type LookEntry = {
  row: Pick<BriefRow, 'chat'> & { reply: null };
  to: LookTo;
  picture: Picture;
};

type Chat = { chatId: string; subChatId: string };

const MAX_CHATS = 12;
const MAX_PROJECTS = 5;

/** Chats made for a message that then could not be sent, so another try does not make a second. */
const unused = new Map<string, Chat>();

const newChatIn = (project: string) => `New chat in ${project}`;

/** The chats used most recently, the picked one first, then a new chat in each recent project. */
export async function listLookTargets(picked: string | null): Promise<LookTarget[]> {
  const db = getDatabase();
  const tabs = listOpenTabs(db);
  const wanted = [
    ...tabs.filter(({ id }) => id === picked),
    // Nobody types in a scheduled run's chat, and they would crowd out the ones people use.
    ...tabs.filter(({ chat }) => !RUN_TIME.test(chat)),
  ];
  const byChat = new Map<string, LookTarget>();
  for (const { id, chatId, chat, project, provider } of wanted) {
    if (byChat.size === MAX_CHATS) break;
    if (byChat.has(chatId)) continue;
    const name = project ? `${chat} · ${project}` : chat;
    byChat.set(chatId, { to: { chatId, subChatId: id }, name, provider });
  }
  const projects = (await listProjectsByRecentActivity(db)).slice(0, MAX_PROJECTS);
  const newChats = projects.map(async ({ id, name }): Promise<LookTarget> => {
    const login = await getNewChatAccountId(db, id);
    const provider = login && (await getAiAccountType(db, login));
    return { to: { projectId: id }, name: newChatIn(name), provider };
  });
  return [...byChat.values(), ...(await Promise.all(newChats))];
}

export async function nameOfTarget(to: LookTo): Promise<string> {
  const db = getDatabase();
  if ('chatId' in to) return (await getChatById(db, to.chatId))?.name || 'Untitled chat';
  return newChatIn((await getProjectById(db, to.projectId))?.name ?? 'a removed project');
}

/** Throws when the chat cannot take a message now. */
export async function assertCanTake({ to }: LookEntry): Promise<void> {
  if ('chatId' in to) {
    if (subChatActivity(to.subChatId) === 'running')
      throw new MobileApiError(409, 'This chat is still working. Wait for it, or choose another.');
    return assertLogin(to.chatId);
  }
  return assertCanStart(to.projectId);
}

/** Throws when a new chat in the project would have no login to run on. */
export async function assertCanStart(projectId: string): Promise<void> {
  if (!(await getNewChatAccountId(getDatabase(), projectId)))
    throw new MobileApiError(409, 'Connect an AI account in Frink first.');
}

async function sendToChat(chat: Chat, picture: Picture, text: string, requestId: string) {
  const { id } = await storeMobileAttachment({
    ...chat,
    name: 'Screen.jpg',
    mimeType: 'image/jpeg',
    bytes: picture.jpeg,
  });
  const confirm = () => assertLogin(chat.chatId);
  try {
    await sendMobileMessage({ ...chat, requestId, text, attachments: [id] }, { confirm });
  } catch (error) {
    // Nothing of the screen stays on disk for a message that never left.
    const stored = await resolveMobileAttachments([id], chat).catch(() => null);
    await stored?.release();
    throw error;
  }
}

/** Sends the picture and the words the way the phone does, making a new chat only now. */
export async function deliverLook(
  { to, picture }: LookEntry,
  text: string,
  requestId: string,
): Promise<void> {
  if ('chatId' in to) return sendToChat(to, picture, text, requestId);
  await inNewChat(to.projectId, (chat) => sendToChat(chat, picture, text, requestId));
}

/** Makes a chat and sends its first message. */
export async function inNewChat(
  projectId: string,
  send: (chat: Chat) => Promise<void>,
): Promise<void> {
  const made = unused.get(projectId);
  const chat = made ?? (await createMobileChat({ type: 'createChat', projectId }));
  unused.delete(projectId);
  try {
    await send(chat);
  } catch (error) {
    // Kept for one more try only: the chat itself may be what is wrong.
    if (!made) unused.set(projectId, chat);
    throw error;
  }
}
