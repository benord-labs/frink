import { expect, test, type Locator, type Page } from '@playwright/test';
import type { MobileBotItem } from '@frink/shared/types/remote/mobile-bot';
import { UNKNOWN_REQUEST, openApp } from './fixtures/app';
import { STOCKROOM } from './fixtures/apps';
import { ASKS, botChat, botHome, botItem, LAMP, openWithBot } from './fixtures/bot';
import { chatsPage, NOW, overviewFixture } from './fixtures/data';
import { messageBox, requestsOf, scrollTranscript } from './fixtures/chat';
import { openHistory } from './fixtures/navigation';

const row = (page: Page) => page.getByTestId('bot-row');
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).filter({ visible: true });

/** Long enough for a few polls. */
const SLOW = { timeout: 15_000 };
const shot = (page: Page, state: string, scheme: string) =>
  page.screenshot({ path: `test-results/bot-${state}-${scheme}.png` });

/** How many points of it can be seen, with every box it is cut off by. */
const seen = (part: Locator) =>
  part.evaluate((node) => {
    const own = node.getBoundingClientRect();
    let [top, bottom] = [Math.max(own.top, 0), Math.min(own.bottom, innerHeight)];
    for (let box = node.parentElement; box; box = box.parentElement) {
      if (getComputedStyle(box).overflowY === 'visible') continue;
      const edge = box.getBoundingClientRect();
      [top, bottom] = [Math.max(top, edge.top), Math.min(bottom, edge.bottom)];
    }
    return Math.max(0, bottom - top);
  });

async function openBot(page: Page, options: Parameters<typeof openWithBot>[1] = {}) {
  const opened = await openWithBot(page, options);
  await openHistory(page);
  await row(page).click();
  await expect(page.getByTestId('chat-transcript').filter({ visible: true })).toBeVisible();
  return opened;
}

test.describe('in the list', () => {
  test('sits on top with its last line, and not again among the chats', async ({ page }) => {
    const chats = chatsPage();
    chats.items[3] = { ...chats.items[3], id: 'chat-bot', name: 'Pip' };
    await openWithBot(page, {
      respond: (input) => (input.type === 'chats' ? chats : undefined),
    });
    await openHistory(page);
    await expect(row(page)).toContainText('I’ll shout when one looks good.');
    await expect(row(page)).toHaveAccessibleName('Pip');
    await expect(page.getByTestId('chat-row-chat-1')).toBeVisible();
    await expect(page.getByTestId('chat-row-chat-bot')).toHaveCount(0);
    const [bot, first] = await Promise.all([
      row(page).boundingBox(),
      page.getByTestId('chat-row-chat-1').boundingBox(),
    ]);
    expect(bot!.y).toBeLessThan(first!.y);
    await page.getByRole('tab', { name: 'Projects' }).click();
    await expect(row(page)).toBeVisible();
  });

  test('has one dot: needs you, else news', async ({ page }) => {
    const { bot } = await openWithBot(page, { home: botHome({ unread: true }) });
    await openHistory(page);
    await expect(row(page)).toHaveAccessibleName('Pip, something new');
    await expect(page.getByTestId('bot-news')).toBeVisible();
    bot.home = botHome({ unread: true, status: 'needs_you', needsYou: true });
    await expect(row(page)).toHaveAccessibleName('Pip, needs you');
    await expect(page.getByTestId('bot-needs-you')).toBeVisible();
    await expect(page.getByTestId('bot-news')).toHaveCount(0);
    bot.home = botHome({ status: 'asleep', needsYou: true });
    await expect(row(page)).toHaveAccessibleName('Pip, asleep, needs you');
    await expect(page.getByTestId('bot-needs-you')).toBeVisible();
    await expect(page.getByTestId('bot-news')).toHaveCount(0);
  });

  test('opens even when it was never opened on the computer', async ({ page }) => {
    const { state } = await openWithBot(page, {
      home: botHome({ lastLine: null }),
      chat: botChat([]),
      chatId: null,
    });
    await openHistory(page);
    await expect(row(page)).toContainText('Say hi');
    await row(page).click();
    await expect(page.getByRole('heading', { name: 'Hi, I’m Pip.' })).toBeVisible();
    expect(requestsOf(state, 'botHome').length).toBeGreaterThan(0);
    await button(page, 'Find me a cheap flight').click();
    await expect.poll(() => requestsOf(state, 'sendMessage')).toHaveLength(1);
    expect(requestsOf(state, 'sendMessage')[0]).toMatchObject({
      chatId: 'chat-bot',
      text: 'Find me a cheap flight',
    });
  });

  test('is not there for a computer that knows no bot', async ({ page }) => {
    const chats = chatsPage();
    chats.items[0] = { ...chats.items[0], id: 'chat-bot', name: 'Pip' };
    const state = await openApp(page, {
      data: { chats },
      respond: (input) => (input.type.startsWith('bot') ? UNKNOWN_REQUEST : undefined),
    });
    await openHistory(page);
    await expect(page.getByTestId('chat-row-chat-bot')).toBeVisible();
    await expect(row(page)).toHaveCount(0);
    await page.getByTestId('chat-row-chat-bot').click();
    await expect(page.getByTestId('chat-transcript').filter({ visible: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chat options' })).toBeVisible();
    expect(state.requests.filter(({ type }) => type.startsWith('bot'))).toEqual([]);
  });
});

test.describe('its chat', () => {
  test('goes by its face, and has nothing to delete or set', async ({ page }) => {
    const { bot } = await openBot(page);
    await expect(page.getByTestId('bot-title')).toHaveAccessibleName('Pip, All ears');
    await expect(page.getByRole('button', { name: 'Chat options' })).toHaveCount(0);
    await expect(page.getByTestId('new-chat')).toHaveCount(0);
    await expect(messageBox(page)).toHaveAttribute('placeholder', 'Message Pip');
    await expect(page.getByRole('button', { name: /^Model/ })).toHaveCount(0);
    bot.home = botHome({ status: 'needs_you' });
    await expect(page.getByTestId('bot-title')).toHaveAccessibleName('Pip, Needs you');
  });

  test('wakes when its face is tapped', async ({ page }) => {
    const { state } = await openBot(page, { home: botHome({ status: 'asleep' }) });
    await expect(page.getByTestId('bot-title')).toHaveAccessibleName('Pip, Asleep');
    await page.getByTestId('bot-title').click();
    await expect.poll(() => requestsOf(state, 'botWake')).toHaveLength(1);
  });

  test('weaves its work in between the messages, by time', async ({ page }) => {
    await openBot(page, {
      home: botHome({
        items: [
          botItem({ id: 'job-0', at: NOW - 100 * 60_000, app: null, summary: 'Water the plants.' }),
          botItem({ id: 'job-2', state: 'failed', summary: 'The site was down.' }),
        ],
      }),
    });
    const transcript = page.getByTestId('chat-transcript').filter({ visible: true });
    await expect(transcript.getByText('Water the plants.')).toBeVisible();
    // The web preview draws a reply's own text a moment after the rest.
    for (const reply of ['2 pm', 'I’ll shout'])
      await expect(transcript.getByText(reply)).toBeVisible();
    const words = await transcript.innerText();
    const order = ['Yesterday', 'remind me', '2 pm', 'Today', 'Water the plants.'];
    const places = [...order, 'keep an eye', 'I’ll shout', 'The site was down'].map((each) =>
      words.indexOf(each),
    );
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  test('tells the computer it was seen, once', async ({ page }) => {
    const { state, bot } = await openBot(page, { home: botHome({ unread: true }) });
    await expect.poll(() => requestsOf(state, 'botSeen').length).toBeGreaterThan(0);
    bot.home = botHome({ unread: false });
    const reads = requestsOf(state, 'botHome').length;
    await expect.poll(() => requestsOf(state, 'botHome').length, SLOW).toBeGreaterThan(reads + 1);
    const told = requestsOf(state, 'botSeen').length;
    await expect.poll(() => requestsOf(state, 'botHome').length, SLOW).toBeGreaterThan(reads + 3);
    expect(requestsOf(state, 'botSeen')).toHaveLength(told);
  });

  test('says what it does while it replies', async ({ page }) => {
    const { bot } = await openBot(page, {
      home: botHome({ status: 'working' }),
      chat: botChat([{ id: 'u9', role: 'user', text: 'any lamps?' }], 'running'),
    });
    await expect(page.getByLabel('Typing')).toBeVisible();
    bot.home = botHome({ status: 'working', doing: 'Looking at lamps' });
    await expect(page.getByText('Looking at lamps')).toBeVisible();
    await expect(page.getByLabel('Typing')).toHaveCount(0);
  });

  test('asks for the login it thinks with', async ({ page }) => {
    await openBot(page, { home: botHome({ needsLogin: true }) });
    await expect(page.getByText(/I need your Claude login to think/)).toBeVisible();
  });
});

test.describe('what it asks', () => {
  const asking = botHome({ status: 'needs_you', items: [ASKS] });

  test('shows the exact words, and a yes goes to that job', async ({ page }) => {
    const { state, bot } = await openBot(page, { home: asking });
    await expect(page.getByTestId('bot-preview')).toHaveText(ASKS.preview!);
    await expect(page.getByText('Stockroom says a lamp just came up for £12')).toBeVisible();
    // The picture is a tile beside the words it goes with.
    const picture = button(page, 'Open the picture');
    await expect(picture).toBeVisible();
    const [tile, words] = await Promise.all([
      picture.boundingBox(),
      page.getByTestId('bot-preview').boundingBox(),
    ]);
    expect(tile).toMatchObject({ width: 80, height: 80 });
    expect(words!.x).toBeGreaterThan(tile!.x + tile!.width);
    expect(words!.y - tile!.y).toBeLessThan(20);
    await button(page, 'Yes').click();
    await expect
      .poll(() => requestsOf(state, 'botDecide'))
      .toEqual([{ type: 'botDecide', id: 'job-ask', say: 'yes' }]);
    // One answer is enough, even before the computer says it moved on.
    await expect(button(page, 'Yes')).toHaveCount(0);
    bot.home = botHome({
      status: 'working',
      items: [
        { ...ASKS, state: 'running', ask: null, said: 'yes', doing: 'Writing to the seller' },
      ],
    });
    await expect(page.getByText('Writing to the seller')).toBeVisible();
    await button(page, 'Stop: Writing to the seller').click();
    await expect
      .poll(() => requestsOf(state, 'botStop'))
      .toEqual([{ type: 'botStop', id: 'job-ask' }]);
  });

  test('keeps what it has not started in a queue on the message box', async ({ page }) => {
    const queued = { ...ASKS, state: 'queued' as const, ask: null, always: null };
    const { state, bot } = await openBot(page, {
      home: botHome({
        status: 'working',
        items: [
          { ...ASKS, state: 'running', ask: null, doing: 'Writing to the seller' },
          { ...queued, id: 'job-2', title: 'List the red phone' },
          { ...queued, id: 'job-3', title: 'List the green phone' },
        ],
      }),
    });
    const queue = page.getByTestId('bot-queue');
    await expect(queue.getByText(/^2 in queue for /)).toBeVisible();
    await expect(page.getByTestId('bot-item-job-2')).toHaveCount(0);
    await shot(page, 'queue', 'dark');
    await button(page, 'Remove from queue: Stockroom: List the red phone').click();
    await expect
      .poll(() => requestsOf(state, 'botStop'))
      .toEqual([{ type: 'botStop', id: 'job-2' }]);
    bot.home = botHome({ items: [] });
    await expect(queue).toHaveCount(0);
  });

  test('says in the queue when an answer goes that waits', async ({ page }) => {
    const beginsAt = new Date(2026, 5, 10, 9, 2).getTime();
    const held = botItem({ id: 'job-held', state: 'queued', title: 'Answer Sam', beginsAt });
    await openBot(page, { home: botHome({ items: [held] }) });
    const queue = page.getByTestId('bot-queue');
    await expect(queue.getByText(/^Replies at 0?9:02/)).toBeVisible();
    await shot(page, 'held', 'dark');
  });

  test('sets when it answers people, as on the computer', async ({ page }) => {
    const replyTimes = { wait: { from: 30, to: 120 }, quiet: { from: '00:00', to: '09:00' } };
    const { state } = await openBot(page, {
      home: botHome({ replyTimes }),
      respond: (input) => (input.type === 'botReplies' ? { ok: true } : undefined),
    });
    await button(page, 'Customize').click();
    const box = (name: string) => page.getByRole('textbox', { name });
    await expect(box('Shortest wait')).toHaveValue('30');
    await expect(box('Quiet until')).toHaveValue('09:00');
    await expect(page.getByText(/^When an app has it answer/)).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(400);
    await shot(page, 'customize', 'dark');
    await box('Quiet until').fill('1030');
    await box('Longest wait').fill('300');
    await page.getByRole('switch', { name: 'Quiet hours' }).click();
    const times = () => requestsOf(state, 'botReplies').map((input) => input.times);
    await expect.poll(times).toEqual([
      { ...replyTimes, quiet: { from: '00:00', to: '10:30' } },
      { wait: { from: 30, to: 300 }, quiet: { from: '00:00', to: '10:30' } },
      { wait: { from: 30, to: 300 }, quiet: null },
    ]);
    await expect(box('Quiet from')).toHaveCount(0);
    // Typed, and closed without leaving the box first.
    await box('Shortest wait').fill('60');
    await button(page, 'Done').click();
    await expect.poll(times).toHaveLength(4);
    expect(times()[3]).toEqual({ wait: { from: 60, to: 300 }, quiet: null });
  });

  test('shows messages before they go, when the owner wants that', async ({ page }) => {
    const replyTimes = { wait: { from: 30, to: 120 }, quiet: null };
    let fails = false;
    const { state } = await openBot(page, {
      home: botHome({ replyTimes, asksToSend: false }),
      respond: (input) => {
        if (input.type !== 'botAsksToSend') return undefined;
        return fails ? new Error('Your computer is asleep.') : { ok: true };
      },
    });
    await button(page, 'Customize').click();
    const showFirst = page.getByRole('switch', { name: 'Show me messages first' });
    await expect(showFirst).not.toBeChecked();
    await showFirst.click();
    await expect(showFirst).toBeChecked();
    await expect
      .poll(() => requestsOf(state, 'botAsksToSend'))
      .toEqual([{ type: 'botAsksToSend', on: true }]);
    await page.waitForTimeout(400);
    await shot(page, 'show-first', 'dark');
    // A change that did not reach the computer is not shown as made.
    fails = true;
    await showFirst.click();
    await expect(page.getByText('Your computer is asleep.')).toBeVisible();
    await expect(showFirst).toBeChecked();
  });

  test('lists what is coming up, and removes it once they are sure', async ({ page }) => {
    const replyTimes = { wait: { from: 30, to: 120 }, quiet: null };
    const plants = {
      id: 't1',
      title: 'Water the plants',
      nextAt: null,
      isOwn: false,
      isWatching: false,
    };
    const lamps = {
      id: 't2',
      title: 'Look for a lamp',
      nextAt: NOW,
      isOwn: false,
      isWatching: true,
    };
    const own = {
      ...lamps,
      id: 't3',
      title: 'Ask about the sofa',
      isOwn: true,
      isWatching: false,
      nextAt: 1,
    };
    let fails = true;
    const { state, bot } = await openBot(page, {
      home: botHome({ replyTimes, comingUp: [plants, lamps, own] }),
      respond: (input) => {
        if (input.type !== 'botRemoveTask') return undefined;
        return fails ? new Error('Your computer is asleep.') : { ok: true };
      },
    });
    await button(page, 'Customize').click();
    await expect(page.getByTestId('bot-task-t1')).toContainText('Paused');
    await expect(page.getByTestId('bot-task-t2')).toContainText('Watching');
    await expect(page.getByTestId('bot-task-t3')).toContainText('I set this myself · Waiting');
    await page.waitForTimeout(400);
    await shot(page, 'coming-up', 'dark');
    // Backing out keeps it.
    page.once('dialog', (dialog) => void dialog.dismiss());
    await button(page, 'Remove: Water the plants').click();
    expect(requestsOf(state, 'botRemoveTask')).toEqual([]);
    page.on('dialog', (dialog) => void dialog.accept());
    await button(page, 'Remove: Water the plants').click();
    await expect(page.getByText('Your computer is asleep.')).toBeVisible();
    await expect(page.getByTestId('bot-task-t1')).toBeVisible();
    fails = false;
    bot.home = botHome({ replyTimes, comingUp: [lamps] });
    await button(page, 'Remove: Water the plants').click();
    await expect(page.getByTestId('bot-task-t1')).toHaveCount(0);
    expect(requestsOf(state, 'botRemoveTask').at(-1)).toEqual({ type: 'botRemoveTask', id: 't1' });
  });

  test('has no such switch with a computer that cannot do it', async ({ page }) => {
    const replyTimes = { wait: { from: 30, to: 120 }, quiet: null };
    await openBot(page, { home: botHome({ replyTimes }) });
    await button(page, 'Customize').click();
    await expect(page.getByRole('switch', { name: 'Quiet hours' })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Show me messages first' })).toHaveCount(0);
  });

  test('has nothing to customize with an older computer', async ({ page }) => {
    await openBot(page);
    await expect(button(page, 'Queue')).toBeVisible();
    await expect(button(page, 'Customize')).toHaveCount(0);
  });

  test('shows the icon of the app that asks', async ({ page }) => {
    const { state } = await openBot(page, {
      home: asking,
      respond: (input) => {
        if (input.type === 'overview')
          return {
            ...overviewFixture(),
            bot: { ...asking, chatId: 'chat-bot' },
            apps: [{ ...STOCKROOM, hasIcon: true }],
          };
        return input.type === 'appIcon' ? { image: LAMP } : undefined;
      },
    });
    await expect(page.getByTestId('bot-item-job-ask').locator('img')).toHaveCount(2);
    expect(requestsOf(state, 'appIcon')[0]).toEqual({ type: 'appIcon', id: 'stockroom' });
    await shot(page, 'icon', 'dark');
  });

  test('sends with "always" exactly what stood under it', async ({ page }) => {
    const { state } = await openBot(page, { home: asking });
    await expect(page.getByText('market.example: to message sellers for you')).toBeVisible();
    await button(page, 'Yes, always').click();
    await expect
      .poll(() => requestsOf(state, 'botAlways'))
      .toEqual([
        {
          type: 'botAlways',
          id: 'job-ask',
          shown: { sites: ['https://market.example'], why: 'to message sellers for you' },
        },
      ]);
  });

  test('offers no "always" without the rules it is a yes to', async ({ page }) => {
    await openBot(page, { home: botHome({ items: [{ ...ASKS, always: null }] }) });
    await expect(button(page, 'Yes')).toBeVisible();
    await expect(button(page, 'Yes, always')).toHaveCount(0);
  });

  test('says why an answer was refused, and reads how things stand', async ({ page }) => {
    const { state } = await openBot(page, {
      home: asking,
      respond: (input) => (input.type === 'botDecide' ? new Error('That moved on.') : undefined),
    });
    const reads = requestsOf(state, 'botHome').length;
    await button(page, 'Not now').click();
    await expect(page.getByText('That moved on.')).toBeVisible();
    expect(requestsOf(state, 'botDecide')).toEqual([
      { type: 'botDecide', id: 'job-ask', say: 'no' },
    ]);
    await expect.poll(() => requestsOf(state, 'botHome').length).toBeGreaterThan(reads);
    await expect(button(page, 'Yes')).toBeEnabled();
  });

  test('takes a typed answer to a question', async ({ page }) => {
    const question = 'Pick it up tonight, or Saturday?';
    const { state } = await openBot(page, {
      home: botHome({ items: [{ ...ASKS, state: 'needs_you', ask: 'question', question }] }),
    });
    await expect(page.getByText(question)).toBeVisible();
    await expect(page.getByTestId('bot-current-ask')).toContainText(question);
    await messageBox(page).fill('Saturday');
    await button(page, 'Send message').click();
    await expect
      .poll(() => requestsOf(state, 'sendMessage'))
      .toMatchObject([{ type: 'sendMessage', text: 'Saturday' }]);
    // The bot reads it first: it may be about something else.
    expect(requestsOf(state, 'botAnswer')).toEqual([]);
  });

  test('shows all of what a question asks to send, with the answers in sight', async ({ page }) => {
    const lines = Array.from({ length: 20 }, (_, n) => `${n + 1}. A tin of blue, please.`);
    const asks = { ...ASKS, state: 'needs_you', ask: 'question', hasPicture: false } as const;
    const { bot } = await openBot(page, { home: botHome({ status: 'needs_you', items: [] }) });
    const current = page.getByTestId('bot-current-ask');
    const show = async (job: Partial<MobileBotItem>, words: string) => {
      const preview = `To: The paint shop\n\n${words}`;
      bot.home = botHome({ status: 'needs_you', items: [{ ...asks, ...job, preview }] });
      await expect(current.getByTestId('bot-preview')).toHaveText(preview, SLOW);
    };
    const short =
      'Hi, is the blue in stock?\nI need two tins by Friday.\n\nCan I come at 5?\nThanks!';
    await show({ question: `May I send this?\nTo: The paint shop\n${short}` }, short);
    await expect(current.getByText('May I send this?', { exact: true })).toBeVisible();
    await expect(current.getByText('Show more')).toHaveCount(0);
    await expect(button(page, 'Not now')).toBeInViewport({ ratio: 1 });
    const rest = current.getByText('Scroll to see the rest');
    await expect(current.getByText('Thanks!')).toBeInViewport({ ratio: 1 });
    await expect(rest).toHaveCount(0);
    await page.screenshot({ path: 'test-results/bot-words.png' });
    const long = lines.join('\n');
    await show({ question: `May I send this?\nTo: The paint shop\n${long}` }, long);
    await expect(button(page, 'Not now')).toBeInViewport({ ratio: 1 });
    await expect(rest).toBeVisible();
    await page.screenshot({ path: 'test-results/bot-words-long.png' });
    await current.getByTestId('bot-preview').hover();
    await page.mouse.wheel(0, 2000);
    await expect(rest).toHaveCount(0);
    await expect(button(page, 'Not now')).toBeInViewport({ ratio: 1 });
    // A request with a Yes too.
    await show({ id: 'job-yes', state: 'waiting', ask: 'permission' }, long);
    for (const name of ['Yes', 'Yes, always', 'Not now'])
      await expect(button(page, name)).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: 'test-results/bot-words-yes.png' });
    // A small phone with its keyboard up: the words keep the room, and the answers come after them.
    await page.setViewportSize({ width: 375, height: 407 });
    const header = (await page.getByTestId('bot-title').boundingBox())!;
    const card = async () => (await current.boundingBox())!.y;
    await expect.poll(card).toBeGreaterThan(header.y + header.height);
    await expect(current.getByText(ASKS.title)).toBeInViewport({ ratio: 1 });
    await expect(rest).toBeVisible();
    await page.screenshot({ path: 'test-results/bot-words-small.png' });
    await current.getByTestId('bot-preview').hover();
    await page.mouse.wheel(0, 2000);
    for (const name of ['Yes', 'Yes, always', 'Not now'])
      await expect(button(page, name)).toBeInViewport({ ratio: 1 });
    await expect(rest).toHaveCount(0);
    // The keyboard goes: the answers stand below the words again.
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(button(page, 'Not now')).toBeInViewport({ ratio: 1 });
    await current.getByTestId('bot-preview').hover();
    await page.mouse.wheel(0, -2000);
    await expect(rest).toBeVisible();
    await expect(button(page, 'Not now')).toBeInViewport({ ratio: 1 });
  });

  test('sends the words that stand there with one press, unless they changed', async ({ page }) => {
    const asks = { ...ASKS, state: 'needs_you', ask: 'question', hasPicture: false } as const;
    const ask = {
      ...asks,
      question: 'May I send this?',
      preview: 'To: The paint shop\n\nIs it in?',
    };
    let hasMoved = true;
    const { state, bot } = await openBot(page, {
      home: botHome({ status: 'needs_you', items: [ask] }),
      respond: (input) => {
        if (input.type !== 'botAnswer') return undefined;
        return hasMoved ? new Error('This job has moved on.') : { ok: true };
      },
    });
    const yes = button(page, 'Yes, send it');
    const answer = { type: 'botAnswer', id: ask.id, text: 'Yes, send it' };
    await yes.click();
    await expect(page.getByText('This job has moved on.')).toBeVisible();
    const words = 'To: The paint shop\n\nIs it in on Monday?';
    bot.home = botHome({ status: 'needs_you', items: [{ ...ask, preview: words }] });
    await expect(page.getByTestId('bot-current-ask').getByTestId('bot-preview')).toHaveText(
      words,
      SLOW,
    );
    hasMoved = false;
    await yes.click();
    await expect
      .poll(() => requestsOf(state, 'botAnswer'))
      .toEqual([
        { ...answer, shown: ask.preview },
        { ...answer, shown: words },
      ]);
    // Nothing to send, so nothing to say that yes to.
    bot.home = botHome({
      status: 'needs_you',
      items: [{ ...ask, id: 'job-2', question: 'Which blue?', preview: null }],
    });
    await expect(page.getByText('Which blue?')).toBeVisible(SLOW);
    await expect(yes).toHaveCount(0);
  });

  test('a double tap answers one card, not also the one that takes its place', async ({ page }) => {
    const asks = { ...ASKS, state: 'needs_you', ask: 'question', hasPicture: false } as const;
    const one = { ...asks, id: 'one', question: 'Send this?', preview: 'To: Anna\n\nAt 5?' };
    const two = { ...asks, id: 'two', question: 'And this?', preview: 'To: Ben\n\nI quit.' };
    const { state, bot } = await openBot(page, {
      home: botHome({ status: 'needs_you', items: [one, two] }),
      respond: (input) => {
        if (input.type !== 'botAnswer') return undefined;
        bot.home = { ...bot.home, items: bot.home.items.filter(({ id }) => id !== input.id) };
        return { ok: true };
      },
    });
    const yes = button(page, 'Yes, send it');
    await expect(yes).toBeEnabled();
    const { x, y } = (await yes.boundingBox())!;
    await page.mouse.click(x + 40, y + 20);
    // As soon as the next one stands there, which is well within a double tap.
    await expect(page.getByTestId('bot-current-ask').getByText('And this?')).toBeVisible();
    await page.mouse.click(x + 40, y + 20);
    await page.waitForTimeout(300);
    const answer = { type: 'botAnswer', text: 'Yes, send it' };
    expect(requestsOf(state, 'botAnswer')).toEqual([{ ...answer, id: 'one', shown: one.preview }]);
    await yes.click();
    await expect
      .poll(() => requestsOf(state, 'botAnswer').at(-1))
      .toEqual({ ...answer, id: 'two', shown: two.preview });
  });

  test('a double tap takes one job out of the queue', async ({ page }) => {
    const items = ['a', 'b', 'c'].map((id) => botItem({ id, state: 'queued', title: id }));
    const { state, bot } = await openBot(page, {
      home: botHome({ items }),
      respond: (input) => {
        if (input.type !== 'botStop') return undefined;
        bot.home = { ...bot.home, items: bot.home.items.filter(({ id }) => id !== input.id) };
        return { ok: true };
      },
    });
    const remove = page.getByTestId('bot-queue').getByRole('button', { name: /^Remove/ });
    await expect(remove).toHaveCount(3);
    const { x, y } = (await remove.first().boundingBox())!;
    await page.mouse.click(x + 10, y + 10);
    await expect(remove).toHaveCount(2);
    // The rows close up under the finger when it was not the last.
    const next = (await remove.first().boundingBox())!;
    await page.mouse.click(next.x + 10, next.y + 10);
    await page.waitForTimeout(300);
    expect(requestsOf(state, 'botStop')).toHaveLength(1);
  });

  test('its answers can be reached with jobs queued, a draft and the keyboard up', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const lines = Array.from({ length: 12 }, (_, n) => `${n + 1}. A tin of blue, please.`);
    const preview = `To: The paint shop\n\n${lines.join('\n')}`;
    const ask = { ...ASKS, state: 'needs_you', ask: 'question', hasPicture: false } as const;
    const long = { ...ask, question: 'May I send this?', preview };
    const queued = ['a', 'b', 'c', 'd'].map((id) => botItem({ id, state: 'queued', title: id }));
    const { bot } = await openBot(page, { home: botHome({ status: 'needs_you', items: [long] }) });
    const current = page.getByTestId('bot-current-ask');
    const words = current.getByTestId('bot-preview');
    // What an iPhone 14 and an SE have left above the keyboard.
    for (const size of [
      { width: 390, height: 566 },
      { width: 375, height: 492 },
    ]) {
      await page.setViewportSize(size);
      for (const count of [0, 2, 4])
        for (const draft of ['', 'one\ntwo\nthree', 'one\ntwo\nthree\nfour\nfive\nsix']) {
          bot.home = botHome({ status: 'needs_you', items: [long, ...queued.slice(0, count)] });
          if (count) await expect(page.getByText(`${count} in queue`)).toBeVisible(SLOW);
          await messageBox(page).fill(draft);
          await test.step(`${size.height} high, ${count} queued, ${draft.length} typed`, async () => {
            const top = await current.boundingBox();
            expect(top!.y).toBeGreaterThan(0);
            await words.hover();
            await page.mouse.wheel(0, -4000);
            await expect(current.getByText(ASKS.app!.name)).toBeInViewport({ ratio: 1 });
            await page.mouse.wheel(0, 4000);
            for (const name of ['Yes, send it', 'Not now'])
              await expect(button(page, name)).toBeInViewport({ ratio: 1 });
            await expect(
              page.getByRole('button', { name: /^Send message$|^Voice mode$/ }).last(),
            ).toBeInViewport({ ratio: 1 });
          });
        }
      await page.screenshot({ path: `test-results/bot-queue-draft-${size.height}.png` });
    }
  });

  test('the queue shows its jobs in a sheet where there is no room for them', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 492 });
    const lines = Array.from({ length: 12 }, (_, n) => `${n + 1}. A tin of blue, please.`);
    const preview = `To: The paint shop\n\n${lines.join('\n')}`;
    const ask = { ...ASKS, state: 'needs_you', ask: 'question', hasPicture: false } as const;
    const long = { ...ask, question: 'May I send this?', preview };
    const queued = ['a', 'b'].map((id) => botItem({ id, state: 'queued', title: id }));
    const { state, bot } = await openBot(page, {
      home: botHome({ status: 'needs_you', items: [long, ...queued] }),
      respond: (input) => {
        if (input.type !== 'botStop') return undefined;
        bot.home = { ...bot.home, items: bot.home.items.filter(({ id }) => id !== input.id) };
        return { ok: true };
      },
    });
    const queue = page.getByTestId('bot-queue');
    const title = queue.getByRole('button', { name: /^2 in queue/ });
    await expect(title).toBeVisible();
    await expect(queue.getByRole('button', { name: /^Remove/ }).first()).not.toBeInViewport();
    await title.click();
    const sheet = page.getByRole('dialog');
    const remove = sheet.getByRole('button', { name: /^Remove from queue/ });
    await expect(remove).toHaveCount(2);
    await expect(remove.first()).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(400);
    await shot(page, 'queue-sheet', 'dark');
    await remove.first().click();
    await expect(remove).toHaveCount(1);
    expect(requestsOf(state, 'botStop')).toEqual([{ type: 'botStop', id: 'a' }]);
    await sheet.getByRole('button', { name: 'Done' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(queue.getByText(/^1 in queue/)).toBeVisible();
  });

  test('a press on the queue as it appears shows its jobs all the same', async ({ page }) => {
    await page.addInitScript(() => {
      // Pressed in the same moment it is drawn, before its room is measured.
      const seen = new MutationObserver(() => {
        const title = document.querySelector<HTMLElement>('[data-testid="bot-queue"] button');
        if (!title) return;
        seen.disconnect();
        title.click();
      });
      seen.observe(document, { childList: true, subtree: true });
    });
    const items = ['a', 'b'].map((id) => botItem({ id, state: 'queued', title: id }));
    await openBot(page, { home: botHome({ items }) });
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('button', { name: /^Remove from queue/ })).toHaveCount(2);
  });

  test('a yes never stands there without some of what it sends', async ({ page }) => {
    const ask = { ...ASKS, state: 'needs_you', ask: 'question', hasPicture: false } as const;
    const question = `May I send this? ${'It answers the one they sent us on Monday. '.repeat(4)}`;
    const preview = `To: The paint shop\n\nFIRST WORDS\n${'More.\n'.repeat(20)}`;
    await openBot(page, {
      home: botHome({ status: 'needs_you', items: [{ ...ask, question, preview }] }),
    });
    const box = page.getByTestId('bot-current-ask').getByTestId('bot-preview');
    await expect(box).toBeVisible(SLOW);
    for (const height of [844, 667, 566, 492, 440]) {
      await page.setViewportSize({ width: 375, height });
      await page.waitForTimeout(300);
      const yes = await seen(button(page, 'Yes, send it'));
      if (yes > 0) expect(await seen(box), `${height} high`).toBeGreaterThan(40);
    }
  });

  test('a short question stays there however little room the keyboard leaves', async ({ page }) => {
    const question = 'Should the hold be until 21 or 28 January?';
    const ask = {
      ...ASKS,
      state: 'needs_you',
      ask: 'question',
      hasPicture: false,
      app: null,
      preview: null,
      question,
    } as const;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await openBot(page, { home: botHome({ status: 'needs_you', items: [ask] }) });
    const current = page.getByTestId('bot-current-ask');
    await expect(current.getByText(question)).toBeVisible(SLOW);
    for (let height = 455; height >= 400; height -= 5) {
      await page.setViewportSize({ width: 375, height });
      await expect(current.getByText(question)).toBeInViewport({ ratio: 1 });
    }
    await page.screenshot({ path: 'test-results/bot-words-short.png' });
    expect(errors).toEqual([]);
  });

  test('sends the person to the computer for what needs its page', async ({ page }) => {
    await openBot(page, {
      home: botHome({
        items: [{ ...ASKS, state: 'needs_you', ask: 'sign_in', question: 'I’m signed out there.' }],
      }),
    });
    await expect(page.getByText('Sign in on your computer, and I’ll carry on.')).toBeVisible();
    await expect(button(page, 'Not now')).toBeVisible();
    await expect(button(page, 'Yes')).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: /^Answer/ })).toHaveCount(0);
  });
});

test('advances same-title questions one at a time and shows later questions by their text', async ({
  page,
}) => {
  const questions = ['Does the blue shop need it?', 'Does the red shop need it?'];
  const items = questions.map((question, n) =>
    botItem({
      id: `shop-${n}`,
      title: 'Check the shop',
      state: 'needs_you',
      ask: 'question',
      question,
    }),
  );
  const { state, bot } = await openBot(page, { home: botHome({ status: 'needs_you', items }) });
  const current = page.getByTestId('bot-current-ask');
  await expect(current).toContainText('1 of 2');
  await expect(current).toContainText(questions[0]);
  await expect(page.getByText(`Next: ${questions[1]}`)).toBeVisible();
  await expect(page.getByTestId('bot-item-shop-0')).toHaveCount(1);
  await expect(page.getByRole('textbox', { name: /^Answer:/ })).toHaveCount(0);
  bot.home = botHome({ status: 'needs_you', items: [{ ...items[0], state: 'running' }, items[1]] });
  await expect(current).toContainText(questions[1]);
  await expect(current).not.toContainText('1 of 2');
  await button(page, 'Not now').click();
  await expect
    .poll(() => requestsOf(state, 'botDecide'))
    .toEqual([{ type: 'botDecide', id: 'shop-1', say: 'no' }]);
});

test('shows all that a card behind the first would do, as "yes, both" is a yes to it', async ({
  page,
}) => {
  const words = (what: string) =>
    `When: every day at 09:00\nUses: shop.example\nWhat I do: Look for a new ${what}.`;
  const items = ['chair', 'rug'].map((what, n) =>
    botItem({
      id: `own-${n}`,
      app: null,
      title: `Set up “New ${what}”`,
      state: 'waiting',
      ask: 'permission',
      preview: words(what),
    }),
  );
  await openBot(page, { home: botHome({ status: 'needs_you', items }) });
  const first = page.getByTestId('bot-current-ask');
  await expect(first.getByTestId('bot-preview')).toHaveText(words('chair'));
  const later = page.getByTestId('bot-item-own-1');
  await expect(later.getByTestId('bot-preview')).toHaveText(words('rug'));
  // Not behind the first one: nobody can agree to what they can't see.
  await expect
    .poll(async () => {
      const [words, card] = await Promise.all([
        later.getByTestId('bot-preview').boundingBox(),
        first.boundingBox(),
      ]);
      return words && card && Math.round(card.y - words.y - words.height);
    })
    .toBeGreaterThanOrEqual(0);
  await expect(button(page, 'Yes')).toHaveCount(1);
  await shot(page, 'two-cards', 'dark');
});

test.describe('what it opens on', () => {
  /** Enough talk to fill a screen before and after what began in the middle of it. */
  const talk = Array.from({ length: 40 }, (_, n) =>
    n % 2
      ? { id: `a${n}`, role: 'assistant', text: `Sure, ${n}.`, at: NOW - (60 - n) * 60_000 }
      : { id: `u${n}`, role: 'user', text: `And what of ${n}?` },
  ).map((message) => ({ ...message, parts: [{ type: 'text' as const, text: message.text }] }));
  const long = botChat(talk);
  const began = NOW - 44.5 * 60_000;
  const question = 'What price?';
  const waits: MobileBotItem = {
    ...ASKS,
    at: began,
    state: 'needs_you',
    ask: 'question',
    question,
  };
  const result = botItem({ at: began, summary: 'Found one for £12.' });
  const latest = (page: Page) => page.getByText('Sure, 39.');

  test('keeps the question above the message box, even when it began far up the chat', async ({
    page,
  }) => {
    const { bot } = await openBot(page, {
      chat: long,
      home: botHome({ status: 'needs_you', items: [{ ...waits, hasPicture: false }] }),
    });
    await expect(page.getByText(question)).toBeInViewport();
    await expect(latest(page)).toBeInViewport();
    // A tap there leaves it there, also when the chat grows.
    const field = messageBox(page);
    await field.click();
    bot.home = botHome({
      status: 'needs_you',
      items: [{ ...waits, hasPicture: false }, botItem({ id: 'job-9', summary: 'Also done.' })],
    });
    await expect(page.getByText('Also done.')).toBeAttached(SLOW);
    await expect(field).toBeInViewport();
    await expect(page.getByTestId('bot-current-ask')).toBeInViewport();
    // And its face leads back to it.
    await page.getByTestId('bot-title').click();
    await expect(page.getByText(question)).toBeInViewport();
  });

  test('is the newest result they have not seen, else the end', async ({ page }) => {
    const { bot } = await openBot(page, {
      chat: long,
      home: botHome({ unread: true, news: result.id, items: [result] }),
    });
    await expect(page.getByText('Found one for £12.')).toBeInViewport();
    bot.home = botHome({ items: [result] });
    await page.getByRole('link', { name: /back/i }).click();
    // Longer than an answer is kept without asking again.
    await page.waitForTimeout(3_500);
    await row(page).click();
    await expect(latest(page)).toBeInViewport();
    await expect(page.getByText('Found one for £12.')).not.toBeInViewport();
  });
});

test.describe('without its row', () => {
  for (const [name, overview] of [
    ['before the overview', () => new Promise(() => {})],
    ['when the overview fails', () => new Error('No.')],
  ] as const)
    test(`is its chat at once, ${name}`, async ({ page }) => {
      let answers = true;
      const profile = { name: 'Momo', body: 'pebble', colour: 'sky', hat: 'none' } as const;
      const home = botHome({ profile, status: 'needs_you', items: [ASKS] });
      const { state } = await openBot(page, {
        home,
        chat: { ...botChat(), bot: profile },
        respond: (input) => (input.type === 'overview' && !answers ? overview() : undefined),
      });
      await expect(button(page, 'Yes')).toBeVisible();
      // The next launch opens the last chat by itself, which knows no more of it than an alert does.
      answers = false;
      state.requests.length = 0;
      await page.reload();
      await expect(page.getByTestId('bot-title')).toHaveAccessibleName('Momo, Needs you');
      await expect(button(page, 'Yes')).toBeVisible();
      await expect(messageBox(page)).toHaveAttribute('placeholder', 'Message Momo');
      await expect(page.getByRole('button', { name: 'Chat options' })).toHaveCount(0);
      expect(requestsOf(state, 'overview').length).toBeGreaterThan(0);
    });
});

test.describe('how it went', () => {
  test('shows a result with its picture, full size on a tap', async ({ page }) => {
    const { state } = await openBot(page, {
      home: botHome({
        items: [
          botItem({
            summary: 'It’s yours for £12.',
            hasPicture: true,
            proofLink: 'https://market.example/lamp',
          }),
        ],
      }),
    });
    await expect(page.getByText('It’s yours for £12.')).toBeVisible();
    const card = page.getByTestId('bot-result-job-1');
    // Its title is what the bot was asked to do, so here it would read as an order to the owner
    await expect(card.getByText('Done', { exact: true })).toBeVisible();
    await expect(card.getByText('Message the seller')).toHaveCount(0);
    await expect(card.getByRole('link', { name: 'See it' })).toBeVisible();
    await button(page, 'Open the picture').click();
    await expect(button(page, 'Close picture')).toBeVisible();
    await button(page, 'Close picture').click();
    await expect(button(page, 'Close picture')).toHaveCount(0);
    expect(requestsOf(state, 'botPicture')).toHaveLength(1);
  });

  test('is a card with only a link too', async ({ page }) => {
    await openBot(page, {
      home: botHome({ items: [botItem({ proofLink: 'https://market.example/lamp' })] }),
    });
    const card = page.getByTestId('bot-result-job-1');
    await expect(card).toHaveText(/^Done.*See it/);
    await expect(card.getByRole('button')).toHaveCount(0);
  });

  test('says where a picture is that it cannot show', async ({ page }) => {
    await openBot(page, {
      home: botHome({ status: 'needs_you', items: [ASKS] }),
      respond: (input) => (input.type === 'botPicture' ? { image: null } : undefined),
    });
    await expect(page.getByText('There’s a picture. See it on your computer.')).toBeVisible();
    await expect(button(page, 'Yes')).toBeVisible();
  });

  test('says so too when the phone cannot read it', async ({ page }) => {
    await openBot(page, {
      home: botHome({ status: 'needs_you', items: [ASKS] }),
      respond: (input) =>
        input.type === 'botPicture' ? { image: 'data:image/webp;base64,AAAA' } : undefined,
    });
    await expect(page.getByText('There’s a picture. See it on your computer.')).toBeVisible();
  });

  test('fetches only the newest pictures unasked', async ({ page }) => {
    const items = [1, 2, 3, 4].map((n) =>
      botItem({ id: `job-${n}`, at: NOW - (10 - n) * 60_000, hasPicture: true }),
    );
    const { state } = await openBot(page, { home: botHome({ items }) });
    await expect(button(page, 'Open the picture')).toHaveCount(3);
    await button(page, 'Show picture').click();
    await expect(button(page, 'Open the picture')).toHaveCount(4);
    expect(requestsOf(state, 'botPicture').at(-1)).toEqual({ type: 'botPicture', id: 'job-1' });
  });

  test('tries a failed job again', async ({ page }) => {
    const { state } = await openBot(page, {
      home: botHome({ items: [botItem({ state: 'failed', summary: 'The site was down.' })] }),
    });
    await expect(
      page.getByText('I couldn’t finish “Message the seller”. The site was down.'),
    ).toBeVisible();
    await button(page, 'Try again').click();
    await expect
      .poll(() => requestsOf(state, 'botRetry'))
      .toEqual([{ type: 'botRetry', id: 'job-1' }]);
  });

  test('shows what an app told as its own words, with nothing to do about it', async ({ page }) => {
    const news = botItem({ isNews: true, title: 'You bought a lamp', summary: 'A lamp for £12' });
    await openBot(page, { home: botHome({ items: [news], news: news.id }) });
    const item = page.getByTestId('bot-item-job-1');
    await expect(item).toContainText('Stockroom says');
    await expect(item).toContainText('A lamp for £12');
    await expect(item.getByRole('button')).toHaveCount(0);
    await shot(page, 'news', 'dark');
  });

  test('shows every photo that came with news', async ({ page }) => {
    const news = botItem({
      isNews: true,
      summary: 'A lamp for £12',
      hasPicture: true,
      photoCount: 3,
    });
    const { state } = await openBot(page, { home: botHome({ items: [news] }) });
    for (const number of [1, 2, 3])
      await expect(button(page, `Open picture ${number} of 3`)).toBeVisible();
    await expect
      .poll(() => requestsOf(state, 'botPicture').map((each) => ('index' in each ? each.index : 0)))
      .toEqual([0, 1, 2]);
    await shot(page, 'news-photos', 'dark');
    await button(page, 'Open picture 2 of 3').click();
    await expect(button(page, 'Close picture')).toBeVisible();
  });

  test('says what it last found under the news, outside the app’s words', async ({ page }) => {
    const found = 'What I last found, Wednesday 10 Jun: The lamp has sold.';
    const news = botItem({ isNews: true, title: 'Lamp', summary: 'A lamp for £12', found });
    await openBot(page, { home: botHome({ items: [news], news: news.id }) });
    await expect(
      page.getByTestId('bot-item-job-1').getByText(found, { exact: true }),
    ).toBeVisible();
    await shot(page, 'news-found', 'dark');
  });

  test('opens only a web page as proof', async ({ page }) => {
    await openBot(page, {
      home: botHome({ items: [botItem({ summary: 'Done.', proofLink: 'javascript:alert(1)' })] }),
    });
    await expect(page.getByText('Done.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'See it' })).toHaveCount(0);
    await expect(page.getByTestId('bot-result-job-1')).toHaveCount(0);
  });
});

for (const scheme of ['dark', 'light'] as const)
  test(`review screenshots, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const profile = { name: 'Pip', body: 'pebble', colour: 'coral', hat: 'beanie' } as const;
    const { bot } = await openWithBot(page, {
      home: botHome({
        profile,
        status: 'needs_you',
        lastLine: 'Stockroom asks: Message the seller',
        unread: true,
        items: [
          botItem({ id: 'job-0', at: NOW - 100 * 60_000, app: null, summary: 'Water the plants.' }),
          botItem({
            id: 'job-2',
            at: NOW - 60 * 60_000,
            says: 'you bought a lamp',
            summary: 'It’s listed for £30.',
            hasPicture: true,
            proofLink: 'https://market.example/lamp',
          }),
          ASKS,
        ],
      }),
    });
    await openHistory(page);
    await expect(page.getByTestId('bot-needs-you')).toBeVisible();
    await shot(page, 'list', scheme);
    await row(page).click();
    await expect(button(page, 'Open the picture')).toHaveCount(2);
    await page.waitForTimeout(700);
    await shot(page, 'asks', scheme);
    const { items } = bot.home;
    bot.home = {
      ...bot.home,
      items: [
        ...items.slice(0, 2),
        { ...ASKS, state: 'running', ask: null, said: 'always', doing: 'Writing to the seller' },
        {
          ...ASKS,
          id: 'job-3',
          at: NOW - 60_000,
          state: 'needs_you',
          ask: 'sign_in',
          says: null,
          hasPicture: false,
          question: 'I’m signed out there.',
        },
        {
          ...ASKS,
          id: 'job-4',
          at: NOW - 50_000,
          state: 'needs_you',
          ask: 'question',
          says: null,
          hasPicture: false,
          question: 'Tonight, or Saturday?',
        },
        botItem({ id: 'job-5', at: NOW - 40_000, state: 'failed', summary: 'The site was down.' }),
      ],
    };
    await expect(page.getByText('Writing to the seller')).toBeVisible();
    await page.waitForTimeout(700);
    await shot(page, 'work', scheme);
    // What waits comes first in its face, so nothing may wait for this one.
    bot.home = { ...bot.home, status: 'working', items: bot.home.items.slice(0, 3) };
    await expect(page.getByTestId('bot-title')).toHaveAccessibleName('Pip, Working');
    await scrollTranscript(page, 0);
    await shot(page, 'talk', scheme);
  });

for (const scheme of ['dark', 'light'] as const)
  test(`review screenshots of the hello, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const profile = { name: 'Pip', body: 'pebble', colour: 'sky', hat: 'none' } as const;
    await openBot(page, { home: botHome({ profile, lastLine: null }), chat: botChat([]) });
    await expect(page.getByRole('heading', { name: 'Hi, I’m Pip.' })).toBeVisible();
    await page.waitForTimeout(700);
    await shot(page, 'hello', scheme);
  });
