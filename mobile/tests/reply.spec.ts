import { expect, test, type Page } from '@playwright/test';
import type { MobileToolPart } from '@frink/shared/types/remote/mobile-agent';
import { openApp } from './fixtures/app';
import { changeChat, conversation, openChat } from './fixtures/chat';
import { own, reply } from './fixtures/pictures';

const words = (text: string) => ({ type: 'text' as const, text });
const step = (name: string, change: Partial<MobileToolPart> = {}): MobileToolPart => ({
  type: 'tool',
  id: name,
  name,
  state: 'completed',
  ...change,
});
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const text = (page: Page, value: string) => page.getByText(value, { exact: true });

const ASK = own('u1', 'Add a low stock warning to Stockroom');
const STEPS = [words('I’ll look at the stock list.'), step('Read'), step('Bash')];

test('a finished reply folds its work and keeps its answer', async ({ page }) => {
  const state = await openApp(page, {
    data: { chat: conversation({ messages: [ASK, reply('a1', ...STEPS)] }, 'running') },
  });
  await openChat(page);
  await expect(text(page, 'I’ll look at the stock list.')).toBeVisible();
  // Between two steps the last run stays live, in place of a tick.
  await expect(button(page, 'Ran command')).toBeVisible();

  const done = {
    ...reply('a1', ...STEPS, words('Stockroom now warns under five.')),
    durationMs: 130_000,
  };
  changeChat(state, conversation({ messages: [ASK, done] }));
  const fold = button(page, 'Worked for 2m 10s');
  await expect(fold).toBeVisible();
  await expect(text(page, 'Stockroom now warns under five.')).toBeVisible();
  await expect(text(page, 'I’ll look at the stock list.')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/reply-folded.png' });
  await fold.click();
  await expect(text(page, 'I’ll look at the stock list.')).toBeVisible();
  await button(page, 'Read 1 file, ran 1 command').click();
  await expect(text(page, 'Read a file')).toBeVisible();
  await page.screenshot({ path: 'test-results/reply-open.png' });

  // Work it left behind wakes it up again: what was folded stays so.
  changeChat(
    state,
    conversation(
      { messages: [ASK, { ...done, parts: [...done.parts!, step('Edit', { state: 'running' })] }] },
      'running',
    ),
  );
  await expect(button(page, 'Editing a file')).toBeVisible();
  await expect(fold).toBeVisible();
});

test('a reply that waits on background work says that it carries on', async ({ page }) => {
  const helper = step('Task', { state: 'running' });
  const messages = [ASK, reply('a1', ...STEPS, helper, words('The tests run.'))];
  await openApp(page, { data: { chat: conversation({ messages }, 'background') } });
  await openChat(page);
  await expect(button(page, 'Worked so far · continuing in the background')).toBeVisible();
  // A subagent still at work is not folded away with the steps that are over.
  await expect(button(page, 'Agent working')).toBeVisible();
});

for (const scheme of ['dark', 'light'] as const)
  test(`answered questions stay in sight, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const asked = step('AskUserQuestion', {
      answered: {
        outcome: 'answered',
        questions: [
          { label: 'Limit', answer: 'Under five' },
          { label: 'Where', answer: 'On the shelf page' },
        ],
      },
    });
    const skipped = step('AskUserQuestion', {
      id: 'later',
      answered: { outcome: 'skipped', questions: [{ label: 'Colour', answer: '' }] },
    });
    const parked = {
      ...own('u2', 'Q: Which sound?\nA: None'),
      answered: { outcome: 'answered' as const, questions: [{ label: 'Sound', answer: 'None' }] },
    };
    const messages = [ASK, reply('a1', asked, skipped, words('Which sound?')), parked];
    await openApp(page, { data: { chat: conversation({ messages }) } });
    await openChat(page);
    await expect(text(page, 'Answered · 2 questions')).toBeVisible();
    await expect(text(page, 'On the shelf page')).toBeVisible();
    await expect(text(page, 'Skipped')).toBeVisible();
    await expect(text(page, 'None')).toBeVisible();
    await expect(page.getByText('Q: Which sound?')).toHaveCount(0);
    await page.screenshot({ path: `test-results/reply-answered-${scheme}.png` });
  });

test('a long message of your own folds until you ask for the rest', async ({ page }) => {
  const long = Array.from({ length: 14 }, (_, n) => `Shelf ${n + 1} is out of tape`).join('\n');
  const messages = [own('u1', long), reply('a1', words('Noted.')), own('u2', 'Thanks')];
  await openApp(page, { data: { chat: conversation({ messages }) } });
  await openChat(page);
  const bubble = page.getByTestId('message-u1');
  const height = async () => (await bubble.boundingBox())!.height;
  await expect(button(page, 'Show more')).toHaveCount(1);
  await expect.poll(height).toBeLessThan(230);
  const folded = await height();
  await page.screenshot({ path: 'test-results/reply-long.png' });
  await button(page, 'Show more').click();
  await expect.poll(height).toBeGreaterThan(folded + 150);
  await expect(button(page, 'Show less')).toBeVisible();
});

test('the end of a reply stays in sight while the message box grows', async ({ page }) => {
  const long = reply('a1', words('A line of this reply.\n\n'.repeat(30)));
  await openApp(page, { data: { chat: conversation({ messages: [ASK, long] }) } });
  await openChat(page);
  const left = () =>
    page
      .getByTestId('chat-transcript')
      .evaluate((node) => Math.round(node.scrollHeight - node.clientHeight - node.scrollTop));
  await expect.poll(left).toBeLessThan(2);
  const box = await page.getByTestId('composer').boundingBox();
  await page.getByLabel('Message', { exact: true }).fill('One\nTwo\nThree\nFour');
  await expect
    .poll(async () => (await page.getByTestId('composer').boundingBox())!.height)
    .toBeGreaterThan(box!.height + 20);
  await expect.poll(left).toBeLessThan(2);
});
