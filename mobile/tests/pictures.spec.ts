import { expect, test, type Page } from '@playwright/test';
import type { MobileChatDetail, MobileMessagePart } from '@frink/shared/types/remote/mobile';
import { UNKNOWN_REQUEST, openApp, type AppState } from './fixtures/app';
import { botChat, openWithBot } from './fixtures/bot';
import { changeChat, conversation, openChat, requestsOf } from './fixtures/chat';
import { openHistory } from './fixtures/navigation';
import { lampPicture, own, pictureChip, reply } from './fixtures/pictures';

declare global {
  interface Window {
    /** What the page handed to the share sheet. */
    shared?: ShareData[];
  }
}

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).filter({ visible: true });
const asked = (state: AppState) => requestsOf(state, 'chatPicture').map(({ picture }) => picture);
const text = (words: string) => ({ type: 'text' as const, text: words });

const SQUARE = lampPicture(800, 800);
const TALL = lampPicture(600, 1200, 'e8dccb');
const answers =
  (pictures: Record<string, string | null>): AppState['respond'] =>
  (input) =>
    input.type === 'chatPicture' ? { image: pictures[String(input.picture)] ?? null } : undefined;

const MADE = conversation({
  messages: [
    own('ask', 'Put this lamp on a clean table', pictureChip('Image', 'part:1:ask')),
    reply(
      'done',
      text('Here it is on an oak table.'),
      pictureChip('Picture · Codex', 'made:lamp01.picture.png'),
      text('Want a darker wall?'),
    ),
  ],
});
const PICTURES = { 'part:1:ask': TALL, 'made:lamp01.picture.png': SQUARE };

/** A chat of five replies, each with one picture. */
const FIVE: MobileChatDetail = conversation({
  messages: [1, 2, 3, 4, 5].map((n) =>
    reply(`r${n}`, text(`Try ${n}`), pictureChip(`Picture ${n}`, `made:try${n}`)),
  ),
});
const five = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`made:try${n}`, SQUARE]));

test.describe('a picture in a chat', () => {
  test('shows between the words, in its own shape, and opens', async ({ page }) => {
    const state = await openApp(page, { data: { chat: MADE }, respond: answers(PICTURES) });
    await openChat(page);
    const mine = page.getByTestId('message-ask').getByRole('button');
    const made = page.getByTestId('message-done').getByRole('button', { name: 'Open the picture' });
    await expect(made.locator('img')).toHaveCount(1);
    await expect(mine.locator('img')).toHaveCount(1);
    const [tall, square, before, after] = await Promise.all([
      mine.boundingBox(),
      made.boundingBox(),
      page.getByText('Here it is on an oak table.').boundingBox(),
      page.getByText('Want a darker wall?').boundingBox(),
    ]);
    expect(square!.width).toBeCloseTo(square!.height, 0);
    expect(tall).toMatchObject({ width: 160, height: 320 });
    expect(before!.y).toBeLessThan(square!.y);
    expect(after!.y).toBeGreaterThan(square!.y + square!.height - 1);
    await made.click();
    await expect(button(page, 'Close picture')).toBeVisible();
    await button(page, 'Close picture').click();
    await expect(button(page, 'Close picture')).toHaveCount(0);
    expect(asked(state).sort()).toEqual(['made:lamp01.picture.png', 'part:1:ask']);
    expect(requestsOf(state, 'chatPicture')[0]).toMatchObject({
      chatId: 'chat-1',
      subChatId: 'sub-1',
    });
  });

  test('has its words under it, and a photo of yours has none', async ({ page }) => {
    const under = (chip: MobileMessagePart, caption: string) => ({ ...chip, caption });
    const messages = [
      own('ask', 'Try both', pictureChip('Image', 'part:1:ask')),
      reply(
        'done',
        under(pictureChip('Before · localhost:3000', 'made:before'), 'Before'),
        under(pictureChip('After · localhost:3000', 'made:after'), 'After · 12% changed'),
      ),
    ];
    await openApp(page, {
      data: { chat: conversation({ messages }) },
      respond: answers({ 'part:1:ask': TALL, 'made:before': SQUARE, 'made:after': SQUARE }),
    });
    await openChat(page);
    const done = page.getByTestId('message-done');
    await expect(done.locator('img')).toHaveCount(2);
    const [picture, words] = await Promise.all([
      done.getByRole('button').last().boundingBox(),
      done.getByText('After · 12% changed', { exact: true }).boundingBox(),
    ]);
    expect(words!.y).toBeGreaterThan(picture!.y + picture!.height - 1);
    await expect(done.getByText('Before', { exact: true })).toBeVisible();
    await expect(page.getByTestId('message-ask')).toHaveText('Try both');
    await done.getByText('After · 12% changed').scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'test-results/pictures-captions.png' });
  });

  test('is shared as it is, and a browser that cannot share says nothing', async ({ page }) => {
    await page.addInitScript(() => {
      const shared: ShareData[] = [];
      Object.assign(window, { shared });
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async (content: ShareData) => void shared.push(content),
      });
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await openApp(page, { data: { chat: MADE }, respond: answers(PICTURES) });
    await openChat(page);
    await page.getByTestId('message-done').getByRole('button').first().click();
    await button(page, 'Share picture').click();
    const shared = () => page.evaluate(() => window.shared);
    await expect.poll(shared).toEqual([expect.objectContaining({ url: SQUARE })]);
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined }),
    );
    await button(page, 'Share picture').click();
    await page.waitForTimeout(300);
    await expect(button(page, 'Close picture')).toBeVisible();
    expect(await shared()).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test('comes unasked for the newest three, and once', async ({ page }) => {
    const state = await openApp(page, { data: { chat: FIVE }, respond: answers(five) });
    await openChat(page);
    await expect(button(page, 'Open the picture').locator('img')).toHaveCount(3);
    expect(asked(state).sort()).toEqual(['made:try3', 'made:try4', 'made:try5']);
    await button(page, 'Show picture: Picture 2').click();
    await expect(button(page, 'Open the picture').locator('img')).toHaveCount(4);
    expect(asked(state).at(-1)).toBe('made:try2');
    // Leaving and coming back draws what is still in memory.
    await page.getByRole('link', { name: /back/i }).click();
    await page.getByTestId('chat-row-chat-1').click();
    await expect(button(page, 'Open the picture').locator('img')).toHaveCount(4);
    await expect(button(page, 'Show picture: Picture 1')).toBeAttached();
    expect(asked(state)).toHaveLength(4);
  });

  test('is a name when the computer is older', async ({ page }) => {
    const state = await openApp(page, {
      data: {
        chat: conversation({
          messages: [reply('done', pictureChip('Picture · Codex'), text('Here it is.'))],
        }),
      },
    });
    await openChat(page);
    await expect(page.getByLabel('Image: Picture · Codex')).toBeVisible();
    await expect(
      page.getByTestId('message-done').getByRole('button', { name: /picture/i }),
    ).toHaveCount(0);
    expect(asked(state)).toEqual([]);
  });

  test('is a name to tap when it did not come, and a name alone when it is gone', async ({
    page,
  }) => {
    let answer: typeof UNKNOWN_REQUEST | { image: string | null } = UNKNOWN_REQUEST;
    await openApp(page, {
      data: { chat: MADE },
      respond: (input) => (input.type === 'chatPicture' ? answer : undefined),
    });
    await openChat(page);
    const made = page.getByTestId('message-done');
    const again = made.getByRole('button', { name: 'Show picture: Picture · Codex' });
    await expect(again).toBeVisible();
    answer = { image: null };
    await again.click();
    await expect(made.getByLabel('Image: Picture · Codex')).toBeVisible();
    await expect(again).toHaveCount(0);
  });

  test('just sent shows from this phone, also once the computer has it', async ({ page }) => {
    const state = await openApp(page, {
      data: { chat: conversation({ messages: [] }) },
      respond: answers({}),
    });
    await openChat(page);
    await button(page, 'Attach').click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('radio', { name: 'Files', exact: true }).click();
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: 40, height: 40 } });
    await (await chooser).setFiles({ name: 'lamp.png', mimeType: 'image/png', buffer: png });
    await expect.poll(() => requestsOf(state, 'upload').length).toBe(1);
    await expect(button(page, 'Send message')).toBeEnabled();
    await button(page, 'Send message').click();
    const photo = button(page, 'Open the picture').locator('img');
    await expect(photo).toHaveCount(1);
    await expect.poll(() => requestsOf(state, 'sendMessage').length).toBe(1);
    // A send watches the chat anew, and only a watch that is open hears of a change.
    await expect.poll(() => state.watches.length).toBe(2);
    const id = String(requestsOf(state, 'sendMessage')[0].requestId);
    const saved = own(id, 'Sell this lamp', pictureChip('Image', `part:1:${id}`));
    changeChat(state, conversation({ messages: [saved] }));
    await expect(page.getByText('Sell this lamp')).toBeVisible();
    await expect(photo).toHaveCount(1);
    expect(asked(state)).toEqual([]);
  });
});

const BOT = botChat([
  own('sent', 'Put this on a clean table', pictureChip('lamp.jpg', 'sent:1a2b3c4d-lamp.jpg')),
  reply(
    'made',
    text('Done. Every scratch is still there.'),
    pictureChip('Picture · Codex', 'made:lamp01.picture.png'),
  ),
]);
const BOT_PICTURES = { 'sent:1a2b3c4d-lamp.jpg': TALL, 'made:lamp01.picture.png': SQUARE };

async function openBot(page: Page, chat = BOT) {
  const { state } = await openWithBot(page, { chat, respond: answers(BOT_PICTURES) });
  await openHistory(page);
  await page.getByTestId('bot-row').click();
  await expect(page.getByTestId('chat-transcript').filter({ visible: true })).toBeVisible();
  return state;
}

test.describe('in the bot’s chat', () => {
  test('a photo sent to it and a picture it made show, and open', async ({ page }) => {
    const state = await openBot(page);
    const made = page.getByTestId('message-made').getByRole('button', { name: 'Open the picture' });
    await expect(made.locator('img')).toHaveCount(1);
    await expect(page.getByTestId('message-sent').locator('img')).toHaveCount(1);
    expect(requestsOf(state, 'chatPicture')).toContainEqual({
      type: 'chatPicture',
      chatId: 'chat-bot',
      subChatId: 'sub-bot',
      picture: 'sent:1a2b3c4d-lamp.jpg',
    });
    await made.click();
    await expect(button(page, 'Share picture')).toBeVisible();
    await button(page, 'Close picture').click();
    await expect(button(page, 'Share picture')).toHaveCount(0);
  });

  test('they are names when the computer is older', async ({ page }) => {
    const older = botChat([
      own('sent', 'Put this on a clean table', pictureChip('lamp.jpg')),
      reply('made', text('Done.'), pictureChip('Picture · Codex')),
    ]);
    const state = await openBot(page, older);
    await expect(page.getByLabel('Image: lamp.jpg')).toBeVisible();
    await expect(page.getByLabel('Image: Picture · Codex')).toBeVisible();
    expect(asked(state)).toEqual([]);
  });
});

for (const scheme of ['dark', 'light'] as const)
  test(`review screenshots, ${scheme}`, async ({ page }) => {
    const shot = (name: string) =>
      page.screenshot({ path: `test-results/pictures-${name}-${scheme}.png` });
    await page.emulateMedia({ colorScheme: scheme });
    const asksMore = own('more', 'And the ones from before?');
    const earlier = reply(
      'before',
      pictureChip('Before · localhost:3000', 'made:proof1.before.png'),
      pictureChip('After · localhost:3000', 'made:proof1.after.png'),
      text('I moved the price under the photo.'),
    );
    const messages = [earlier, asksMore, ...MADE.messages];
    await openApp(page, {
      data: { chat: conversation({ messages }) },
      respond: answers({ ...PICTURES, 'made:proof1.after.png': lampPicture(1280, 800, 'ffffff') }),
    });
    await openChat(page);
    await expect(button(page, 'Open the picture').locator('img')).toHaveCount(3);
    await page.waitForTimeout(700);
    await shot('chat');
    await page.getByTestId('message-before').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await shot('older');
    await page.getByTestId('message-done').getByRole('button').first().click();
    await expect(button(page, 'Share picture')).toBeVisible();
    await page.waitForTimeout(500);
    await shot('full');
  });

for (const scheme of ['dark', 'light'] as const)
  test(`review screenshots of the bot’s chat, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openBot(page);
    await expect(button(page, 'Open the picture').locator('img')).toHaveCount(2);
    await page.waitForTimeout(700);
    await page.screenshot({ path: `test-results/pictures-bot-${scheme}.png` });
  });
