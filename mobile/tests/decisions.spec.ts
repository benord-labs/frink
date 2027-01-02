import { expect, test, type Page } from '@playwright/test';
import type { MobileQuestion } from '@frink/shared/types/remote/mobile';
import { openApp, type AppState } from './fixtures/app';
import { changeChat, conversation, messageBox, openChat, requestsOf } from './fixtures/chat';
import { overviewFixture } from './fixtures/data';
import { openDestination } from './fixtures/navigation';

/** Opens the actual Queue decision, including a stale row whose question was already answered. */
async function openQuestion(page: Page, state: AppState, question: MobileQuestion) {
  state.data.overview = { ...overviewFixture(), queue: [], questions: [question], permissions: [] };
  await page.clock.runFor(3500);
  await openDestination(page, 'Queue');
  await page.getByTestId(`queue-row-question:${question.id}`).click();
  await expect(page.getByTestId('chat-transcript').filter({ visible: true })).toBeVisible();
}

test.describe('questions and permissions', () => {
  const question: MobileQuestion = {
    id: 'q1',
    source: 'live',
    chatId: 'chat-1',
    subChatId: 'sub-1',
    title: 'Why is the build slow on CI?',
    questions: [
      {
        question: 'Should I switch the CI cache to the lockfile hash?',
        header: 'CI cache',
        multiSelect: false,
        options: [
          { label: 'Yes, switch it', description: 'Rebuilds the cache when dependencies change' },
          { label: 'Keep the current key', description: 'No change to CI' },
        ],
      },
    ],
  };

  for (const scheme of ['dark', 'light'] as const)
    test(`a question is answered inline (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const state = await openApp(page, {
        data: { chat: conversation({ questions: [question] }) },
      });
      await openQuestion(page, state, question);
      const card = page.getByTestId('decision-question-q1');
      // Opening from the Queue lands on the question itself, not the top of the transcript.
      await expect(card).toBeInViewport({ ratio: 0.95 });
      // An idle chat with an open question hides the composer: answering is the next step.
      await expect(messageBox(page)).toHaveCount(0);
      await card.getByRole('radio').filter({ hasText: 'Yes, switch it' }).click();
      await page.screenshot({ path: `test-results/chat-question-${scheme}.png` });
      state.data.chat = conversation();
      await card.getByRole('button', { name: 'Send answer', exact: true }).click();
      await expect(card).toHaveCount(0);
      expect(requestsOf(state, 'answerQuestion')[0]).toMatchObject({
        id: 'q1',
        answers: { 'Should I switch the CI cache to the lockfile hash?': 'Yes, switch it' },
      });
      await expect(messageBox(page)).toBeVisible();
    });

  test('a prose question keeps an unfinished reply across visits', async ({ page }) => {
    const prose = {
      ...question,
      source: 'parked' as const,
      questions: [],
      title: 'Which environment?',
    };
    const state = await openApp(page, { data: { chat: conversation({ questions: [prose] }) } });
    await openQuestion(page, state, question);
    const reply = page.getByRole('textbox', { name: 'Reply to your agent', exact: true });
    await reply.fill('Run the staging smoke tests.');
    await page.getByRole('link', { name: /back/i }).click();
    await openQuestion(page, state, question);
    await expect(reply).toHaveValue('Run the staging smoke tests.');
    await page.getByRole('button', { name: 'Send answer', exact: true }).click();
    await expect
      .poll(() => requestsOf(state, 'answerQuestion')[0]?.answers)
      .toEqual({
        reply: 'Run the staging smoke tests.',
      });
  });

  test('a question already answered on the computer says so', async ({ page }) => {
    const state = await openApp(page, { data: { chat: conversation() } });
    await openQuestion(page, state, { ...question, id: 'gone' });
    await expect(
      page.getByText('This was already answered on your computer. The chat is up to date.'),
    ).toBeVisible();
  });

  test('formatting is drawn, and an answer is a pick or your own words', async ({ page }) => {
    const [asked] = question.questions;
    const formatted: MobileQuestion = {
      ...question,
      questions: [
        {
          ...asked,
          question: 'Which **cache** key?',
          options: [
            {
              label: 'Use `lockfile`',
              description: `${'It rebuilds when a dependency changes. '.repeat(4)}That is **all**.`,
            },
            { label: '- Keep it', description: '' },
          ],
        },
      ],
    };
    const state = await openApp(page, {
      data: { chat: conversation({ questions: [formatted] }) },
    });
    await openQuestion(page, state, formatted);
    const card = page.getByTestId('decision-question-q1');
    await expect(card.getByText('CI cache', { exact: true })).toBeVisible();
    await expect(card.getByText('Which cache key?')).toBeVisible();
    const lockfile = card.getByRole('radio', { name: 'Use lockfile' });
    await expect(lockfile).toContainText('That is all.');
    await expect(card.getByRole('radio', { name: '- Keep it' })).toBeVisible();
    await page.screenshot({ path: 'test-results/chat-question-formatted.png' });
    await lockfile.click();
    await expect(lockfile).toBeChecked();
    const own = card.getByRole('textbox');
    await own.fill('The commit');
    await expect(lockfile).not.toBeChecked();
    await lockfile.click();
    await expect(own).toHaveValue('');
    await own.fill('The commit');
    await card.getByRole('button', { name: 'Send answer', exact: true }).click();
    await expect
      .poll(() => requestsOf(state, 'answerQuestion')[0]?.answers)
      .toEqual({ 'Which **cache** key?': 'The commit' });
  });

  for (const scheme of ['dark', 'light'] as const)
    test(`a choice the agent drew shows its drawing (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const lamp = (direction: string, width: number) =>
        `<div style="width:${width}px;display:flex;flex-direction:${direction};gap:12px;padding:16px;border-radius:12px;background:#fff;border:1px solid #ddd"><div style="width:72px;height:72px;border-radius:8px;background:#f2c14e"></div><div><b>Brass lamp</b><div>£25</div></div></div>`;
      const drawn: MobileQuestion = {
        ...question,
        questions: [
          {
            question: 'Which layout do you want for a lamp in the shop?',
            header: 'Lamp card',
            multiSelect: false,
            options: [
              {
                label: 'Photo beside',
                description: 'Short, so more lamps fit on a screen.',
                preview: lamp('row', 280),
              },
              {
                label: 'Photo on top',
                description: 'Bigger photo, fewer lamps on a screen.',
                preview: lamp('column', 160),
              },
              { label: 'You choose', description: '' },
            ],
          },
        ],
      };
      const state = await openApp(page, {
        data: { chat: conversation({ questions: [drawn] }) },
      });
      await openQuestion(page, state, drawn);
      const card = page.getByTestId('decision-question-q1');
      await expect(card.locator('iframe')).toHaveCount(2);
      const beside = card.locator('iframe').first();
      await expect(beside.contentFrame().getByText('Brass lamp')).toBeVisible();
      await card.getByRole('button', { name: 'Send answer', exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `test-results/chat-question-drawn-${scheme}.png` });
      // All of the drawing is inside its frame.
      const inside = await beside
        .contentFrame()
        .locator('#picture')
        .evaluate((picture) => {
          const { left, right } = picture.getBoundingClientRect();
          const { clientWidth } = document.documentElement;
          return { left, right: clientWidth - right, clientWidth };
        });
      expect(inside.clientWidth).toBeGreaterThan(100);
      expect(inside.left).toBeGreaterThanOrEqual(0);
      expect(inside.right).toBeGreaterThanOrEqual(0);
      // A tap on the drawing picks the choice.
      const { x, y, width, height } = (await beside.boundingBox())!;
      await page.mouse.click(x + width / 2, y + height / 2);
      await expect(card.getByRole('radio', { name: 'Photo beside' })).toBeChecked();
    });

  test('a long command folds, and opens in full', async ({ page }) => {
    const command = `${'bun run list --shop stockroom && '.repeat(16)}rm drafts.json`;
    const permissions = [
      {
        requestId: 'perm-1',
        chatId: 'chat-1',
        subChatId: 'sub-1',
        title: 'Run this command?',
        description: command,
        supported: true,
      },
    ];
    await openApp(page, { data: { chat: conversation({ permissions }) } });
    await openChat(page);
    const card = page.getByTestId('decision-permission-perm-1');
    const end = async () => {
      const text = await card.getByText(command).boundingBox();
      const allow = await card.getByRole('button', { name: 'Allow this time' }).boundingBox();
      return allow!.y - (text!.y + text!.height);
    };
    await expect(card.getByText('Frink is asking permission')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Show more' })).toBeVisible();
    expect(await end()).toBeLessThan(0);
    await page.screenshot({ path: 'test-results/chat-permission-long.png' });
    await card.getByRole('button', { name: 'Show more' }).click();
    await expect(card.getByRole('button', { name: 'Show less' })).toBeVisible();
    await expect.poll(end).toBeGreaterThan(0);
  });

  test('a double tap allows one permission, not also the one that moves up', async ({ page }) => {
    const ask = (requestId: string) => ({
      requestId,
      chatId: 'chat-1',
      subChatId: 'sub-1',
      title: `Run ${requestId}`,
      description: `bun run ${requestId}`,
      supported: true,
    });
    const state = await openApp(page, {
      data: { chat: conversation({ permissions: [ask('one'), ask('two')] }) },
      respond: (input) => {
        if (input.type === 'respondPermission')
          changeChat(state, conversation({ permissions: [ask('two')] }));
        return undefined;
      },
    });
    await openChat(page);
    const allow = page.getByRole('button', { name: 'Allow this time', exact: true });
    await expect(allow).toHaveCount(2);
    await expect(allow.last()).toBeEnabled();
    await allow.first().click();
    await expect(page.getByText('Run one')).toHaveCount(0);
    const { x, y } = (await allow.boundingBox())!;
    await page.mouse.click(x + 20, y + 10);
    await page.waitForTimeout(300);
    const allowed = () => requestsOf(state, 'respondPermission').map((each) => each.requestId);
    expect(allowed()).toEqual(['one']);
    await allow.click();
    await expect.poll(allowed).toEqual(['one', 'two']);
  });

  test('a permission is allowed this time from the phone', async ({ page }) => {
    const state = await openApp(page, {
      data: {
        chat: conversation({
          permissions: [
            {
              requestId: 'perm-1',
              chatId: 'chat-1',
              subChatId: 'sub-1',
              title: 'Run database migration',
              description: 'bun run db:migrate --env staging',
              supported: true,
            },
          ],
        }),
      },
    });
    await openChat(page);
    await page.screenshot({ path: 'test-results/chat-permission-dark.png' });
    await page.getByRole('button', { name: 'Allow this time', exact: true }).click();
    await expect
      .poll(() => requestsOf(state, 'respondPermission'))
      .toEqual([
        {
          type: 'respondPermission',
          requestId: 'perm-1',
          chatId: 'chat-1',
          subChatId: 'sub-1',
          approved: true,
        },
      ]);
  });
});
