import { expect, test, type Page } from '@playwright/test';
import type { MobileChatDetail } from '@frink/shared/types/remote/mobile';
import type { MobileAgent, MobileToolPart } from '@frink/shared/types/remote/mobile-agent';
import { openApp, type AppState } from './fixtures/app';
import { MESSAGES, botChat, openWithBot } from './fixtures/bot';
import { changeChat, conversation, messageBox, openChat, requestsOf } from './fixtures/chat';
import { openHistory } from './fixtures/navigation';
import { lampPicture, own, pictureChip, reply } from './fixtures/pictures';

const LAMP: MobileAgent = {
  chatId: 'chat-lamp',
  subChatId: 'sub-lamp',
  title: 'Clean lamp photo',
  provider: 'Codex',
  state: 'working',
};
const words = (text: string) => ({ type: 'text' as const, text });
const ask = (agent: Partial<MobileAgent> = {}): MobileToolPart => ({
  type: 'tool',
  id: `ask-${agent.isNews ?? false}`,
  name: 'mcp__frink__ask_agent',
  state: 'completed',
  agent: { ...LAMP, ...agent },
});
const read: MobileToolPart = { type: 'tool', id: 'read', name: 'Read', state: 'completed' };

const parent = (agent?: Partial<MobileAgent>, ...news: MobileChatDetail['messages']) =>
  conversation({
    messages: [
      own('u1', 'Tidy the lamp photo for Stockroom'),
      reply('a1', read, ask(agent), words('Codex is on it.')),
      ...news,
    ],
  });
const FINISHED = reply('wake', ask({ state: 'done', isNews: true }));

const CHILD: MobileChatDetail = {
  ...conversation(),
  chat: { id: LAMP.chatId, name: LAMP.title, projectId: 'project-1' },
  subChatId: LAMP.subChatId,
  subChats: [{ id: LAMP.subChatId, name: 'Chat', activity: 'idle' }],
  messages: [
    own('task', 'Put the lamp on a plain table'),
    reply('made', pictureChip('Picture', 'drawn:ig_1:made'), words('Here is the clean one.')),
  ],
};
/** Answers for the sub-agent's own chat; everything else is as the test's `data` says. */
const child: AppState['respond'] = (input) => {
  if (input.type === 'chatPicture') return { image: lampPicture(800, 800) };
  if (input.type === 'chat' && input.id === LAMP.chatId) return CHILD;
  if (input.type === 'watchChat' && input.chatId === LAMP.chatId)
    return { sub: crypto.randomUUID(), detail: CHILD };
  return undefined;
};

const card = (page: Page) => page.getByTestId('agent-chat-lamp').filter({ visible: true });
const news = (page: Page) => page.getByTestId('agent-news-chat-lamp').filter({ visible: true });
const back = (page: Page) =>
  page.getByRole('link', { name: /back/i }).filter({ visible: true }).click();
const visibleText = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).filter({ visible: true });

test('a sub-agent opens from its row, with its picture, and Back returns', async ({ page }) => {
  const state = await openApp(page, { data: { chat: parent() }, respond: child });
  await openChat(page);
  await expect(card(page)).toHaveAccessibleName('Asked Codex: Clean lamp photo, Working');
  await expect(visibleText(page, 'Worked · 1 step')).toBeVisible();
  await page.screenshot({ path: 'test-results/sub-agent-row.png' });
  await card(page).click();
  await expect(visibleText(page, 'Here is the clean one.')).toBeVisible();
  const picture = page.getByRole('button', { name: 'Open the picture' }).filter({ visible: true });
  await expect(picture.locator('img')).toHaveCount(1);
  expect(requestsOf(state, 'chatPicture')).toEqual([
    {
      type: 'chatPicture',
      chatId: LAMP.chatId,
      subChatId: LAMP.subChatId,
      picture: 'drawn:ig_1:made',
    },
  ]);
  await page.screenshot({ path: 'test-results/sub-agent-chat.png' });
  // It is an ordinary chat, so it can be written to.
  await messageBox(page).filter({ visible: true }).fill('A darker wall, please');
  await page
    .getByRole('button', { name: 'Send message', exact: true })
    .filter({ visible: true })
    .click();
  await expect
    .poll(() => requestsOf(state, 'sendMessage')[0])
    .toMatchObject({ chatId: LAMP.chatId, subChatId: LAMP.subChatId });
  await back(page);
  await expect(visibleText(page, 'Codex is on it.')).toBeVisible();
  await expect(card(page)).toBeVisible();
});

test('its row follows it, and its end is one small line', async ({ page }) => {
  const state = await openApp(page, { data: { chat: parent() }, respond: child });
  await openChat(page);
  await expect(card(page)).toContainText('Working');
  changeChat(state, parent({ state: 'needs_permission' }));
  await expect(card(page)).toContainText('Needs you');
  changeChat(state, parent({ state: 'done' }, FINISHED));
  await expect(card(page)).toContainText('Done');
  await expect(news(page)).toHaveText('Codex finished: Clean lamp photo');
  await page.screenshot({ path: 'test-results/sub-agent-news.png' });
  await news(page).click();
  await expect(visibleText(page, 'Here is the clean one.')).toBeVisible();
});

test('the next launch opens the chat that asked, not the sub-agent', async ({ page }) => {
  await openApp(page, { data: { chat: parent() }, respond: child });
  await openChat(page);
  await card(page).click();
  await expect(visibleText(page, 'Here is the clean one.')).toBeVisible();
  await page.goto('/');
  await expect(visibleText(page, 'Codex is on it.')).toBeVisible();
});

test('the bot’s chat shows it too, and Back returns to the bot', async ({ page }) => {
  const chat = botChat([
    ...MESSAGES,
    reply('a3', read, ask({ state: 'done' }), words('Codex is on it.')),
    FINISHED,
  ]);
  await openWithBot(page, { chat, respond: child });
  await openHistory(page);
  await page.getByTestId('bot-row').click();
  await expect(card(page)).toHaveAccessibleName('Asked Codex: Clean lamp photo, Done');
  await expect(news(page)).toBeVisible();
  await expect(page.getByText(/^Worked/)).toHaveCount(0);
  await page.screenshot({ path: 'test-results/sub-agent-bot.png' });
  await card(page).click();
  await expect(visibleText(page, 'Here is the clean one.')).toBeVisible();
  await expect(page.getByTestId('bot-title').filter({ visible: true })).toHaveCount(0);
  await back(page);
  await expect(page.getByTestId('bot-title').filter({ visible: true })).toBeVisible();
  await expect(card(page)).toBeVisible();
});
