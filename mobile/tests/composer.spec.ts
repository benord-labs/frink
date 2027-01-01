import { expect, test } from '@playwright/test';
import { openApp } from './fixtures/app';
import { changeChat, conversation, messageBox, openChat, requestsOf } from './fixtures/chat';
import { composerFixture } from './fixtures/data';

/** Opens the model's full settings from its menu and waits for the slide-up to settle. */
async function openModelSheet(page: import('@playwright/test').Page, label: string) {
  await page.getByRole('button', { name: `Model: ${label}`, exact: true }).click();
  await page.getByRole('radio', { name: 'More settings…', exact: true }).click();
  const done = page.getByRole('button', { name: 'Done', exact: true });
  await expect
    .poll(async () => {
      const before = (await done.boundingBox())?.y;
      await page.waitForTimeout(150);
      return before !== undefined && before === (await done.boundingBox())?.y;
    })
    .toBe(true);
}

test('the model and mode are menus on the composer; rarer settings are saved from the sheet', async ({
  page,
}) => {
  const state = await openApp(page, { data: { chat: conversation() } });
  await openChat(page);
  await expect(page.getByRole('button', { name: 'Mode: Agent', exact: true })).toBeVisible();
  // Auto is the one switch beside the box; Thinking and the account live in the model's settings.
  await expect(page.getByRole('switch')).toHaveCount(1);
  await expect(page.getByRole('switch', { name: 'Auto', exact: true })).toHaveText('Auto on');
  await page.screenshot({ path: 'test-results/composer-idle-dark.png' });

  await openModelSheet(page, 'Sonnet');
  await expect(page.getByRole('radio', { name: 'Sonnet', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.screenshot({ path: 'test-results/composer-sheet-dark.png' });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.screenshot({ path: 'test-results/composer-sheet-light.png' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByRole('radio', { name: 'Opus 4.8', exact: true }).click();
  await expect
    .poll(() => requestsOf(state, 'updateComposer').at(-1))
    .toMatchObject({ chatId: 'chat-1', subChatId: 'sub-1', patch: { modelId: 'opus-4.8' } });

  const auto = page.getByRole('switch', { name: 'Auto Mode', exact: true });
  await expect(auto).toBeChecked();
  await auto.click();
  await expect
    .poll(() => requestsOf(state, 'updateComposer').at(-1))
    .toMatchObject({ patch: { autoMode: false } });
  await expect(auto).not.toBeChecked();

  await page.getByRole('radio', { name: 'Personal', exact: true }).click();
  await expect
    .poll(() => requestsOf(state, 'setAccount').at(-1))
    .toMatchObject({ accountId: 'acc-2' });

  await page.getByRole('switch', { name: 'Thinking', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Model: Opus 4.8', exact: true })).toBeVisible();

  // A menu closes on pick.
  await page.getByRole('button', { name: 'Mode: Agent', exact: true }).click();
  await page.getByRole('radio', { name: 'Plan', exact: true }).click();
  await expect.poll(() => requestsOf(state, 'setMode').at(-1)).toMatchObject({ mode: 'plan' });
  await expect(page.getByRole('button', { name: 'Mode: Plan', exact: true })).toBeVisible();
});

test('a Codex chat runs Fast or Ultrafast, never both, and each shows its credit cost', async ({
  page,
}) => {
  const astra = {
    id: 'codex-gpt-6-astra-medium',
    name: 'GPT-6 Astra',
    familyId: 'codex-6-astra',
    contextLabel: 'Large context',
    effort: 'medium' as const,
    effortDefault: true,
    contextDefault: true,
  };
  const composer = {
    ...composerFixture(),
    provider: 'codex' as const,
    models: [astra],
    settings: { ...composerFixture().settings, modelId: astra.id },
    codexSpeedCredits: { fast: 2.5, ultrafast: 8 },
  };
  const state = await openApp(page, { data: { chat: conversation(), composer } });
  await openChat(page);
  await openModelSheet(page, 'GPT-6 Astra');

  const fast = page.getByRole('switch', { name: 'Fast', exact: true });
  const ultrafast = page.getByRole('switch', { name: 'Ultrafast', exact: true });
  await expect(page.getByText('Up to 8× faster. Uses 8× credits.')).toBeVisible();
  await fast.click();
  await ultrafast.click();
  await expect
    .poll(() => requestsOf(state, 'updateComposer').at(-1))
    .toMatchObject({ patch: { codexSpeed: 'ultrafast' } });
  await expect(ultrafast).toBeChecked();
  await expect(fast).not.toBeChecked();
  await page.screenshot({ path: 'test-results/composer-codex-ultrafast-dark.png' });

  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Model: GPT-6 Astra', exact: true })).toBeVisible();
});

test('quick taps on several switches are all saved, in order, while the computer is slow', async ({
  page,
}) => {
  const state = await openApp(page, { data: { chat: conversation() } });
  await openChat(page);
  // Hold each composer save so the second tap lands while the first is still in flight.
  await page.route('**/api', async (route) => {
    if (route.request().postDataJSON()?.type === 'updateComposer')
      await new Promise((resolve) => setTimeout(resolve, 400));
    await route.fallback();
  });
  await openModelSheet(page, 'Sonnet');
  await page.getByRole('switch', { name: 'Auto Mode', exact: true }).click();
  await page.getByRole('switch', { name: 'Thinking', exact: true }).click();
  await expect
    .poll(() => requestsOf(state, 'updateComposer').map((request) => request.patch))
    .toEqual([{ autoMode: false }, { thinkingEnabled: false }]);
  await expect(page.getByRole('switch', { name: 'Auto Mode', exact: true })).not.toBeChecked();
  await expect(page.getByRole('switch', { name: 'Thinking', exact: true })).not.toBeChecked();
});

test('an attached file uploads straight away and rides the next send by id', async ({ page }) => {
  const state = await openApp(page, { data: { chat: conversation() } });
  await openChat(page);
  await page.getByRole('button', { name: 'Attach', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('radio', { name: 'Files', exact: true }).click();
  await (
    await chooser
  ).setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('ship it') });
  await expect(page.getByTestId('composer-attachment')).toContainText('notes.txt');
  await expect.poll(() => requestsOf(state, 'upload').length).toBe(1);
  await page.screenshot({ path: 'test-results/composer-attachment-dark.png' });
  // An attachment alone is a message.
  const send = page.getByRole('button', { name: 'Send message', exact: true });
  await expect(send).toBeEnabled();
  await send.click();
  await expect
    .poll(() => requestsOf(state, 'sendMessage').at(-1))
    .toMatchObject({ attachments: [expect.stringMatching(/^att-/)] });
  await expect(page.getByTestId('composer-attachment')).toHaveCount(0);
});

test('while Frink works the settings stay for the next turn, but no attach', async ({ page }) => {
  const state = await openApp(page, { data: { chat: conversation({}, 'running') } });
  await openChat(page);
  await expect(messageBox(page)).toBeEditable();
  await expect(messageBox(page)).toHaveAttribute('placeholder', 'Guide Frink while it works');
  await expect(page.getByRole('button', { name: 'Attach', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Model: Sonnet', exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/composer-running-dark.png' });
  await page.getByRole('button', { name: 'Mode: Agent', exact: true }).click();
  await page.getByRole('radio', { name: 'Plan', exact: true }).click();
  await expect.poll(() => requestsOf(state, 'setMode').at(-1)).toMatchObject({ mode: 'plan' });
  // Stop turns into Send in the same place as soon as there is text.
  await messageBox(page).fill('Check the logs too');
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeEnabled();
  await messageBox(page).fill('');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeEnabled();
});

test('without the native speech modules the composer has no microphone or voice mode and sends typed text', async ({
  page,
}) => {
  const state = await openApp(page, { data: { chat: conversation() } });
  await openChat(page);
  await expect(page.getByRole('button', { name: 'Attach', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dictate', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Voice mode', exact: true })).toHaveCount(0);
  await messageBox(page).fill('Typed, not spoken');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect
    .poll(() => requestsOf(state, 'sendMessage').at(-1))
    .toMatchObject({ text: 'Typed, not spoken' });
});

test('a last word the keyboard corrects on the tap on Send is sent corrected, once, and the box empties', async ({
  page,
}) => {
  const state = await openApp(page, { data: { chat: conversation() } });
  await openChat(page);
  await messageBox(page).fill('That is too mcuh');
  // As on iOS: the tap is handled first, and the corrected text arrives straight after it.
  await messageBox(page).evaluate((box: HTMLTextAreaElement) => {
    const send = [...document.querySelectorAll<HTMLElement>('[aria-label="Send message"]')];
    const button = send.find((each) => each.checkVisibility())!;
    button.click();
    button.click();
    const { set } = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
    set!.call(box, 'That is too much');
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect
    .poll(() => requestsOf(state, 'sendMessage').map(({ text }) => text))
    .toEqual(['That is too much']);
  await expect(messageBox(page)).toHaveValue('');
  // A second tap finds the box empty, and what it sent would go to the turn the first one started.
  expect(requestsOf(state, 'steerMessage')).toEqual([]);
});

test('a second tap on Send sends nothing and stops nothing', async ({ page }) => {
  const state = await openApp(page, {
    data: { chat: conversation() },
    respond: (input) => {
      if (input.type === 'sendMessage') changeChat(state, conversation({}, 'running'));
      return undefined;
    },
  });
  await openChat(page);
  await messageBox(page).fill('Hello');
  const send = page.getByRole('button', { name: 'Send message', exact: true });
  await expect(send).toBeEnabled();
  const { x, y } = (await send.boundingBox())!;
  await page.mouse.click(x + 10, y + 10);
  // Down before the message went out, and up after it.
  await page.mouse.down();
  await page.waitForTimeout(120);
  await page.mouse.up();
  const texts = (type: string) => requestsOf(state, type).map(({ text }) => text);
  await expect.poll(() => texts('sendMessage')).toEqual(['Hello']);
  // Once the turn runs, Stop is where Send was.
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await page.mouse.click(x + 10, y + 10);
  await page.waitForTimeout(300);
  expect(texts('sendMessage')).toEqual(['Hello']);
  expect(texts('steerMessage')).toEqual([]);
  expect(requestsOf(state, 'stopChat')).toEqual([]);
});

test('Stop is a button of its own, so a press that began on Send cannot end on it', async ({
  page,
}) => {
  const state = await openApp(page, {
    data: { chat: conversation() },
    respond: (input) => {
      if (input.type === 'sendMessage') changeChat(state, conversation({}, 'running'));
      return undefined;
    },
  });
  await openChat(page);
  await messageBox(page).fill('Hello');
  const send = page.getByRole('button', { name: 'Send message', exact: true });
  const pressed = (await send.elementHandle())!;
  await send.click();
  const stop = page.getByRole('button', { name: 'Stop', exact: true });
  await expect(stop).toBeEnabled();
  // iOS hands a press to what its button does by the time the finger lifts; a browser doesn't.
  expect(await pressed.evaluate((button) => button.isConnected)).toBe(false);
  await stop.click();
  await expect.poll(() => requestsOf(state, 'stopChat')).toHaveLength(1);
});

for (const other of ['Half written', ''])
  test(`Send, then another conversation at once, sends from the first (${other || 'empty'})`, async ({
    page,
  }) => {
    const subChats = [
      { id: 'sub-1', name: 'Release', activity: 'idle' as const },
      { id: 'sub-2', name: 'Follow-up', activity: 'idle' as const },
    ];
    const primary = conversation({ subChats });
    const state = await openApp(page, {
      data: { chat: primary },
      respond: (input) => {
        const detail = { ...primary, subChatId: input.subChatId ?? 'sub-1' };
        if (input.type === 'chat') return detail;
        return input.type === 'watchChat' ? { sub: crypto.randomUUID(), detail } : undefined;
      },
    });
    await openChat(page);
    const open = async (name: string) => {
      const tab = page.getByRole('tab', { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
    };
    await open('Follow-up');
    await messageBox(page).fill(other);
    await open('Release');
    await expect(messageBox(page)).toHaveValue('');
    await messageBox(page).fill('For Release');
    await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeEnabled();
    // Both taps before the wait after Send is over, as on a phone that is stuck for a moment.
    await page.evaluate(() => {
      const seen = [...document.querySelectorAll<HTMLElement>('[aria-label="Send message"]')];
      seen.find((each) => each.checkVisibility())!.click();
      const tabs = [...document.querySelectorAll<HTMLElement>('[role="tab"]')];
      tabs.find((each) => each.textContent === 'Follow-up' && each.checkVisibility())!.click();
    });
    await expect
      .poll(() => requestsOf(state, 'sendMessage').map(({ subChatId, text }) => [subChatId, text]))
      .toEqual([['sub-1', 'For Release']]);
    await page.waitForTimeout(300);
    expect(requestsOf(state, 'sendMessage')).toHaveLength(1);
    await expect(messageBox(page)).toHaveValue(other);
    await open('Release');
    await expect(messageBox(page)).toHaveValue('');
  });

test('Auto shows its state and is changed with one tap', async ({ page }) => {
  const state = await openApp(page, { data: { chat: conversation() } });
  await openChat(page);
  const auto = page.getByRole('switch', { name: 'Auto', exact: true });
  await expect(auto).toBeChecked();
  await auto.click();
  await expect(auto).toHaveText('Auto off');
  await expect(auto).not.toBeChecked();
  expect(requestsOf(state, 'updateComposer').at(-1)).toMatchObject({
    chatId: 'chat-1',
    patch: { autoMode: false },
  });
});

test('Auto that cannot be used says why', async ({ page }) => {
  const reason = 'The selected provider or model does not support Auto Mode.';
  const composer = { ...composerFixture(), autoUnavailableReason: reason };
  const state = await openApp(page, { data: { chat: conversation(), composer } });
  await openChat(page);
  const auto = page.getByRole('switch', { name: 'Auto', exact: true });
  await expect(auto).toHaveText('Auto unavailable');
  await expect(auto).not.toBeChecked();
  const said: string[] = [];
  page.on('dialog', (dialog) => {
    said.push(dialog.message());
    void dialog.accept();
  });
  await auto.click();
  await expect.poll(() => said).toEqual([`Auto unavailable\n\n${reason}`]);
  expect(requestsOf(state, 'updateComposer')).toEqual([]);
});

test('a login without Plan or Debug offers only Agent', async ({ page }) => {
  const { account, ...rest } = composerFixture();
  // An older computer may still say Debug is there.
  const composer = { ...rest, account: account && { ...account, type: 'codex' } };
  await openApp(page, { data: { chat: conversation(), composer } });
  await openChat(page);
  await page.getByRole('button', { name: 'Mode: Agent', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Agent', exact: true })).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(1);
});

test('a picked photo shows as itself, and can be taken out again', async ({ page }) => {
  await openApp(page, { data: { chat: conversation() } });
  await openChat(page);
  await page.getByRole('button', { name: 'Attach', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('radio', { name: 'Files', exact: true }).click();
  const photo = await page.screenshot({ clip: { x: 0, y: 0, width: 120, height: 120 } });
  await (
    await chooser
  ).setFiles([
    { name: 'shelf.png', mimeType: 'image/png', buffer: photo },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('ship it') },
  ]);
  const items = page.getByTestId('composer-attachment');
  await expect(items).toHaveCount(2);
  await expect(items.first().locator('img')).toHaveAttribute('src', /^(blob|data):/);
  await expect(items.first()).toHaveText('');
  await expect(items.last()).toHaveText('notes.txt');
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeEnabled();
  await page.screenshot({ path: 'test-results/composer-photo-dark.png' });
  await page.getByRole('button', { name: 'Remove shelf.png', exact: true }).click();
  await expect(items).toHaveCount(1);
});

test('a half-typed message is still there after the app was closed', async ({ page }) => {
  await openApp(page, { data: { chat: conversation() } });
  await openChat(page);
  await messageBox(page).fill('check the refund test too');
  // Saved a moment after the last key.
  await page.waitForTimeout(600);
  await page.reload();
  await openChat(page);
  await expect(messageBox(page)).toHaveValue('check the refund test too');
});
