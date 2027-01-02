// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm } from '../../../lib/test-utils/sidebar-confirm';
import { chatFoldersStub } from './sidebar-chats-test-harness';
import { captureChatAction, hoisted, resetHarness, setupHarness } from './sidebar-test-harness';
import { UnifiedSidebar } from './UnifiedSidebar';

// oxlint-disable anti-slop/no-module-mocking -- vitest requires vi.mock per file; these all
// delegate to the shared sidebar-test-harness rather than defining new mock behaviour.
vi.mock('jotai', async (importOriginal) =>
  (await import('./sidebar-test-harness')).makeJotaiMock(
    await importOriginal<typeof import('jotai')>(),
  ),
);
vi.mock('../../../lib/trpc', async () => (await import('./sidebar-test-harness')).trpcMock);
vi.mock(
  '../../agents/stores/agent-chat-store',
  async () => (await import('./sidebar-test-harness')).agentChatStoreMock,
);
vi.mock(
  '../../agents/stores/sub-chat-store',
  async () => (await import('./sidebar-test-harness')).subChatStoreMock,
);
vi.mock(
  '../../../lib/utils/git-status',
  async () => (await import('./sidebar-test-harness')).gitStatusMock,
);
vi.mock(
  '../../agents/hooks/use-split-view',
  async () => (await import('./sidebar-test-harness')).splitViewMock,
);
vi.mock(
  './hooks/use-expansion-state',
  async () => (await import('./sidebar-test-harness')).expansionStateMock,
);
vi.mock(
  './hooks/use-grouped-projects',
  async () => (await import('./sidebar-test-harness')).groupedProjectsMock,
);
vi.mock(
  './hooks/use-sidebar-navigation',
  async () => (await import('./sidebar-test-harness')).sidebarNavigationMock,
);
vi.mock('./hooks/use-chat-dnd', async () => (await import('./sidebar-test-harness')).chatDndMock);
vi.mock(
  './hooks/use-task-aware-chat-actions',
  async () => (await import('./sidebar-test-harness')).taskAwareChatActionsMock,
);
vi.mock('./components', async () => (await import('./sidebar-test-harness')).componentsMock);

beforeAll(setupHarness);
afterEach(resetHarness);

describe('UnifiedSidebar chat folders', () => {
  const filedChat = {
    id: 'old',
    name: 'Old',
    projectId: 'p1',
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
    archivedAt: null,
    pinnedAt: null,
    worktreePath: null,
    branch: null,
    baseBranch: null,
    prUrl: null,
    prNumber: null,
    taskId: null,
    batchId: null,
  };
  // SAFETY: the useGroupedProjects double captures the chat list UnifiedSidebar handed it.
  const shownChats = () =>
    (hoisted.capturedGroupedProjectsParams?.chats as Array<{ id: string }>).map((chat) => chat.id);

  beforeEach(() => {
    hoisted.state.localProjectsData = [
      { id: 'p1', name: 'one', path: '/one', gitRemoteUrl: null },
      { id: 'p2', name: 'two', path: '/two', gitRemoteUrl: null },
    ];
    hoisted.chatsListCountsForSidebarData = [{ projectId: 'p2', count: 1 }];
    const folders = [{ id: 'f', projectId: 'p1', name: 'Working on', chatIds: ['old'] }];
    chatFoldersStub.data = { folders, chats: [filedChat] };
  });

  it('shows a filed chat no loaded page holds, and leaves filed chats out of those pages', async () => {
    render(<UnifiedSidebar />);
    expect(shownChats()).toEqual(['old']);
    await waitFor(() =>
      expect(hoisted.chatsListByFolderFetchMock).toHaveBeenCalledWith(
        expect.objectContaining({ projectIds: ['p2'], looseOnly: true }),
      ),
    );
  });

  it('keeps an old filed chat in the sidebar after it moves to another project', async () => {
    hoisted.moveToProjectMutateAsyncMock.mockResolvedValue({ ...filedChat, projectId: 'p2' });
    hoisted.chatsListCountsFetchMock.mockResolvedValue(hoisted.chatsListCountsForSidebarData);
    const { rerender } = render(<UnifiedSidebar />);
    await waitFor(() => expect(hoisted.chatsListByFolderFetchMock).toHaveBeenCalled());

    await act(async () => hoisted.capturedOnMoveChat?.('old', 'p2', 'p1', null));
    // The move took it out of its folder, so the folders no longer bring its row.
    chatFoldersStub.data = { folders: [], chats: [] };
    rerender(<UnifiedSidebar onChatSelect={vi.fn()} />);
    expect(shownChats()).toEqual(['old']);
  });

  it('drops a deleted chat from its folder at once', async () => {
    const deleteChat = captureChatAction('onChatDelete');
    await answerConfirm(() => deleteChat('old'), 'confirm');
    const update = chatFoldersStub.setDataMock.mock.calls[0][1];
    expect(update(chatFoldersStub.data).chats).toEqual([]);
  });

  it('finds the chats in a folder by its name', () => {
    const { folders } = chatFoldersStub.data;
    hoisted.groupedProjectsResult = [
      { displayName: 'one', chats: [filedChat, { ...filedChat, id: 'loose' }], folders },
    ];
    render(<UnifiedSidebar />);

    fireEvent.change(screen.getByTestId('sidebar-header'), { target: { value: 'working' } });
    expect(hoisted.capturedProjectsTreeProps?.filteredCodebases).toMatchObject([
      { chats: [{ id: 'old' }] },
    ]);
  });
});
