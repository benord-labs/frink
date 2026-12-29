import { expect, test, type Page } from '@playwright/test';
import type { MobileChatDetail } from '@frink/shared/types/remote/mobile';
import { openApp } from './fixtures/app';
import { changeChat, conversation, openChat } from './fixtures/chat';
import { overviewFixture } from './fixtures/data';

const subtitle = (page: Page) => page.getByTestId('chat-subtitle');
const own = { chatId: 'chat-1', subChatId: 'sub-1' };
const { questions, permissions } = overviewFixture();

test('the header times a turn it saw start, in the desktop’s words', async ({ page }) => {
  const state = await openApp(page, { data: { chat: conversation() } });
  await openChat(page);
  await expect(subtitle(page)).toHaveText('frink');
  changeChat(state, conversation({}, 'running'));
  await expect(subtitle(page)).toHaveText(/^frink·Working/);
  await page.clock.fastForward(72_000);
  await expect(subtitle(page)).toHaveText(/^frink·Working for 1m 1\ds$/);
});

test('a turn that began before the chat was opened gets no time', async ({ page }) => {
  await openApp(page, { data: { chat: conversation({}, 'running') } });
  await openChat(page);
  await page.clock.fastForward(5_000);
  await expect(subtitle(page)).toHaveText('frink·Working…');
});

const asks: [string, Partial<MobileChatDetail>][] = [
  ['question', { questions: [{ ...questions[0], ...own }] }],
  ['permission', { permissions: [{ ...permissions[0], ...own }] }],
];
for (const [what, ask] of asks)
  test(`an open ${what} says the chat waits, though its turn runs`, async ({ page }) => {
    const state = await openApp(page, { data: { chat: conversation(ask, 'running') } });
    await openChat(page);
    await expect(subtitle(page)).toHaveText('frink·Waiting for you');
    await page.screenshot({ path: `test-results/chat-header-${what}-dark.png` });
    changeChat(state, conversation({}, 'running'));
    await expect(subtitle(page)).toHaveText(/^frink·Working/);
  });
