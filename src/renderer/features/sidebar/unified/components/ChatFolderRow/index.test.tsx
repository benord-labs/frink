// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { DndContext } from '@dnd-kit/core';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Operation } from '@trpc/client';
import { getDefaultStore } from 'jotai';
import { MotionGlobalConfig } from 'motion/react';
import { useState } from 'react';
import { Toaster } from 'sonner';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isSameCodebase } from '../../../../../../shared/lib/project-codebase';
import type { ChatFolder } from '../../../../../../shared/types/sidebar/chat-folder';
import { TooltipProvider } from '../../../../../components/ui/tooltip';
import { selectedAgentChatIdAtom } from '../../../../../lib/atoms/agent-navigation-atoms';
import { useChatFolders } from '../../../../../lib/hooks/sidebar-chat-folders/use-chat-folders';
import { newTestQueryClient, renderWithTrpc } from '../../../../../lib/test-utils/render-with-trpc';
import { useExpansionState } from '../../hooks/use-expansion-state';
import { useGroupedProjects } from '../../hooks/use-grouped-projects';
import { getCodebaseKey } from '../../utils';
import { ChatFoldersProvider } from '../ChatFolders';
import { CodebaseItem } from '../CodebaseItem';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

MotionGlobalConfig.skipAnimations = true;

const PROJECT = {
  id: 'p1',
  name: 'frink',
  path: '/frink',
  gitRemoteUrl: null,
  gitOwner: null,
  gitRepo: null,
};
const row = (id: string, overrides: { batchId?: string; taskId?: string } = {}) => ({
  id,
  name: `Chat ${id}`,
  projectId: 'p1',
  branch: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  archivedAt: null,
  pinnedAt: null,
  worktreePath: null,
  baseBranch: null,
  prUrl: null,
  prNumber: null,
  taskId: null,
  batchId: null,
  ...overrides,
});
const CHATS = [row('a'), row('b')];
const NONE = new Set<string>();

/** The main process's folders, kept in memory. */
let folders: ChatFolder[] = [];
let failNext = false;

type Change = { id: string; name: string; projectId: string; chatIds: string[]; folderId: string };

async function answer({ path, input }: Operation) {
  // SAFETY: the sidebar's typed calls are the only ones, and each branch reads its own fields.
  const change = input as Change;
  if (path.startsWith('chatFolders.') && path !== 'chatFolders.list' && failNext) {
    failNext = false;
    throw new Error('disk full');
  }
  const without = (ids: string[]) =>
    folders.map((f) => ({ ...f, chatIds: f.chatIds.filter((id) => !ids.includes(id)) }));
  if (path === 'chatFolders.create') {
    const { projectId, name, chatIds } = change;
    folders = [...without(chatIds), { id: `new-${name}`, projectId, name, chatIds }];
  } else if (path === 'chatFolders.rename') {
    folders = folders.map((f) => (f.id === change.id ? { ...f, name: change.name } : f));
  } else if (path === 'chatFolders.remove') {
    folders = folders.filter((f) => f.id !== change.id);
  } else if (path === 'chatFolders.file') {
    folders = without(change.chatIds).map((f) =>
      f.id === change.folderId ? { ...f, chatIds: [...f.chatIds, ...change.chatIds] } : f,
    );
  } else if (path !== 'chatFolders.list') return null;
  const chats = CHATS.filter((chat) => folders.some((f) => f.chatIds.includes(chat.id)));
  return { folders, chats, createdId: folders.at(-1)?.id };
}

const showLoose = vi.fn();

/** One project of the sidebar, wired as UnifiedSidebar wires it. */
function Project({ chats = CHATS, openChatId = null }: ProjectProps) {
  const expansion = useExpansionState();
  const chatFolders = useChatFolders({ hideFlowChats: false, pollMs: 60_000, showLoose });
  const [projects] = useState([PROJECT]);
  const [codebase] = useGroupedProjects({
    projects,
    chats,
    folders: chatFolders.folders,
    unseenChanges: NONE,
    loadingChats: NONE,
    pendingPlans: NONE,
    pendingQuestions: NONE,
  });
  const key = getCodebaseKey(codebase);
  return (
    <DndContext>
      <ChatFoldersProvider
        chatFolders={chatFolders}
        isSameProject={(a, b) => isSameCodebase(projects, a, b)}
        isExpanded={expansion.isCodebaseExpanded}
        toggle={expansion.toggleCodebase}
        expand={expansion.expandCodebase}
      >
        <TooltipProvider>
          <CodebaseItem
            codebaseKey={key}
            codebase={codebase}
            isExpanded={expansion.isCodebaseExpanded(key)}
            toggleCodebase={expansion.toggleCodebase}
            selectedChatId={openChatId}
            onChatSelect={vi.fn()}
            onChatPin={vi.fn()}
            totalChatsCount={chats.length}
          />
        </TooltipProvider>
      </ChatFoldersProvider>
      <Toaster />
    </DndContext>
  );
}
type ProjectProps = { chats?: Array<ReturnType<typeof row>>; openChatId?: string | null };

/** A tree row by its item id; role queries over the whole tree are slow. */
const treeRow = (id: string) =>
  waitFor(() => {
    const element = document.querySelector<HTMLElement>(`[data-item-id="${id}"]`);
    if (!element) throw new Error(`No row ${id}`);
    return element;
  });
const chatsIn = (name: string) =>
  [
    ...document.querySelectorAll<HTMLElement>(
      `fieldset[aria-label="${name} chats"] [data-item-id]`,
    ),
  ].map((item) => item.dataset.itemId);

/** Opens a row's "…" menu and picks an item, as a keyboard user does. */
async function pick(rowElement: HTMLElement, ...names: string[]) {
  fireEvent.keyDown(within(rowElement).getByRole('button', { name: /actions$/ }), { key: 'Enter' });
  for (const name of names.slice(0, -1)) {
    fireEvent.keyDown(await screen.findByRole('menuitem', { name }), { key: 'ArrowRight' });
  }
  fireEvent.click(await screen.findByRole('menuitem', { name: names.at(-1) }));
}

async function typeName(name: string) {
  fireEvent.change(await screen.findByPlaceholderText('Folder name'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
}

beforeEach(() => {
  folders = [];
  failNext = false;
  showLoose.mockClear();
  localStorage.setItem('frink-sidebar-expansion', JSON.stringify({ codebases: ['frink'] }));
});
afterEach(() => {
  cleanup();
  getDefaultStore().set(selectedAgentChatIdAtom, null);
});

it('makes a folder in a project, open and ready for chats, and leaves the project open', async () => {
  renderWithTrpc(<Project />, answer);
  await pick(await treeRow('frink'), 'New folder');
  await typeName('Working on');

  expect(await treeRow('folder:new-Working on')).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('Empty. Drag a chat here.')).toBeInTheDocument();
  expect(await treeRow('frink')).toHaveAttribute('aria-expanded', 'true');
  expect(chatsIn('frink')).toEqual(['folder:new-Working on', 'a', 'b']);
});

it('moves a chat into a folder from its menu, then out again with its row kept', async () => {
  folders = [{ id: 'f', projectId: 'p1', name: 'Working on', chatIds: [] }];
  renderWithTrpc(<Project />, answer);
  await treeRow('folder:f');

  await pick(await treeRow('a'), 'Move to folder', 'Working on');
  await waitFor(() => expect(chatsIn('Working on')).toEqual(['a']));
  expect(chatsIn('frink')).toEqual(['folder:f', 'a', 'b']);

  await pick(await treeRow('a'), 'Move to folder', 'Remove from folder');
  await waitFor(() => expect(chatsIn('Working on')).toEqual([]));
  expect(showLoose).toHaveBeenCalledWith([expect.objectContaining({ id: 'a' })]);
});

it('keeps a change when a poll that left before it answers after it', async () => {
  folders = [{ id: 'f', projectId: 'p1', name: 'Working on', chatIds: [] }];
  const client = newTestQueryClient();
  const heldPolls: Array<() => void> = [];
  let holdPolls = false;
  const answerPollsLate = async (op: Operation) => {
    const result = await answer(op);
    if (holdPolls && op.path === 'chatFolders.list') {
      await new Promise<void>((resolve) => heldPolls.push(resolve));
    }
    return result;
  };
  renderWithTrpc(<Project />, answerPollsLate, client);
  await treeRow('folder:f');

  holdPolls = true;
  void client.refetchQueries();
  await waitFor(() => expect(heldPolls).toHaveLength(1));
  await pick(await treeRow('a'), 'Move to folder', 'Working on');
  await waitFor(() => expect(chatsIn('Working on')).toEqual(['a']));
  for (const answerPoll of heldPolls) answerPoll();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(chatsIn('Working on')).toEqual(['a']);
});

it('makes a folder around a chat, and renames it', async () => {
  renderWithTrpc(<Project />, answer);
  await pick(await treeRow('b'), 'Move to folder', 'New folder');
  await typeName('Later');
  await waitFor(() => expect(chatsIn('Later')).toEqual(['b']));

  await pick(await treeRow('folder:new-Later'), 'Rename');
  await typeName('Someday');
  await waitFor(() => expect(chatsIn('Someday')).toEqual(['b']));
});

it('removes a folder but none of its chats, and Undo puts it back', async () => {
  folders = [{ id: 'f', projectId: 'p1', name: 'Working on', chatIds: ['a'] }];
  renderWithTrpc(<Project />, answer);
  await pick(await treeRow('folder:f'), 'Remove, keep chats');
  await waitFor(() => expect(chatsIn('frink')).toEqual(['a', 'b']));
  expect(showLoose).toHaveBeenCalledWith([expect.objectContaining({ id: 'a' })]);

  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await treeRow('folder:new-Working on');
  expect(folders).toMatchObject([{ name: 'Working on', chatIds: ['a'] }]);
});

it('opens for the chat that is open, and stays shut once the owner shuts it', async () => {
  folders = [{ id: 'f', projectId: 'p1', name: 'Working on', chatIds: ['a'] }];
  const { rerender } = renderWithTrpc(<Project />, answer);
  expect(await treeRow('folder:f')).toHaveAttribute('aria-expanded', 'false');

  getDefaultStore().set(selectedAgentChatIdAtom, 'a');
  rerender(<Project openChatId="a" />);
  expect(await treeRow('folder:f')).toHaveAttribute('aria-expanded', 'true');

  fireEvent.click(await treeRow('folder:f'));
  expect(await treeRow('folder:f')).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByRole('img', { name: 'Open chat is in here' })).toBeInTheDocument();
});

it('shows a folder in a project that has no chats', async () => {
  folders = [{ id: 'f', projectId: 'p1', name: 'Working on', chatIds: [] }];
  renderWithTrpc(<Project chats={[]} />, answer);
  await treeRow('folder:f');
});

it('offers no folder to a chat in a Flow’s own group', async () => {
  renderWithTrpc(<Project chats={[row('a', { batchId: 'batch', taskId: 't' })]} />, answer);
  const chat = await treeRow('a');
  fireEvent.keyDown(within(chat).getByRole('button', { name: 'Chat actions' }), { key: 'Enter' });
  await screen.findByRole('menuitem', { name: 'Pin chat' });
  expect(screen.queryByRole('menuitem', { name: 'Move to folder' })).toBeNull();
});

it('keeps the name dialog open when the folder could not be made', async () => {
  renderWithTrpc(<Project />, answer);
  await pick(await treeRow('frink'), 'New folder');
  failNext = true;
  await typeName('Working on');
  await screen.findByText("Couldn't change the folder");
  expect(screen.getByPlaceholderText('Folder name')).toHaveValue('Working on');
});
