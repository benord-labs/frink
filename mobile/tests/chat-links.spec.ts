import { expect, test, type Page } from '@playwright/test';
import { z } from 'zod';
import type { BriefAnswer, BriefRow } from '@frink/shared/types/brief';
import type { ChatPeek } from '@frink/shared/types/brief/peek';
import type { MobileMessage } from '@frink/shared/types/remote/mobile';
import { openApp, UNKNOWN_REQUEST, type AppState } from './fixtures/app';
import { botChat, MESSAGES, openWithBot } from './fixtures/bot';
import { changeChat, conversation, openChat } from './fixtures/chat';
import { NOW } from './fixtures/data';
import { openHistory } from './fixtures/navigation';

const answerSchema = z.object({ rowKey: z.string(), text: z.string() });
const TEXT =
  'Three chats wait for you. [Why is the build slow on CI?](frink://chat/sub-5) asks about the cache, [Migrate settings to Postgres](frink://chat/sub-7) wants a name, and [Draft release notes](frink://chat/sub-6) needs a yes in Frink. [An old one](frink://chat/gone) is over.';
const row = (subChatId: string, change: Partial<BriefRow>): BriefRow => ({
  key: `row-${subChatId}`,
  kind: 'ask',
  chatId: subChatId.replace('sub', 'chat'),
  subChatId,
  chat: '',
  project: 'frink',
  title: '',
  why: null,
  options: [],
  since: NOW - 2 * 3_600_000,
  reply: { messageId: 'm1', textHash: 'h1' },
  target: { chatId: subChatId.replace('sub', 'chat'), subChatId },
  ...change,
});
const peek = (id: string, chat: string, change: Partial<BriefRow>): ChatPeek => ({
  id,
  chat,
  project: 'frink',
  state: 'needs_you',
  says: null,
  at: NOW - 2 * 3_600_000,
  target: { chatId: id.replace('sub', 'chat'), subChatId: id },
  row: row(id, { chat, ...change }),
});
const PEEKS = [
  peek('sub-5', 'Why is the build slow on CI?', {
    kind: 'question',
    title: 'Should I switch the CI cache to the lockfile hash?',
    before: 'The cache is rebuilt on every run.',
    after: 'The first run after it will be slow.',
    options: ['Yes, switch it', 'Keep the current key'],
  }),
  peek('sub-7', 'Migrate settings to Postgres', {
    title: 'What should the new table be called?',
    why: 'Two tables already start with “settings”.',
    since: NOW - 26 * 3_600_000,
  }),
  peek('sub-6', 'Draft release notes', {
    kind: 'review',
    title: 'Run bun run db:migrate on staging?',
  }),
];

const said: MobileMessage[] = [
  ...MESSAGES,
  {
    id: 'u9',
    role: 'user',
    text: 'what needs me?',
    parts: [{ type: 'text', text: 'what needs me?' }],
  },
  {
    id: 'a9',
    role: 'assistant',
    text: TEXT,
    at: NOW - 60_000,
    parts: [{ type: 'text', text: TEXT }],
  },
];

/** Pip's chat on a computer that holds an answer until `goes` is called. */
async function openPip(page: Page, respond?: AppState['respond'], waits = PEEKS) {
  let answers: BriefAnswer[] = [];
  let peeks = waits;
  const pip = await openWithBot(page, {
    chat: botChat(said),
    respond: (input) => {
      const own = respond?.(input);
      if (own !== undefined) return own;
      if (input.type === 'chatPeeks') return { peeks, answers };
      if (input.type === 'undoPeek') {
        answers = answers.map((answer) => ({ ...answer, state: 'undone' }));
        return { undone: true };
      }
      if (input.type !== 'answerPeek') return undefined;
      const { rowKey, text } = answerSchema.parse(input);
      const answer: BriefAnswer = {
        id: `answer-${answers.length}`,
        rowKey,
        text,
        state: 'held',
        sendsAt: Date.now() + 5_000,
        reason: null,
      };
      answers = [...answers.filter((each) => each.rowKey !== rowKey), answer];
      return answer;
    },
  });
  await openHistory(page);
  await page.getByTestId('bot-row').click();
  return {
    ...pip,
    goes(rowKey: string) {
      answers = answers.map((answer) => ({ ...answer, state: 'sent' }));
      peeks = peeks.map((each) => (each.row?.key === rowKey ? { ...each, row: null } : each));
    },
  };
}
const LATER: MobileMessage = {
  id: 'u10',
  role: 'user',
  text: 'Leave them for now',
  parts: [{ type: 'text', text: 'Leave them for now' }],
};
const waiting = (page: Page, id: string) => page.getByTestId(`waiting-row-${id}`);

test('what waits elsewhere is answered under Pip’s words, and can be taken back', async ({
  page,
}) => {
  const { state, goes } = await openPip(page);
  const row = waiting(page, 'sub-5');
  await expect(row).toContainText('Should I switch the CI cache to the lockfile hash?');
  await page.screenshot({ path: 'test-results/pip-waiting-dark.png' });
  await row.getByRole('button', { name: 'Yes, switch it' }).click();
  await expect(row).toContainText('Sending: Yes, switch it');
  expect(state.requests.findLast(({ type }) => type === 'answerPeek')).toMatchObject({
    rowKey: 'row-sub-5',
    reply: { messageId: 'm1', textHash: 'h1' },
    text: 'Yes, switch it',
  });
  await row.getByRole('button', { name: 'Undo' }).click();
  await expect(row.getByRole('button', { name: 'Yes, switch it' })).toBeVisible();

  await row.getByRole('button', { name: 'Keep the current key' }).click();
  await expect(row.getByRole('button', { name: 'Undo' })).toBeVisible();
  goes('row-sub-5');
  // Its chat waits no more, and the answer still stands there.
  await expect(row).toContainText('Sent: Keep the current key');
});

test('a coding chat lists what waits elsewhere too, once its reply is done', async ({ page }) => {
  const respond: AppState['respond'] = (input) =>
    input.type === 'chatPeeks' ? { peeks: PEEKS, answers: [] } : undefined;
  const state = await openApp(page, {
    data: { chat: conversation({ messages: said }, 'running') },
    respond,
  });
  await openChat(page);
  await expect(page.getByRole('link', { name: 'Draft release notes' })).toBeVisible();
  await expect(page.getByTestId('waiting-chats')).toHaveCount(0);
  changeChat(state, conversation({ messages: said }));
  await expect(waiting(page, 'sub-5')).toContainText('Should I switch the CI cache');
  await page.screenshot({ path: 'test-results/coding-waiting.png' });
  // Once the person has said something else, the old reply asks for nothing.
  changeChat(state, conversation({ messages: [...said, LATER] }));
  await expect(page.getByText('Leave them for now')).toBeVisible();
  await expect(page.getByTestId('waiting-chats')).toHaveCount(0);
});

test('a long question shows what it asks, and all of it when it is opened', async ({ page }) => {
  const start =
    'The settings are in one big file now, and every part of the app reads it by itself. Moving them all at once is quick, but nothing else can change that day. ';
  const end = 'Which would you rather have? I would do it one by one.';
  await openPip(page, undefined, [
    PEEKS[0]!,
    peek('sub-7', 'Migrate settings to Postgres', { title: start + end }),
  ]);
  const row = waiting(page, 'sub-7');
  await expect(row).toContainText(end);
  await expect(row).not.toContainText('one big file');
  await row.click();
  await expect(row).toContainText('The settings are in one big file now');
  await expect(row).toContainText(end);
  await row.getByText('Show more').click();
  await expect(row).toContainText(start + end);
});

test('many waiting chats leave the reply above them in sight', async ({ page }) => {
  const fourth = peek('sub-8', 'Tidy the tests', { title: 'May I delete the old ones?' });
  await openPip(page, undefined, [...PEEKS, fourth]);
  const rows = page.getByTestId('waiting-chats');
  await expect(rows.getByTestId(/^waiting-row-/)).toHaveCount(2);
  await rows.getByRole('button', { name: 'Show 2 more' }).click();
  await expect(rows.getByTestId(/^waiting-row-/)).toHaveCount(4);
});

test('typed words come back when they are taken back', async ({ page }) => {
  await openPip(page);
  const row = waiting(page, 'sub-7');
  // One chat shows its answers at a time.
  await expect(row.getByRole('textbox')).toHaveCount(0);
  await row.click();
  await expect(waiting(page, 'sub-5').getByRole('button')).toHaveCount(0);
  const box = row.getByRole('textbox');
  await box.fill('preferences');
  // A mouse takes the cursor out of the box first, which moves the rows; a tap on a phone does not.
  await row.getByRole('button', { name: 'Send answer' }).press('Enter');
  await row.getByRole('button', { name: 'Undo' }).click();
  await expect(box).toHaveValue('preferences');
});

test('an answer the computer refuses says why and can be given again', async ({ page }) => {
  await openPip(page, (input) =>
    input.type === 'answerPeek'
      ? {
          id: 'no',
          rowKey: 'row-sub-5',
          text: 'Yes, switch it',
          state: 'refused',
          sendsAt: Date.now(),
          reason: 'This question has already closed.',
        }
      : undefined,
  );
  const row = waiting(page, 'sub-5');
  await row.getByRole('button', { name: 'Yes, switch it' }).click();
  await expect(row).toContainText('Not sent. This question has already closed.');
  await expect(row.getByRole('button', { name: 'Yes, switch it' })).toBeVisible();
});

test('a link opens its chat and nothing else; one that is gone is only words', async ({ page }) => {
  const { state } = await openPip(page);
  const reply = page.getByTestId('message-a9');
  await expect(reply.getByRole('link')).toHaveCount(3);
  await expect(reply).toContainText('An old one is over.');
  // A command waits for its chat, where all of it can be read.
  await waiting(page, 'sub-6').click();
  await expect(waiting(page, 'sub-6').getByRole('button')).toHaveText([/Draft/, 'Open chat']);
  const before = state.requests.length;
  await reply.getByRole('link', { name: 'Draft release notes' }).click();
  await expect
    .poll(() =>
      state.requests
        .slice(before)
        .filter(({ type }) => type === 'chat')
        .at(-1),
    )
    .toMatchObject({ id: 'chat-6', subChatId: 'sub-6' });
  expect(state.requests.some(({ type }) => type === 'answerPeek')).toBe(false);
});

test('a computer that does not know of links leaves their words', async ({ page }) => {
  await openPip(page, (input) => (input.type === 'chatPeeks' ? UNKNOWN_REQUEST : undefined));
  const reply = page.getByTestId('message-a9');
  await expect(reply).toContainText('Why is the build slow on CI? asks about the cache');
  await expect(reply.getByRole('link')).toHaveCount(0);
  await expect(page.getByTestId('waiting-chats')).toHaveCount(0);
});
