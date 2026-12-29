import { expect, test, type Page } from '@playwright/test';
import { STOCKROOM, openWithApps } from './fixtures/apps';
import { openHistory } from './fixtures/navigation';

const row = (page: Page) => page.getByTestId('apps-row');
const stockroom = (page: Page) => row(page).getByRole('button', { name: /^Stockroom/ });
/** Long enough for a few polls. */
const SLOW = { timeout: 15_000 };
const shot = (page: Page, state: string, scheme: string) =>
  page.screenshot({ path: `test-results/apps-${state}-${scheme}.png` });

test('is not there without apps, nor with a computer too old to know them', async ({ page }) => {
  const { computer } = await openWithApps(page, undefined);
  await openHistory(page);
  await expect(page.getByTestId('chat-row-chat-1')).toBeVisible();
  await expect(row(page)).toHaveCount(0);
  computer.apps = [];
  await page.clock.runFor(4000);
  await expect(row(page)).toHaveCount(0);
  computer.apps = [STOCKROOM];
  await expect(stockroom(page)).toBeVisible(SLOW);
});

for (const scheme of ['dark', 'light'] as const)
  test(`opens the app over the whole screen, and goes back to the chats (${scheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const { asked } = await openWithApps(page, [
      STOCKROOM,
      { ...STOCKROOM, id: 'notes', name: 'Notes', state: 'stopped' },
    ]);
    await openHistory(page);
    await shot(page, 'row', scheme);
    await stockroom(page).click();
    await expect(page.frameLocator('iframe').getByText('Phones in stock')).toBeVisible();
    expect(asked).toEqual([
      { id: 'stockroom', origin: STOCKROOM.origin, method: 'GET', path: '/', headers: [] },
    ]);
    await expect(page.getByRole('heading', { name: 'Stockroom' })).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(stockroom(page)).toBeVisible();
  });

test('opens anew when another app takes over the name', async ({ page }) => {
  const { computer, asked } = await openWithApps(page, [STOCKROOM]);
  await openHistory(page);
  await stockroom(page).click();
  await expect(page.frameLocator('iframe').getByText('Phones in stock')).toBeVisible();
  const origin = 'http://127.0.0.1:24001';
  computer.apps = [{ ...STOCKROOM, origin }];
  await expect.poll(() => asked.at(-1)?.origin, SLOW).toBe(origin);
  await expect(page.frameLocator('iframe').getByText('Phones in stock')).toBeVisible();
});

test('is found by its name among the chats', async ({ page }) => {
  await openWithApps(page, [STOCKROOM]);
  await openHistory(page);
  const search = page.getByPlaceholder('Search chats');
  await search.fill('stock');
  await expect(stockroom(page)).toBeVisible();
  await search.fill('pricing');
  await expect(row(page)).toHaveCount(0);
});

test('says when the app isn’t running, and opens it once it is', async ({ page }) => {
  const { computer, asked } = await openWithApps(page, [{ ...STOCKROOM, state: 'stopped' }]);
  await openHistory(page);
  await stockroom(page).click();
  await expect(page.getByText('Stockroom isn’t running')).toBeVisible();
  await expect(page.getByText('Check on it in Frink on your computer.')).toBeVisible();
  await shot(page, 'stopped', 'dark');
  expect(asked).toEqual([]);
  computer.apps = [{ ...STOCKROOM, state: 'starting' }];
  await expect(page.getByText('Opening Stockroom…')).toBeVisible(SLOW);
  computer.apps = [STOCKROOM];
  await expect(page.frameLocator('iframe').getByText('Phones in stock')).toBeVisible(SLOW);
});

test('says what the computer said, and when the computer is out of reach', async ({ page }) => {
  const { state, computer } = await openWithApps(page, [STOCKROOM]);
  await openHistory(page);
  computer.error = { status: 503, message: "Stockroom didn't answer." };
  await stockroom(page).click();
  await expect(page.getByText("Stockroom didn't answer.")).toBeVisible();
  state.offline = true;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Can’t reach your computer').last()).toBeVisible();
  await shot(page, 'unreachable', 'dark');
  state.offline = false;
  computer.error = null;
  await page.getByRole('button', { name: 'Try again' }).last().click();
  await expect(page.frameLocator('iframe').getByText('Phones in stock')).toBeVisible();
});
