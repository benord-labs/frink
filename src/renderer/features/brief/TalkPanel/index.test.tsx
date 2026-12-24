// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Operation } from '@trpc/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { BRIEF_SHOWN, type BriefSettings } from '../../../../shared/types/brief';
import { TALK_STATE, type TalkSetup, type TalkState } from '../../../../shared/types/talk';
import { TalkPanel } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
const main = await vi.hoisted(async () => {
  const { installFakeMain: install } = await import('@/lib/test-utils/fake-main');
  return install();
});

const LISTENING: TalkState = {
  phase: 'listening',
  caption: null,
  doing: null,
  ask: null,
  lines: [],
  notice: null,
  problem: null,
  microphone: null,
  speech: null,
};
const LINE = { chat: 'Payments API', text: 'Postgres', reason: null, target: null };
const SETTINGS: BriefSettings = {
  shortcut: null,
  shortcutTaken: false,
  lookShortcut: null,
  lookShortcutTaken: false,
  talkShortcut: 'Ctrl+Alt+V',
  talkShortcutTaken: false,
  plainWords: true,
  catchUp: true,
};
const TARGET = { chatId: 'c', subChatId: 's' };

let setup: TalkSetup;
/** What main sends as a conversation begins. */
let opening: TalkState;
let calls: Array<[string, Operation['input']]>;
const brief = { hide: vi.fn(), show: vi.fn(), resize: vi.fn(), setPending: vi.fn() };

/** What the main process answers, over either of the panel's two ways in. */
async function answer({ path, input }: Pick<Operation, 'path' | 'input'>) {
  if (path !== 'talk.setup') calls.push([path, input]);
  if (path === 'talk.setup') return setup;
  if (path === 'talk.accept') setup = { ...setup, accepted: true };
  if (path === 'brief.settings') return SETTINGS;
  if (path !== 'talk.start') return null;
  const canStart = setup.accepted && setup.hasLogin && setup.hearing.kind === 'ready';
  if (canStart) main.send(TALK_STATE, opening);
  return canStart;
}
const called = (path: string) => calls.filter(([own]) => own === path).map(([, input]) => input);
const show = (change: Partial<TalkState>) =>
  act(() => main.send(TALK_STATE, { ...LISTENING, ...change }));

async function open() {
  renderWithTrpc(<TalkPanel />, answer);
  await screen.findByRole('main');
  await waitFor(() => expect(called('talk.start')).toHaveLength(1));
}

beforeEach(() => {
  setup = {
    accepted: true,
    hearing: { kind: 'ready', size: 60e6 },
    voice: { kind: 'ready', size: 225e6 },
    hasLogin: true,
  };
  opening = LISTENING;
  calls = [];
  localStorage.clear();
  vi.clearAllMocks();
  main.answer = answer;
  Object.assign(window.desktopApi, { brief });
});

describe('before the first conversation', () => {
  it('says what goes to Claude, and starts only once that was agreed to', async () => {
    setup.accepted = false;
    await open();
    expect(screen.getByText(/Your voice stays on this computer/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Start talking' }));
    expect(await screen.findByText('Go ahead.')).toBeInTheDocument();
    expect(called('talk.accept')).toHaveLength(1);
  });

  it('downloads its hearing, with the voice only when that stays ticked', async () => {
    Object.assign(setup, {
      hearing: { kind: 'missing', size: 60e6 },
      voice: { kind: 'missing', size: 225e6 },
    });
    await open();
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'Add a voice too (225 MB)' }),
    );
    setup.hearing = { kind: 'downloading', received: 30e6, size: 60e6 };
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(called('listening.download')).toHaveLength(1);
    expect(called('voice.downloadLocal')).toEqual([]);
    expect(await screen.findByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
  });

  it('still leaves the voice out at the start when it was left out of the download', async () => {
    const voice = { kind: 'missing', size: 225e6 };
    Object.assign(setup, { accepted: false, hearing: { kind: 'missing', size: 60e6 }, voice });
    await open();
    await userEvent.click(await screen.findByRole('checkbox'));
    setup.hearing = { kind: 'downloading', received: 30e6, size: 60e6 };
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));
    await screen.findByRole('progressbar');
    // Closed meanwhile, and opened again once it has finished.
    cleanup();
    setup.hearing = { kind: 'ready', size: 60e6 };
    renderWithTrpc(<TalkPanel />, answer);
    const start = await screen.findByRole('button', { name: 'Start talking' });
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    await userEvent.click(start);
    await screen.findByText('Go ahead.');
    expect(called('voice.downloadLocal')).toEqual([]);
  });

  it('offers a voice when only that is missing, and says why the last try failed', async () => {
    Object.assign(setup, {
      accepted: false,
      voice: { kind: 'failed', reason: 'The download stopped.', size: 225e6 },
    });
    await open();
    expect(await screen.findByText('The download stopped.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Add a voice too (225 MB)' })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Start talking' }));
    await screen.findByText('Go ahead.');
    expect(called('voice.downloadLocal')).toHaveLength(1);
  });

  it('says when what Frink says leaves the computer too, and offers no other voice', async () => {
    Object.assign(setup, { accepted: false, voice: { kind: 'elevenlabs' } });
    await open();
    expect(await screen.findByText(/What Frink says also goes to ElevenLabs/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('asks for the first words only once the microphone is open', async () => {
    opening = { ...LISTENING, phase: 'starting' };
    await open();
    expect(await screen.findByRole('heading')).toHaveTextContent('One moment.');
    show({});
    expect(screen.getByRole('heading')).toHaveTextContent('Go ahead.');
    // Nothing was in the way, so nothing that keeps the brief open is called off.
    expect(brief.setPending).not.toHaveBeenCalled();
  });

  it('leads to the logins when there is none for Claude', async () => {
    setup.hasLogin = false;
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Add one' }));
    expect(called('brief.openTarget')).toEqual([{ view: 'accounts' }]);
  });

  it('asks for no login on a computer that cannot run Talk', async () => {
    const hearing = { kind: 'unsupported', reason: 'This computer is too old.' };
    Object.assign(setup, { hasLogin: false, hearing });
    await open();
    expect(await screen.findByText('This computer is too old.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add one' })).not.toBeInTheDocument();
  });
});

describe('a conversation', () => {
  it('shows whose words they are, and says what it is doing', async () => {
    await open();
    show({ caption: { who: 'you', text: 'What needs me?' } });
    expect(screen.getByText('What needs me?')).toHaveTextContent('You: What needs me?');
    expect(screen.getByRole('status')).toHaveTextContent('Listening');
    show({ phase: 'thinking', doing: 'Reading Payments API' });
    expect(screen.getByRole('status')).toHaveTextContent('Reading Payments API');
    show({ phase: 'speaking', caption: { who: 'frink', text: 'Two chats need you.' } });
    expect(screen.getByText('Two chats need you.')).toHaveTextContent('Frink: Two chats need you.');
  });

  it('is run by keyboard: space quiets it, ⌘Z takes back the newest message, Escape ends it', async () => {
    await open();
    show({
      lines: [
        { ...LINE, id: 'l1', state: 'sent' },
        { ...LINE, id: 'l2', state: 'held' },
      ],
    });
    const panel = screen.getByRole('main');
    fireEvent.keyDown(panel, { key: ' ' });
    fireEvent.keyDown(panel, { key: 'z', metaKey: true });
    await waitFor(() => expect(called('talk.undo')).toEqual([{ id: 'l2' }]));
    expect(called('talk.press')).toHaveLength(1);
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(brief.hide).toHaveBeenCalledOnce();
  });

  it('ends Talk from its button, handing main nothing it cannot be sent', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: /^End/ }));
    expect(brief.hide.mock.calls).toEqual([[]]);
  });

  it('puts the exact words and both answers in front of the person', async () => {
    await open();
    show({ ask: { id: 'a1', kind: 'send', chat: 'Payments API', text: 'Use SQLite for now' } });
    expect(screen.getByText('To Payments API')).toBeInTheDocument();
    expect(screen.getByText('“Use SQLite for now”')).toBeInTheDocument();
    show({
      ask: { id: 'a1', kind: 'send', chat: 'Payments API', text: 'Use SQLite for now' },
      caption: { who: 'you', text: 'hang on' },
    });
    expect(screen.getByText('hang on')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    show({ ask: { id: 'a2', kind: 'stop', chat: 'Search', text: 'Stop what it is doing' } });
    await userEvent.click(screen.getByRole('button', { name: 'Leave it' }));
    expect(called('talk.confirm')).toEqual([
      { id: 'a1', yes: true },
      { id: 'a2', yes: false },
    ]);
  });

  it('puts the person on the question, where Space quiets Frink and never says yes', async () => {
    await open();
    show({ ask: { id: 'a1', kind: 'send', chat: 'Payments API', text: 'Use SQLite' } });
    const question = screen.getByRole('group', { name: 'To Payments API “Use SQLite”' });
    expect(question).toHaveFocus();
    await userEvent.keyboard(' ');
    await waitFor(() => expect(called('talk.press')).toHaveLength(1));
    expect(called('talk.confirm')).toEqual([]);
    await userEvent.tab();
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toHaveFocus();
    expect(send).toHaveAccessibleDescription('To Payments API “Use SQLite”');
  });

  it('names the key that ends it from where the person is', async () => {
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    await open();
    expect(await screen.findByRole('button', { name: /^End Ctrl/ })).toBeInTheDocument();
    hasFocus.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(screen.getByRole('button', { name: /^End Esc/ })).toBeInTheDocument();
    hasFocus.mockRestore();
  });

  it('shows what is missing when trying again cannot start', async () => {
    await open();
    show({ phase: 'ended', problem: { text: 'Frink stopped listening.', fix: 'retry' } });
    setup.hearing = { kind: 'missing', size: 60e6 };
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(brief.setPending).toHaveBeenLastCalledWith(false);
  });

  it('offers to open a chat that refused, and lets finished lines go', async () => {
    await open();
    vi.useFakeTimers();
    show({
      lines: [
        { ...LINE, id: 'l1', state: 'sent' },
        {
          ...LINE,
          id: 'l2',
          state: 'refused',
          reason: 'It has a plan to approve.',
          target: TARGET,
        },
      ],
    });
    const list = screen.getByRole('list', { name: 'What Frink did' });
    // Not while someone is reading them.
    fireEvent.mouseEnter(list);
    act(() => vi.advanceTimersByTime(20_000));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    fireEvent.mouseLeave(list);
    act(() => vi.advanceTimersByTime(8_000));
    vi.useRealTimers();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Open chat' }));
    expect(called('brief.openTarget')).toEqual([TARGET]);
  });

  it.each([
    ['brief', 'Open the brief'],
    ['microphone', 'Open settings'],
    ['accounts', 'Open AI accounts'],
    ['retry', 'Try again'],
  ] as const)('stays with a problem and its way out: %s', async (fix, name) => {
    await open();
    show({ phase: 'ended', problem: { text: 'Something is in the way.', fix } });
    expect(screen.getByRole('alert')).toHaveTextContent('Something is in the way.');
    expect(brief.setPending).toHaveBeenLastCalledWith(true);
    await userEvent.click(screen.getByRole('button', { name }));
    const done = {
      brief: () => expect(brief.show).toHaveBeenCalledWith('brief'),
      microphone: () => expect(called('listening.openMicrophoneSettings')).toHaveLength(1),
      accounts: () => expect(called('brief.openTarget')).toEqual([{ view: 'accounts' }]),
      retry: () => expect(called('talk.start')).toHaveLength(2),
    };
    await waitFor(done[fix]);
  });

  it('keeps Undo for a message that still goes after a problem', async () => {
    await open();
    const problem = { text: 'Frink could not reach Claude.', fix: 'retry' } as const;
    show({ phase: 'ended', problem, lines: [{ ...LINE, id: 'l1', state: 'held' }] });
    await userEvent.click(screen.getByRole('button', { name: 'Undo: Postgres' }));
    expect(called('talk.undo')).toEqual([{ id: 'l1' }]);
  });

  it('keeps Undo when trying again cannot start', async () => {
    await open();
    const problem = { text: 'Frink stopped listening.', fix: 'retry' } as const;
    const lines = [{ ...LINE, id: 'l1', state: 'held' as const }];
    show({ phase: 'ended', problem, lines });
    setup.hearing = { kind: 'missing', size: 60e6 };
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo: Postgres' })).toBeInTheDocument();
    // Main tells how the message fared, with the problem that is no longer the one to fix.
    show({ phase: 'ended', problem, lines: [{ ...lines[0], state: 'sent' }] });
    expect(screen.getByText('Sent')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('leads to the brief, which has no Undo for it, only once a message has gone', async () => {
    await open();
    const problem = { text: 'Your login has reached its limit.', fix: 'brief' } as const;
    show({ phase: 'ended', problem, lines: [{ ...LINE, id: 'l1', state: 'held' }] });
    expect(screen.getByRole('button', { name: 'Open the brief' })).toBeDisabled();
    show({ phase: 'ended', problem, lines: [{ ...LINE, id: 'l1', state: 'sent' }] });
    expect(screen.getByRole('button', { name: 'Open the brief' })).toBeEnabled();
  });

  it('begins again each time Talk is shown, and not when the brief is', async () => {
    await open();
    act(() => main.send(BRIEF_SHOWN, { view: 'brief' }));
    act(() => main.send(BRIEF_SHOWN, { view: 'talk' }));
    await waitFor(() => expect(called('talk.start')).toHaveLength(2));
  });
});
