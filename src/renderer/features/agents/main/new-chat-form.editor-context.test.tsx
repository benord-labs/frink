// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { observable } from '@trpc/server/observable';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chatContextFileAtomFamily,
  chatContextFileDismissedAtomFamily,
  codeSelectionContextAtomFamily,
} from '@/lib/code-editor/state';
import { codeSelectionMention } from '@/lib/mentions/queued-message-text';
import type { CodexAccountCatalog } from '../../../../shared/lib/codex-cli-models';
import { TooltipProvider } from '../../../components/ui/tooltip';
import { newChatTerminalId } from '@/lib/agent-chat/sentinel-ids';
import { pendingComposerInputAtomFamily } from '@/lib/agent-chat/composer-input/pending-input';
import { appStore } from '../../../lib/jotai-store';
import { trpc } from '../../../lib/trpc';
import { lastSelectedModelIdAtom, lastSelectedModelIdAtomFamily, NEW_CHAT_PANE } from '../atoms';
import { NewChatForm } from './new-chat-form';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

type CreateChatInput = Parameters<ReturnType<typeof trpc.chats.create.useMutation>['mutate']>[0];

const createChat = vi.fn<(input: CreateChatInput) => void>();

/** Query answers a test names; any query left out stays loading. */
type TestAnswers = {
  account?: { type: 'codex'; label: string; isAuthenticated: boolean };
  codexCatalog?: CodexAccountCatalog;
  createdChat?: { id: string; subChats: [] };
};

function answerFor(path: string, answers: TestAnswers) {
  switch (path) {
    case 'projects.scaffold':
      return { id: 'project-1', path: '/repo' };
    case 'claudeCode.getResolvedAccount':
      return answers.account;
    case 'usage.getCodexAccountCatalog':
      return answers.codexCatalog;
    case 'chats.create':
      return answers.createdChat;
    case 'files.writePastedText':
      return { filePath: '/s/pasted/terminal_1.txt', filename: 'terminal_1.txt', size: 4 };
    default:
      return undefined;
  }
}

/** A real trpc client: queries stay loading unless `answers` names them, a scaffolded project is a
 *  fixed folder, and chat creation is recorded and left pending (or answered, when named). */
function createTestClient(answers: TestAnswers = {}) {
  return trpc.createClient({
    links: [
      () =>
        ({ op }) =>
          observable((observer) => {
            if (op.path === 'chats.create') {
              // SAFETY: with no transformer link, op.input is exactly what the form passed to chats.create.
              const input = op.input as CreateChatInput;
              createChat(input);
            }
            const data = answerFor(op.path, answers);
            if (data === undefined) return;
            observer.next({ result: { data } });
            observer.complete();
          }),
    ],
  });
}

afterEach(() => {
  cleanup();
  createChat.mockReset();
  // Unmounting saves the composer's draft; a chip left there would ride the next test's send.
  localStorage.clear();
});

const notes = { name: 'notes.md', path: '/repo/docs/notes.md' };

function renderNewChat(store = createStore(), answers: TestAnswers = {}) {
  store.set(chatContextFileAtomFamily(NEW_CHAT_PANE), notes);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <trpc.Provider client={createTestClient(answers)} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <Provider store={store}>
          <TooltipProvider>
            <NewChatForm />
          </TooltipProvider>
        </Provider>
      </QueryClientProvider>
    </trpc.Provider>,
  );
  return { store, ...view };
}

describe('NewChatForm editor context', () => {
  it('shows the open file inside the composer, with a remove control that takes it off', () => {
    const { store } = renderNewChat();

    const remove = screen.getByRole('button', { name: 'Remove notes.md from context' });
    expect(remove.closest('.chat-composer-glass')).not.toBeNull();

    fireEvent.click(remove);

    expect(store.get(chatContextFileDismissedAtomFamily(NEW_CHAT_PANE))).toBe(true);
    expect(screen.queryByText('notes.md')).not.toBeInTheDocument();
  });

  // Keyed by the form's terminal id, not its draft key: outside split view the two differ.
  it("puts its terminal's output in the composer as a labelled chip", async () => {
    const store = createStore();
    store.set(pendingComposerInputAtomFamily(newChatTerminalId()), [
      { kind: 'text', text: 'FAIL', label: 'Terminal 1 output' },
    ]);

    renderNewChat(store);

    expect(await screen.findByText('Terminal 1 output')).toBeInTheDocument();
    expect(store.get(pendingComposerInputAtomFamily(newChatTerminalId()))).toEqual([]);
  });

  it('puts sent paths in the real composer as mention chips that go out with the message', async () => {
    const store = createStore();
    store.set(pendingComposerInputAtomFamily(newChatTerminalId()), [
      {
        kind: 'paths',
        items: [
          { path: 'src/a.ts', type: 'file' },
          { path: 'src/lib', type: 'folder' },
        ],
      },
    ]);
    const { container } = renderNewChat(store);

    const chips = container.querySelectorAll('[contenteditable="true"] [data-mention-id]');
    expect(Array.from(chips, (chip) => chip.getAttribute('data-mention-id'))).toEqual([
      'file:local:src/a.ts',
      'folder:local:src/lib',
    ]);
    const editor = container.querySelector<HTMLElement>('[contenteditable="true"]');
    if (!editor) throw new Error('composer editor not found');
    fireEvent.keyDown(editor, { key: 'Enter' });

    await waitFor(() => expect(createChat).toHaveBeenCalledOnce());
    expect(createChat.mock.calls[0][0].initialMessageParts).toEqual([
      {
        type: 'text',
        text: expect.stringContaining('@[file:local:src/a.ts] @[folder:local:src/lib]'),
      },
    ]);
  });

  it('sends the file it shows with the first message', async () => {
    const { container } = renderNewChat();
    const editor = container.querySelector<HTMLElement>('[contenteditable="true"]');
    if (!editor) throw new Error('composer editor not found');
    editor.textContent = 'summarise this';
    fireEvent.input(editor);

    fireEvent.keyDown(editor, { key: 'Enter' });

    await waitFor(() => expect(createChat).toHaveBeenCalledOnce());
    expect(createChat.mock.calls[0][0].initialMessageParts).toEqual([
      { type: 'text', text: '@[file:editor:/repo/docs/notes.md] summarise this' },
    ]);
  });

  it('sends a code selection with the first message, in the shared token format', async () => {
    const selection = {
      id: 'sel-1',
      text: 'const ü = 1;',
      filePath: '/repo/a b.ts',
      fileName: 'a b.ts',
      language: 'typescript',
      startLine: 3,
      endLine: 4,
      preview: 'const ü = 1;',
      createdAt: new Date(0),
    };
    const store = createStore();
    store.set(codeSelectionContextAtomFamily(NEW_CHAT_PANE), selection);
    const { container } = renderNewChat(store);
    const editor = container.querySelector<HTMLElement>('[contenteditable="true"]');
    if (!editor) throw new Error('composer editor not found');
    editor.textContent = 'explain this';
    fireEvent.input(editor);

    fireEvent.keyDown(editor, { key: 'Enter' });

    await waitFor(() => expect(createChat).toHaveBeenCalledOnce());
    expect(createChat.mock.calls[0][0].initialMessageParts).toEqual([
      { type: 'text', text: `${codeSelectionMention(selection)} explain this` },
    ]);
  });
});

describe('NewChatForm on a free Codex account (its model/list has no GPT-6 Astra)', () => {
  afterEach(() => appStore.set(lastSelectedModelIdAtom, 'sonnet'));

  it('starts the chat on a model the account has, without the user changing it', async () => {
    // The app's own store: new-chat seeding reads and writes it directly.
    appStore.set(lastSelectedModelIdAtom, 'codex-gpt-6-astra-medium');
    const { container } = renderNewChat(appStore, {
      account: { type: 'codex', label: 'Codex', isAuthenticated: true },
      codexCatalog: { tiers: { 'gpt-6-luna': [], 'gpt-5.5': [] }, defaultSlug: 'gpt-6-luna' },
      createdChat: { id: 'chat-free', subChats: [] },
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Model: GPT-6 Luna/ })).toBeInTheDocument(),
    );
    const editor = container.querySelector<HTMLElement>('[contenteditable="true"]');
    if (!editor) throw new Error('composer editor not found');
    editor.textContent = 'hello';
    fireEvent.input(editor);

    fireEvent.keyDown(editor, { key: 'Enter' });

    await waitFor(() =>
      expect(appStore.get(lastSelectedModelIdAtomFamily('chat-free'))).toBe(
        'codex-gpt-6-luna-medium',
      ),
    );
  });
});

describe('NewChatForm slash-menu picks', () => {
  it('inserts a prompt-based built-in as a command block', async () => {
    const { container } = renderNewChat();
    const editor = container.querySelector<HTMLElement>('[contenteditable="true"]');
    if (!editor) throw new Error('composer editor not found');
    editor.focus();
    editor.textContent = '/';
    const range = document.createRange();
    range.selectNodeContents(editor.lastChild ?? editor);
    range.collapse(false);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    fireEvent.input(editor);

    const menu = await screen.findByRole('listbox', { name: 'Slash commands' });
    fireEvent.mouseDown(within(menu).getByText('/review'));

    expect(screen.getByLabelText('Command: review')).toHaveTextContent('Please review the code');
  });
});

it('starts a temporary chat only when its header is set to', async () => {
  const compose = () => {
    const { container, unmount } = renderNewChat(appStore);
    const editor = container.querySelector<HTMLElement>('[contenteditable="true"]');
    if (!editor) throw new Error('composer editor not found');
    editor.textContent = 'a quick question';
    fireEvent.input(editor);
    return { unmount, enter: () => fireEvent.keyDown(editor, { key: 'Enter' }) };
  };
  const first = compose();
  fireEvent.click(screen.getByRole('button', { name: 'Temporary chat', pressed: false }));
  expect(screen.getByRole('button', { name: 'Temporary chat', pressed: true })).toBeVisible();
  first.enter();
  await waitFor(() => expect(createChat).toHaveBeenCalledOnce());
  expect(createChat.mock.calls[0][0].isTemporary).toBe(true);

  first.unmount();
  compose().enter();
  await waitFor(() => expect(createChat).toHaveBeenCalledTimes(2));
  expect(createChat.mock.calls[1][0].isTemporary).toBe(false);
});
