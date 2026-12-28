// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Operation } from '@trpc/client';
import { getDefaultStore } from 'jotai';
import { toast, Toaster } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BotAppRule,
  BotJob,
  BotRoutine,
  BotRoutineInput,
  BotState,
} from '../../../../shared/types/bot';
import { chatPanelsAtomFamily } from '@/lib/atoms/side-panel-dock';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { BotPage } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

function job(part: Partial<BotJob> = {}): BotJob {
  return {
    id: 'j1',
    from: { kind: 'app', appId: 'stockroom', name: 'Stockroom' },
    title: 'List the blue phone',
    state: 'running',
    summary: null,
    question: null,
    ask: null,
    createdAt: Date.now(),
    startedAt: null,
    endedAt: null,
    subChatId: null,
    ...part,
  };
}

const STOCKROOM: BotAppRule = {
  appId: 'stockroom',
  name: 'Stockroom',
  mode: 'ask',
  sites: ['https://www.example.com', 'http://127.0.0.1:8080'],
  why: 'Post your listings',
};

const SAVED = {
  id: 'r1',
  name: 'Morning check',
  instructions: 'Read new messages',
  when: { kind: 'daily', time: '08:00' },
  sites: ['https://www.example.com'],
  appIds: ['stockroom'],
  enabled: true,
} satisfies BotRoutineInput;

const MORNING: BotRoutine = {
  ...SAVED,
  lastRunAt: null,
  nothingNew: false,
  skippedAt: null,
  retryAt: null,
};

const EMPTY: BotState = { paused: false, memory: '', jobs: [], routines: [], apps: [] };

let bot: BotState = EMPTY;
const calls: Array<Pick<Operation, 'path' | 'input'>> = [];
/** What main refuses, by operation, and why. */
const failures = new Map<string, string>();
/** What a change leaves behind in main. */
const effects = new Map<string, () => Partial<BotState>>();
let subChat: { chat: { id: string } | null } | null = null;

async function answer({ path, input }: Operation) {
  calls.push({ path, input });
  const failure = failures.get(path);
  if (failure) throw new Error(failure);
  if (path === 'bot.state') return bot;
  if (path === 'chats.getSubChat') return subChat;
  bot = { ...bot, ...effects.get(path)?.() };
  return null;
}

const inputsOf = (path: string) => calls.filter((call) => call.path === path).map((c) => c.input);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { selector: 'input, textarea' }), {
    target: { value },
  });

async function renderPage(state: Partial<BotState> = {}) {
  bot = { ...EMPTY, ...state };
  const onOpenChat = vi.fn();
  renderWithTrpc(
    <>
      <BotPage onClose={() => undefined} onOpenChat={onOpenChat} />
      <Toaster />
    </>,
    answer,
  );
  await screen.findByRole('region', { name: 'Standing instructions' });
  return onOpenChat;
}

beforeEach(() => {
  calls.length = 0;
  failures.clear();
  effects.clear();
  subChat = null;
});
afterEach(() => {
  cleanup();
  toast.dismiss();
});

describe('BotPage', () => {
  it('says what the bot is for while there is nothing to show', async () => {
    await renderPage();
    expect(screen.getByText(/When one of your apps asks for something/)).toBeInTheDocument();
    expect(screen.getByText('None of your apps uses the bot yet.')).toBeInTheDocument();
    expect(screen.getByText('No routines yet.')).toBeInTheDocument();
    for (const name of ['Needs you', 'Running now', 'Recent']) {
      expect(screen.queryByRole('region', { name })).not.toBeInTheDocument();
    }
  });

  it('says why it could not load, and tries again', async () => {
    failures.set('bot.state', "Frink couldn't read the bot.");
    renderWithTrpc(<BotPage onClose={vi.fn()} onOpenChat={vi.fn()} />, answer);
    expect(screen.getByRole('img', { name: 'Loading the bot' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent("Frink couldn't read the bot.");
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
    failures.clear();
    click('Try again');
    expect(await screen.findByRole('button', { name: 'Pause' })).toBeInTheDocument();
  });

  it('pauses, says so, and resumes', async () => {
    effects.set('bot.setPaused', () => ({ paused: !bot.paused }));
    await renderPage();
    click('Pause');
    expect(await screen.findByText(/The bot is paused/)).toBeInTheDocument();
    click('Resume');
    await waitFor(() => expect(screen.queryByText(/The bot is paused/)).not.toBeInTheDocument());
    expect(inputsOf('bot.setPaused')).toEqual([{ paused: true }, { paused: false }]);
  });

  it('says why a change was refused', async () => {
    failures.set('bot.setPaused', 'Not now.');
    await renderPage();
    click('Pause');
    expect(await screen.findByText('Not now.')).toBeInTheDocument();
  });
});

describe('jobs', () => {
  it('asks before a job starts, and takes a yes or a no', async () => {
    await renderPage({ jobs: [job({ state: 'waiting' })] });
    const needs = screen.getByRole('region', { name: 'Needs you' });
    expect(needs).toHaveTextContent('List the blue phone');
    expect(needs).toHaveTextContent('Stockroom asks for this');
    click('Allow');
    await waitFor(() => expect(inputsOf('bot.allow')).toEqual([{ id: 'j1' }]));
    click("Don't do it");
    await waitFor(() => expect(inputsOf('bot.cancel')).toEqual([{ id: 'j1' }]));
  });

  it("shows the bot's question, sends the answer, and opens its chat", async () => {
    subChat = { chat: { id: 'c9' } };
    const question = 'What is the lowest price? <b>120?</b>';
    const jobs = [job({ state: 'needs_you', question, ask: 'question', subChatId: 's9' })];
    const onOpenChat = await renderPage({ jobs });
    expect(screen.getByText(question)).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Send' });
    type('Your answer', '  ');
    expect(send).toBeDisabled();
    type('Your answer', ' 100 pounds ');
    fireEvent.click(send);
    await waitFor(() => expect(inputsOf('bot.answer')).toEqual([{ id: 'j1', text: '100 pounds' }]));
    click('Open its chat');
    await waitFor(() => expect(onOpenChat).toHaveBeenCalledWith('c9'));
    expect(inputsOf('chats.getSubChat')).toEqual([{ id: 's9' }]);
    click('Stop');
    await waitFor(() => expect(inputsOf('bot.cancel')).toEqual([{ id: 'j1' }]));
  });

  it.each(['sign_in', 'human_check', 'warning'] as const)(
    'has no box for words at a %s: it opens the page, then hears it is done',
    async (ask) => {
      subChat = { chat: { id: 'c9' } };
      const question = 'The shop wants you to sign in.';
      const jobs = [job({ state: 'needs_you', question, ask, subChatId: 's9' })];
      const onOpenChat = await renderPage({ jobs });
      expect(screen.getByText(question)).toBeInTheDocument();
      expect(screen.getByText(/Never type a password into Frink's chat/)).toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: 'Your answer' })).not.toBeInTheDocument();
      click('Open the page');
      await waitFor(() => expect(onOpenChat).toHaveBeenCalledWith('c9'));
      expect(getDefaultStore().get(chatPanelsAtomFamily('c9'))).toMatchObject({
        open: true,
        tab: 'browser',
      });
      click("I'm done");
      await waitFor(() => expect(inputsOf('bot.answer')).toEqual([{ id: 'j1', text: "I'm done" }]));
    },
  );

  it('shows what is running and what waits its turn, and stops either', async () => {
    const queued = job({ id: 'j2', title: 'List the red phone', state: 'queued' });
    await renderPage({ jobs: [job({ subChatId: 's1' }), queued] });
    const rows = within(screen.getByRole('region', { name: 'Running now' })).getAllByRole(
      'listitem',
    );
    expect(rows[0]).toHaveTextContent('Stockroom · Working on it');
    expect(rows[1]).toHaveTextContent('Stockroom · Waiting its turn');
    expect(screen.getByRole('button', { name: 'Watch: List the blue phone' })).toBeInTheDocument();
    click('Stop: List the red phone');
    await waitFor(() => expect(inputsOf('bot.cancel')).toEqual([{ id: 'j2' }]));
  });

  it('says how each ended job went, and opens what it did', async () => {
    subChat = { chat: { id: 'c1' } };
    const from: BotJob['from'] = { kind: 'routine', routineId: 'r1', name: 'Morning check' };
    const endedAt = Date.now();
    const onOpenChat = await renderPage({
      jobs: [
        job({ state: 'done', summary: 'Posted it for 120.', endedAt, subChatId: 's1' }),
        job({ id: 'j2', state: 'failed', summary: 'The form changed.', endedAt, from }),
        job({ id: 'j3', state: 'cancelled', endedAt }),
      ],
    });
    const recent = screen.getByRole('region', { name: 'Recent' });
    const rows = within(recent).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Stockroom · Done. Posted it for 120.');
    expect(rows[1]).toHaveTextContent("Morning check · Didn't work. The form changed.");
    expect(rows[2]).toHaveTextContent('Stockroom · Stopped');
    expect(within(recent).queryByRole('button', { name: /^Stop:/ })).not.toBeInTheDocument();
    // Only the job that got as far as a chat has something to show.
    fireEvent.click(within(recent).getByRole('button', { name: /See what it did/ }));
    await waitFor(() => expect(onOpenChat).toHaveBeenCalledWith('c1'));
  });

  it.each([
    ['is gone', null, 'That chat is no longer in Frink.'],
    ['cannot be read', 'Busy.', "Frink couldn't open that chat. Try again."],
  ])('says so when the chat of a job %s', async (_what, failure, message) => {
    if (failure) failures.set('chats.getSubChat', failure);
    const jobs = [job({ state: 'done', endedAt: Date.now(), subChatId: 's1' })];
    const onOpenChat = await renderPage({ jobs });
    click(/See what it did/);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(onOpenChat).not.toHaveBeenCalled();
  });
});

describe('apps', () => {
  it('shows why and where each app uses the bot, and changes its mode', async () => {
    await renderPage({ apps: [STOCKROOM] });
    const apps = screen.getByRole('region', { name: 'Apps' });
    expect(apps).toHaveTextContent('Post your listings · www.example.com, http://127.0.0.1:8080');
    expect(screen.getByRole('radio', { name: 'Ask me' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Off' }));
    await waitFor(() =>
      expect(inputsOf('bot.setAppMode')).toEqual([{ appId: 'stockroom', mode: 'off' }]),
    );
  });

  it('turns Automatic on only after saying plainly what that means', async () => {
    effects.set('bot.setAppMode', () => ({ apps: [{ ...STOCKROOM, mode: 'auto' }] }));
    await renderPage({ apps: [STOCKROOM] });
    fireEvent.click(screen.getByRole('radio', { name: 'Automatic' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(
      'It will act on www.example.com, http://127.0.0.1:8080 as you, without asking first.',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(screen.getByRole('radio', { name: 'Ask me' })).toBeChecked();
    expect(inputsOf('bot.setAppMode')).toEqual([]);

    fireEvent.click(screen.getByRole('radio', { name: 'Automatic' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on Automatic' }));
    await waitFor(() =>
      expect(inputsOf('bot.setAppMode')).toEqual([{ appId: 'stockroom', mode: 'auto' }]),
    );
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Automatic' })).toBeChecked());
  });
});

describe('routines', () => {
  it('adds one that runs every day', async () => {
    await renderPage({ apps: [STOCKROOM] });
    click('Add routine');
    const save = within(screen.getByRole('form', { name: 'New routine' })).getByRole('button', {
      name: 'Save',
    });
    expect(save).toBeDisabled();
    type('Name', ' Morning check ');
    type('What to do', 'Read new messages');
    type('Time', '08:30');
    type(/Sites it can use/, 'www.example.com/inbox\nhttps://www.example.com\nlocalhost:8080');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Stockroom' }));
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('form')).not.toBeInTheDocument());
    expect(inputsOf('bot.saveRoutine')).toEqual([
      {
        name: 'Morning check',
        instructions: 'Read new messages',
        when: { kind: 'daily', time: '08:30' },
        sites: ['https://www.example.com', 'http://localhost:8080'],
        appIds: ['stockroom'],
        enabled: true,
      },
    ]);
  });

  it('keeps the form open, with why, when a site or main says no', async () => {
    await renderPage();
    click('Add routine');
    type('Name', 'Check');
    type('What to do', 'Look');
    fireEvent.click(screen.getByRole('radio', { name: 'Every so often' }));
    type('Minutes', '');
    const save = within(screen.getByRole('form')).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    type('Minutes', '45');
    type(/Sites it can use/, 'file:///etc');
    fireEvent.click(save);
    expect(screen.getByRole('alert')).toHaveTextContent('can only open web pages');
    expect(inputsOf('bot.saveRoutine')).toEqual([]);

    failures.set('bot.saveRoutine', 'Too many routines.');
    type(/Sites it can use/, '');
    fireEvent.click(save);
    expect(await screen.findByText('Too many routines.')).toBeInTheDocument();
    expect(inputsOf('bot.saveRoutine')).toMatchObject([
      { when: { kind: 'every', minutes: 45 }, sites: [] },
    ]);
    click('Cancel');
    expect(screen.getByText('No routines yet.')).toBeInTheDocument();
  });

  it('says how each has been going', async () => {
    const at = (hour: number) => new Date(2026, 5, 10, hour, 5).getTime();
    const ran = { ...MORNING, lastRunAt: Date.now() };
    await renderPage({
      routines: [
        { ...ran, id: 'r1', nothingNew: true },
        { ...ran, id: 'r2', skippedAt: at(9) },
        { ...ran, id: 'r3', retryAt: at(14) },
      ],
    });
    const clock = (hour: number) =>
      new Date(at(hour)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const region = screen.getByRole('region', { name: 'Routines' });
    expect(region).toHaveTextContent('checked Just now, nothing new');
    expect(region).toHaveTextContent(`skipped ${clock(9)}, its last run wasn't over`);
    expect(region).toHaveTextContent(`keeps failing, so it waits until ${clock(14)}`);
  });

  it('runs, turns off, changes and deletes one', async () => {
    const often: BotRoutine = {
      ...MORNING,
      id: 'r2',
      name: 'Prices',
      when: { kind: 'every', minutes: 30 },
      lastRunAt: Date.now(),
    };
    await renderPage({ routines: [MORNING, often], apps: [STOCKROOM] });
    expect(screen.getByText('Every day at 08:00 · not run yet')).toBeInTheDocument();
    expect(screen.getByText('Every 30 minutes · last run Just now')).toBeInTheDocument();

    click('Run now: Morning check');
    await waitFor(() => expect(inputsOf('bot.runRoutine')).toEqual([{ id: 'r1' }]));

    fireEvent.click(screen.getByRole('switch', { name: 'Morning check is on' }));
    await waitFor(() =>
      expect(inputsOf('bot.saveRoutine')).toEqual([{ ...SAVED, enabled: false }]),
    );

    click('Edit: Morning check');
    const form = screen.getByRole('form', { name: 'Change Morning check' });
    expect(within(form).getByLabelText('What to do')).toHaveValue('Read new messages');
    expect(within(form).getByRole('checkbox', { name: 'Stockroom' })).toBeChecked();
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Stockroom' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(inputsOf('bot.saveRoutine')).toContainEqual({ ...SAVED, appIds: [] }),
    );

    click('Delete: Prices');
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(inputsOf('bot.deleteRoutine')).toEqual([{ id: 'r2' }]));
  });
});

describe('standing instructions', () => {
  it('saves what was typed, within the limit', async () => {
    effects.set('bot.setMemory', () => ({ memory: 'Collection only.' }));
    await renderPage({ memory: 'Be polite.' });
    const box = screen.getByRole('textbox', { name: 'Standing instructions' });
    expect(box).toHaveValue('Be polite.');
    expect(box).toHaveAttribute('maxlength', '4000');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    type('Standing instructions', 'Collection only.');
    click('Save');
    await waitFor(() =>
      expect(inputsOf('bot.setMemory')).toEqual([{ memory: 'Collection only.' }]),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled());
    expect(box).toHaveValue('Collection only.');
  });

  it('keeps the words when saving fails', async () => {
    failures.set('bot.setMemory', 'The disk is full.');
    await renderPage();
    type('Standing instructions', 'Collection only.');
    click('Save');
    expect(await screen.findByText('The disk is full.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Standing instructions' })).toHaveValue(
      'Collection only.',
    );
  });
});
