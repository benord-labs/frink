import { openTab } from './fixtures/navigation';
import { expect, test, type Page } from '@playwright/test';
import { openApp, type AppState } from './fixtures/app';
import { chatsPage, NOW, overviewFixture } from './fixtures/data';

/** The computer's chats search: names or projects containing the query, then the window. */
function searchChats(input: Record<string, unknown>) {
  const limit = Number(input.limit ?? 30);
  const query = String(input.query ?? '').toLowerCase();
  const all = chatsPage(200)
    .items.filter((chat) => `${chat.name} ${chat.projectName}`.toLowerCase().includes(query))
    .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
  return { items: all.slice(0, limit), hasMore: limit < all.length };
}

/** 250 chats, one an hour back from now: more than the phone will list without a search. */
function longHistory(input: Record<string, unknown>) {
  const base = chatsPage(40).items;
  const all = Array.from({ length: 250 }, (_, index) => ({
    ...base[index % base.length],
    id: `chat-${index + 1}`,
    lastActiveAt: new Date(NOW - index * 3_600_000).toISOString(),
  }));
  const limit = Number(input.limit ?? 30);
  return { items: all.slice(0, limit), hasMore: limit < all.length };
}

async function openChats(page: Page, options: Parameters<typeof openApp>[1] = {}) {
  const state = await openApp(page, {
    respond: (input) => (input.type === 'chats' ? searchChats(input) : undefined),
    ...options,
  });
  await openTab(page, 'Chats');
  return state;
}

const requestsOf = (state: AppState, type: string) =>
  state.requests.filter((input) => input.type === type);

test('chats group by project with compact rows and a project-specific compose action', async ({
  page,
}) => {
  await openChats(page);
  await page.getByRole('tab', { name: 'Projects', exact: true }).click();
  const project = page.getByRole('button', { name: 'frink, project', exact: true });
  await expect(project).toBeVisible();
  const running = page.getByTestId('chat-row-chat-1');
  await expect(running).toContainText('Fix flaky checkout tests');
  await expect(running).toContainText('Running');
  await expect(page.getByTestId('chat-row-chat-2')).toContainText('Background');
  await expect(running).not.toContainText('Chat · frink');
  await expect(page.getByRole('button', { name: 'New chat', exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/chats-list-dark.png' });
  await project.click();
  await expect(running).toHaveCount(0);
  await project.click();
  await expect(running).toBeVisible();
  await page.getByRole('button', { name: 'New chat in frink', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Project: frink', exact: true })).toBeVisible();
});

test('many waiting chats leave room for the rest', async ({ page }) => {
  const chats = chatsPage(12);
  chats.items.forEach((chat, n) => n > 2 && (chats.items[n] = { ...chat, waits: 'Go on?' }));
  await openChats(page, {
    data: { overview: { ...overviewFixture(), questions: [], permissions: [], queue: [] } },
    respond: (input) => (input.type === 'chats' ? chats : undefined),
  });
  const asking = page.getByText('Go on?');
  await expect(asking).toHaveCount(5);
  await page.getByRole('button', { name: 'Show 4 more', exact: true }).click();
  await expect(asking).toHaveCount(9);
});

test('a row says who needs you, in the desktop’s words', async ({ page }) => {
  const [question] = overviewFixture().questions;
  // Running and waiting at once: the question is what matters.
  const overview = {
    ...overviewFixture(),
    questions: [question, { ...question, chatId: 'chat-1' }],
  };
  const chats = chatsPage();
  chats.items[7] = { ...chats.items[7], planOpen: true };
  // This one only ended its last reply with a question.
  const asks = 'Should I keep the old colours for print?';
  chats.items[9] = { ...chats.items[9], activity: 'idle', waits: asks };
  await openChats(page, {
    data: { overview },
    respond: (input) => (input.type === 'chats' ? chats : undefined),
  });
  const rows = [
    // The heading says that these two wait, so their line ends in their age.
    ['chat-1', '1m', 'frink · Should I switch the CI cache', 'Waiting for your response'],
    ['chat-2', 'Background', 'marketing-site · The pricing page', 'Background'],
    ['chat-3', 'Fail', 'billing-api · Flow · Labelled 12 new issues', 'Task failed'],
    ['chat-4', 'Plan', 'design-system · The plan keeps', 'Plan awaiting approval'],
    [
      'chat-6',
      '1d',
      'marketing-site · Run this command? bun run db:migrate',
      'Waiting for your response',
    ],
    ['chat-8', 'Plan', 'design-system · Removed 9 flags', 'Plan awaiting approval'],
  ];
  for (const [id, word, words, spoken] of rows) {
    const row = page.getByTestId(`chat-row-${id}`);
    await expect(row.getByText(word, { exact: true })).toBeVisible();
    await expect(row).toContainText(words);
    await expect(row).toHaveAccessibleName(new RegExp(`, ${spoken}$`));
  }
  const quiet = page.getByTestId('chat-row-chat-7');
  await expect(quiet.getByText('3d', { exact: true })).toBeVisible();
  await expect(quiet).toContainText('billing-api · All 14 settings moved over');
  // What waits for the person is above everything else, also a chat from days ago.
  await expect(page.getByText('Waiting for you', { exact: true })).toBeVisible();
  const top = async (id: string) => (await page.getByTestId(`chat-row-${id}`).boundingBox())!.y;
  await expect(page.getByTestId('chat-row-chat-10')).toContainText(asks);
  expect(await top('chat-8')).toBeLessThan(await top('chat-10'));
  expect(await top('chat-10')).toBeLessThan(await top('chat-2'));
  await page.screenshot({ path: 'test-results/chats-states-dark.png' });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.screenshot({ path: 'test-results/chats-states-light.png' });
});

test.describe('projects', () => {
  const projects = ['Stockroom', 'billing-api', 'frink', 'marketing-site', 'design-system'].map(
    (name) => ({
      // The fixture's chats belong to project-1 to project-4, in this order.
      id: `project-${['frink', 'marketing-site', 'billing-api', 'design-system'].indexOf(name) + 1}`,
      name,
      lastActiveAt: null,
    }),
  );
  const names = (page: Page) => page.getByRole('button', { name: /, project$/ });
  const openProjects = (page: Page) =>
    page.getByRole('tab', { name: 'Projects', exact: true }).click();

  test('stand from A to Z, empty ones too, with General Chats last', async ({ page }) => {
    const chats = chatsPage();
    chats.items[0] = { ...chats.items[0], projectId: null, projectName: null };
    const state = await openChats(page, {
      data: { projects },
      respond: (input) => (input.type === 'chats' ? { ...chats, hasMore: false } : undefined),
    });
    await openProjects(page);
    await expect(names(page)).toHaveText([
      'billing-api',
      'design-system',
      'frink',
      'marketing-site',
      'Stockroom',
      'General Chats',
    ]);
    await expect(page.getByText('No chats yet', { exact: true })).toHaveCount(1);
    await expect(
      page.getByRole('button', { name: 'New chat in General Chats', exact: true }),
    ).toHaveCount(0);
    expect(requestsOf(state, 'chats').at(-1)?.limit).toBe(200);
    await names(page).last().scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'test-results/chats-projects-dark.png' });
  });

  test('without a chat in the latest 200 are not called empty', async ({ page }) => {
    await openChats(page, {
      data: { projects },
      respond: (input) => (input.type === 'chats' ? longHistory(input) : undefined),
    });
    await openProjects(page);
    await expect(page.getByText('No recent chats', { exact: true })).toHaveCount(1);
    await expect(page.getByText('No chats yet', { exact: true })).toHaveCount(0);
  });

  test('stay closed after the app starts again, but a search looks inside', async ({ page }) => {
    await openChats(page);
    await openProjects(page);
    const project = names(page).filter({ hasText: 'frink' });
    const chat = page.getByTestId('chat-row-chat-1');
    await project.click();
    await expect(chat).toHaveCount(0);
    await page.reload();
    await openTab(page, 'Chats');
    await openProjects(page);
    await expect(project).toHaveAttribute('aria-expanded', 'false');
    await expect(chat).toHaveCount(0);
    await page.getByRole('textbox', { name: 'Search chats' }).fill('checkout');
    await expect(chat).toBeVisible();
    // Only the projects that match, or hold a chat that does.
    await expect(names(page)).toHaveText(['frink']);
    await page.getByRole('textbox', { name: 'Search chats' }).fill('');
    await expect(chat).toHaveCount(0);
    await project.click();
    await expect(chat).toBeVisible();
  });
});

test('search asks the computer once typing pauses, and says when nothing matches', async ({
  page,
}) => {
  const state = await openChats(page);
  await expect(page.getByTestId('chat-row-chat-1')).toBeVisible();
  // The search and view picker scroll with the list, which a large title needs to collapse.
  const field = page.getByTestId('chat-list').getByRole('textbox', { name: 'Search chats' });
  await expect(page.getByTestId('chat-list').getByRole('tab', { name: 'Recent' })).toBeVisible();
  const queries = () =>
    requestsOf(state, 'chats')
      .map((input) => input.query)
      .filter(Boolean);
  // A paused clock keeps a slow runner's keystroke gaps from reaching the 250 ms pause.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await field.pressSequentially('invoice', { delay: 30 });
  expect(queries()).toEqual([]);
  // Well under the 3 s poll, which would ask for the same search again.
  await page.clock.runFor(300);
  await expect.poll(queries).toEqual(['invoice']);
  await expect(page.getByTestId('chat-row-chat-4')).toBeVisible();
  await expect(page.getByTestId('chat-row-chat-1')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/chats-search-dark.png' });

  await field.fill('zebra');
  await page.clock.runFor(300);
  await expect(page.getByText('No chats match “zebra”')).toBeVisible();
  await page.screenshot({ path: 'test-results/chats-no-results-dark.png' });
});

test('scrolling to the end asks for a longer list', async ({ page }) => {
  const state = await openChats(page);
  const rows = page.locator('[data-testid^="chat-row-"]');
  await expect(rows).toHaveCount(30);
  await page.mouse.move(195, 420);
  await page.mouse.wheel(0, 10000);
  // Rows already shown stay while the longer list loads, then the rest arrive.
  await expect(rows).toHaveCount(40);
  expect(requestsOf(state, 'chats').map((input) => input.limit)).toEqual([30, 60]);

  // A new search starts from the first page: its very first request already asks for 30.
  await page.mouse.wheel(0, -20000);
  await page.getByRole('textbox', { name: 'Search chats' }).fill('invoice');
  await expect(page.getByTestId('chat-row-chat-1')).toHaveCount(0);
  const searches = requestsOf(state, 'chats').filter((input) => input.query);
  expect(searches.map((input) => input.limit)).toEqual([30]);
});

test('the list stops at the latest 200 chats and points to search', async ({ page }) => {
  const state = await openChats(page, {
    respond: (input) => (input.type === 'chats' ? longHistory(input) : undefined),
  });
  await expect(page.getByTestId('chat-row-chat-1')).toBeVisible();
  const note = page.getByText('Showing your latest 200 chats. Search to find older ones.');
  await page.mouse.move(195, 420);
  for (let tries = 0; tries < 60 && !(await note.isVisible()); tries++) {
    await page.mouse.wheel(0, -300);
    await page.mouse.wheel(0, 8000);
    await page.waitForTimeout(250);
  }
  await expect(note).toBeVisible();
  // The virtualised list settles its row heights as it scrolls, so wheel until the note stays put
  // above the tab bar.
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, 4000);
      await page.waitForTimeout(250);
      const box = await note.boundingBox();
      return !!box && box.y > 0 && box.y + box.height < 760;
    })
    .toBe(true);
  await page.screenshot({ path: 'test-results/chats-cap-dark.png' });
  // At the cap, reaching the end again asks for nothing more.
  const asked = requestsOf(state, 'chats').length;
  await page.mouse.wheel(0, -600);
  await page.mouse.wheel(0, 4000);
  await page.waitForTimeout(400);
  expect(Math.max(...requestsOf(state, 'chats').map((input) => Number(input.limit)))).toBe(200);
  expect(requestsOf(state, 'chats').length - asked).toBeLessThanOrEqual(1);
});

async function swipeOpen(page: Page, id: string, name: string) {
  const action = page.getByRole('button', { name: `Delete ${name}`, exact: true });
  // Rows gain their swipe scroller once measured, so wait for the action before scrolling to it.
  await expect(action).toBeAttached();
  await page.getByTestId(`chat-row-${id}`).scrollIntoViewIfNeeded();
  await expect(action).not.toBeInViewport();
  // The swipe: scroll the row's own horizontal scroller by the action's width
  // (react-native-web replaces scrollTo, so set scrollLeft directly).
  await action.evaluate((button) => {
    let node = button.parentElement;
    while (node && node.scrollWidth <= node.clientWidth) node = node.parentElement;
    if (node) node.scrollLeft = node.scrollWidth;
  });
  await expect(action).toBeInViewport();
  return action;
}

test('swiping a chat left deletes it after asking', async ({ page }) => {
  const state = await openChats(page);
  const action = await swipeOpen(page, 'chat-4', 'Refactor the invoice PDF renderer');
  await page.screenshot({ path: 'test-results/chats-swipe-dark.png' });

  page.once('dialog', (dialog) => void dialog.dismiss());
  await action.click();
  await page.waitForTimeout(200);
  expect(requestsOf(state, 'deleteChat')).toEqual([]);

  page.once('dialog', (dialog) => void dialog.accept());
  await action.click();
  await expect
    .poll(() => requestsOf(state, 'deleteChat'))
    .toEqual([{ type: 'deleteChat', chatId: 'chat-4' }]);
});

test('a chat the computer won’t delete explains why', async ({ page }) => {
  const reason = 'This chat belongs to a Flow run. Delete the run in Frink on your computer.';
  await openChats(page, {
    respond: (input) => {
      if (input.type === 'deleteChat') return new Error(reason);
      return input.type === 'chats' ? searchChats(input) : undefined;
    },
  });
  const action = await swipeOpen(page, 'chat-3', 'Nightly triage · Label new issues');
  const messages: string[] = [];
  page.on('dialog', (dialog) => {
    messages.push(dialog.message());
    void dialog.accept();
  });
  await action.click();
  await expect
    .poll(() => messages)
    .toEqual([
      expect.stringContaining('Delete “Nightly triage · Label new issues”?'),
      `Couldn’t delete this chat\n\n${reason}`,
    ]);
});

test('no chats yet offers to start one', async ({ page }) => {
  await openApp(page, { data: { chats: { items: [], hasMore: false } } });
  await openTab(page, 'Chats');
  await expect(page.getByText('No chats yet')).toBeVisible();
  await page.screenshot({ path: 'test-results/chats-empty-dark.png' });
  await page.getByRole('button', { name: 'Start a chat', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Project: / })).toBeVisible();
});

test('offline keeps the last list and says so', async ({ page }) => {
  const state = await openChats(page);
  await expect(page.getByTestId('chat-row-chat-1')).toBeVisible();
  state.offline = true;
  await expect(
    page.getByTestId('chat-list').getByText('Can’t reach your computer', { exact: true }),
  ).toBeVisible({
    timeout: 10000,
  });
  await expect(page.getByTestId('chat-row-chat-1')).toBeVisible();
  // Nobody knows whether that work still runs.
  await expect(page.getByTestId('chat-list').getByText('Running', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/chats-offline-dark.png' });
});

test('light appearance', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openChats(page);
  await expect(page.getByTestId('chat-row-chat-1')).toBeVisible();
  await page.screenshot({ path: 'test-results/chats-list-light.png' });
});
