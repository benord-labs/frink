import { expect, test, type Page } from '@playwright/test';
import type { MobileMessage } from '@frink/shared/types/remote/mobile';
import type { MobileToolPart } from '@frink/shared/types/remote/mobile-agent';
import { botChat, botHome, openWithBot } from './fixtures/bot';
import { changeChat } from './fixtures/chat';
import { openHistory } from './fixtures/navigation';
import { own, reply } from './fixtures/pictures';

const words = (text: string) => ({ type: 'text' as const, text });
const step = (name: string, state: MobileToolPart['state'] = 'completed'): MobileToolPart => ({
  type: 'tool',
  id: name,
  name,
  state,
});
const text = (page: Page, value: string) => page.getByText(value, { exact: true });

const ASK = own('u1', 'any lamps today?');
const working = botHome({ status: 'working' });

async function openBot(page: Page, options: Parameters<typeof openWithBot>[1]) {
  const opened = await openWithBot(page, options);
  await openHistory(page);
  await page.getByTestId('bot-row').click();
  await expect(page.getByTestId('chat-transcript').filter({ visible: true })).toBeVisible();
  return opened;
}

test('says what it is doing with no page open', async ({ page }) => {
  const doing = (...parts: MobileToolPart[]) => botChat([ASK, reply('a1', ...parts)], 'running');
  const { state } = await openBot(page, {
    home: working,
    chat: doing(step('WebSearch', 'running')),
  });
  await expect(text(page, 'Searching web')).toBeVisible();
  await expect(page.getByLabel('Typing')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/bot-reply-doing.png' });
  changeChat(state, doing(step('WebSearch'), step('mcp__app_stockroom__list_phones', 'running')));
  await expect(text(page, 'Checking Stockroom')).toBeVisible();
  changeChat(state, doing(step('Thinking', 'running')));
  await expect(text(page, 'Thinking')).toBeVisible();
});

test('keeps only its last words once it has answered', async ({ page }) => {
  const remarks = [words('Let me look around.'), step('WebSearch'), words('Two so far.')];
  const chat = (activity: 'running' | 'idle', ...parts: NonNullable<MobileMessage['parts']>) =>
    botChat([ASK, reply('a1', ...remarks, step('WebFetch'), ...parts)], activity);
  const { state } = await openBot(page, { home: working, chat: chat('running') });
  await expect(text(page, 'Let me look around.')).toBeVisible();
  changeChat(state, chat('idle', words('One brass lamp, £12.')));
  await expect(text(page, 'One brass lamp, £12.')).toBeVisible();
  await expect(text(page, 'Let me look around.')).toHaveCount(0);
  await expect(text(page, 'Two so far.')).toHaveCount(0);
  await expect(page.getByText(/^Worked/)).toHaveCount(0);
});

for (const scheme of ['dark', 'light'] as const)
  test(`shows names in your words as badges, and folds a long message, ${scheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const named: MobileMessage = {
      id: 'u2',
      role: 'user',
      text: 'compare with lamps.csv please',
      parts: [
        {
          type: 'text',
          text: 'compare with lamps.csv please',
          runs: [
            { text: 'compare with ' },
            { text: 'lamps.csv', mention: 'file' },
            { text: ' please' },
          ],
        },
      ],
    };
    const long = Array.from({ length: 12 }, (_, n) => `Lamp ${n + 1}, brass`).join('\n');
    await openBot(page, {
      chat: botChat([own('u1', long), reply('a1', words('Noted.')), named]),
    });
    await expect(text(page, 'lamps.csv')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show more', exact: true })).toHaveCount(1);
    await page.screenshot({ path: `test-results/bot-reply-own-${scheme}.png` });
  });
