import { expect, test, type Page } from '@playwright/test';
import { openApp, pairingCode, UNREACHABLE } from './fixtures/app';
import { openWithBot } from './fixtures/bot';
import { messageBox, openChat, requestsOf } from './fixtures/chat';
import { openDestination } from './fixtures/navigation';
import { LAMP_LINK, link, photo, shareBeforeLaunch, shareInto, words } from './fixtures/share';

const SLOW = { timeout: 15_000 };
const shown = (page: Page) => messageBox(page).filter({ visible: true });
const photos = (page: Page) => page.getByTestId('composer-attachment').filter({ visible: true });
const shot = (page: Page, state: string, scheme = 'dark') =>
  page.screenshot({ path: `test-results/share-${state}-${scheme}.png` });
/** Notices, as the preview shows them in the browser's own dialog. */
function noticesOf(page: Page) {
  const notices: string[] = [];
  page.on('dialog', (dialog) => {
    notices.push(dialog.message().split('\n')[0]);
    void dialog.accept();
  });
  return notices;
}

test('a link that opens the app waits in the bot’s box, and nothing is sent', async ({ page }) => {
  await shareBeforeLaunch(page, link());
  const { state } = await openWithBot(page);
  await expect(page.getByTestId('bot-title')).toBeVisible();
  await expect(shown(page)).toHaveValue(`${LAMP_LINK}\n`);
  await shot(page, 'link');
  await page.emulateMedia({ colorScheme: 'light' });
  await shot(page, 'link', 'light');
  await page.waitForTimeout(500);
  expect(requestsOf(state, 'sendMessage')).toEqual([]);

  // Ready to type behind the link, without a tap.
  await expect(shown(page)).toBeFocused();
  await page.keyboard.type('is this a good deal?');
  await page.getByRole('button', { name: 'Send message' }).filter({ visible: true }).click();
  await expect.poll(() => requestsOf(state, 'sendMessage')).toHaveLength(1);
  expect(requestsOf(state, 'sendMessage')[0]).toMatchObject({
    chatId: 'chat-bot',
    text: `${LAMP_LINK}\nis this a good deal?`,
  });
});

test('shares while it runs add to a half-typed message, each once', async ({ page }) => {
  await openWithBot(page);
  await openChat(page);
  await shareInto(page, words('Brass lamp, £12'), link());
  await expect(shown(page)).toHaveValue(`Brass lamp, £12\n${LAMP_LINK}\n`);
  await expect(shown(page)).toBeFocused();
  await page.keyboard.type('is this ok');
  // From another tab, with Settings over it.
  await openDestination(page, 'Settings');
  await shareInto(page, link('https://market.example/item/43'));
  await expect(shown(page)).toHaveValue(
    `Brass lamp, £12\n${LAMP_LINK}\nis this ok\nhttps://market.example/item/43\n`,
  );
  await shareInto(page, link('https://market.example/item/43'));
  await page.waitForTimeout(500);
  await expect(messageBox(page)).toHaveCount(1);
  await expect(shown(page)).toHaveValue(
    `Brass lamp, £12\n${LAMP_LINK}\nis this ok\nhttps://market.example/item/43\n`,
  );
});

test('a photo is attached, ready to send', async ({ page }) => {
  const { state } = await openWithBot(page);
  await shareInto(page, photo);
  await expect(page.getByTestId('bot-title')).toBeVisible();
  await expect(photos(page)).toHaveCount(1);
  await expect.poll(() => requestsOf(state, 'upload')).toHaveLength(1);
  expect(requestsOf(state, 'upload')[0]).toMatchObject({
    name: 'photo.jpg',
    contentType: 'image/jpeg',
  });
  await expect(shown(page)).toHaveValue('');
  await shot(page, 'photo');
  expect(requestsOf(state, 'sendMessage')).toEqual([]);
});

test('photos that no longer fit come after the message is sent', async ({ page }) => {
  const notices = noticesOf(page);
  const { state } = await openWithBot(page);
  await shareInto(page, ...Array.from({ length: 9 }, () => photo));
  await expect(photos(page)).toHaveCount(9);
  await shareInto(page, photo, photo);
  await expect.poll(() => notices).toEqual(['This message is full']);
  await expect(photos(page)).toHaveCount(9);
  const send = page.getByRole('button', { name: 'Send message' }).filter({ visible: true });
  await expect(send).toBeEnabled();
  await send.click();
  await expect(photos(page)).toHaveCount(2);
  await expect.poll(() => requestsOf(state, 'sendMessage')).toHaveLength(1);
});

test('shared, picked and taken photos go up together, three at a time, and show', async ({
  page,
}) => {
  const { state } = await openWithBot(page);
  let going = 0;
  let most = 0;
  await page.route('**/api/attachments', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    most = Math.max(most, ++going);
    await new Promise((resolve) => setTimeout(resolve, 150));
    going--;
    return route.fallback();
  });
  const buffer = Buffer.from(photo.value.split(',')[1], 'base64');
  const file = (name: string) => ({ name, mimeType: 'image/png', buffer });
  const choose = async (from: string, ...names: string[]) => {
    await page.getByRole('button', { name: 'Attach' }).filter({ visible: true }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('radio', { name: from, exact: true }).click();
    await (await chooser).setFiles(names.map(file));
  };
  await shareInto(page, ...Array.from({ length: 5 }, () => photo));
  await expect(photos(page)).toHaveCount(5);
  await choose('Photos', 'desk.png', 'chair.png');
  await expect(photos(page)).toHaveCount(7);
  await choose('Take a photo', 'taken.png');
  await expect(photos(page)).toHaveCount(8);
  await expect.poll(() => requestsOf(state, 'upload').length).toBe(8);
  expect(most).toBe(3);
  await page.getByRole('button', { name: 'Send message' }).filter({ visible: true }).click();
  await expect(photos(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open the picture' }).locator('img')).toHaveCount(
    8,
  );
  expect(requestsOf(state, 'sendMessage')).toHaveLength(1);
});

test('makes the bot’s chat when it was never opened', async ({ page }) => {
  const { state } = await openWithBot(page, { chatId: null });
  await shareInto(page, link());
  await expect(shown(page)).toHaveValue(`${LAMP_LINK}\n`);
  expect(requestsOf(state, 'botHome').length).toBeGreaterThan(0);
});

test('goes to a new chat on a computer that knows no bot', async ({ page }) => {
  await shareBeforeLaunch(page, link());
  const state = await openApp(page);
  await expect(page.getByText('What would you like to work on?')).toBeVisible();
  await expect(shown(page)).toHaveValue(`${LAMP_LINK}\n`);
  await shot(page, 'no-bot');
  await page.waitForTimeout(500);
  expect(requestsOf(state, 'createChat')).toEqual([]);
});

test('waits for a computer that cannot be reached, and says so', async ({ page }) => {
  const notices = noticesOf(page);
  let away = true;
  await shareBeforeLaunch(page, link());
  const { state } = await openWithBot(page, {
    respond: () => (away ? UNREACHABLE : undefined),
  });
  await expect.poll(() => notices, SLOW).toEqual(['Can’t reach your computer']);
  await expect(messageBox(page)).toHaveCount(0);
  // iOS may end the app meanwhile.
  await page.reload();
  await shareInto(page, link('https://market.example/item/43'));
  away = false;
  await expect(shown(page)).toHaveValue(`${LAMP_LINK}\nhttps://market.example/item/43\n`, SLOW);
  expect(requestsOf(state, 'sendMessage')).toEqual([]);
});

test('asks to connect a computer first, and keeps the share for it', async ({ page }) => {
  await shareBeforeLaunch(page, link());
  await openApp(page, { paired: false });
  await expect(page.getByText('Connect your computer first')).toBeVisible();
  await shot(page, 'unpaired');
  await page.emulateMedia({ colorScheme: 'light' });
  await shot(page, 'unpaired', 'light');
  await page.getByRole('button', { name: 'Paste pairing code' }).click();
  await page.getByRole('textbox', { name: 'Pairing code', exact: true }).fill(pairingCode());
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(shown(page)).toHaveValue(`${LAMP_LINK}\n`);
});

test('takes nothing it cannot use, and says so', async ({ page }) => {
  const notices = noticesOf(page);
  const requested: string[] = [];
  page.on('request', (request) => requested.push(request.url()));
  await openWithBot(page);
  await shareInto(page, link('javascript:alert(1)'), {
    shareType: 'image',
    value: 'https://market.example/lamp.jpg',
  });
  await expect.poll(() => notices).toEqual(['Frink can’t take that']);
  await shareInto(page, link());
  await expect(shown(page)).toHaveValue(`${LAMP_LINK}\n`);
  expect(requested.filter((url) => url.includes('market.example'))).toEqual([]);
});
