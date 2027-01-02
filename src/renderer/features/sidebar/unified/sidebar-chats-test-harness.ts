/* eslint-disable project-structure/folder-structure, project-structure/independent-modules -- shared test-only chat rows and tRPC double; a test suffix would make Vitest collect it as a suite. */
import { vi } from 'vitest';
import type { ChatFolder } from '../../../../shared/types/sidebar/chat-folder';
import type { SidebarChatListItem } from './utils';

/** Chat-row shape the chat mutations resolve with; per-mutation fixtures differ only by identity. */
const CHAT_BASE = {
  projectId: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-02'),
  archivedAt: null,
  worktreePath: null,
  branch: null,
  baseBranch: null,
  prUrl: null,
  prNumber: null,
  taskId: null,
};
export const MOVED_CHAT = {
  ...CHAT_BASE,
  id: '00000000-0000-0000-0000-000000000099',
  name: 'Moved',
};
export const RENAMED_CHAT = {
  ...CHAT_BASE,
  id: '00000000-0000-0000-0000-000000000077',
  name: 'Renamed',
};
export const PINNED_CHAT = {
  ...CHAT_BASE,
  id: '00000000-0000-0000-0000-000000000001',
  name: 'Pinned',
  pinnedAt: new Date('2026-01-03'),
  batchId: null,
};

const noFolders = () => ({
  folders: new Array<ChatFolder>(),
  chats: new Array<SidebarChatListItem>(),
});

/** The `chatFolders` half of the UnifiedSidebar suites' tRPC double. Set `data` to fill the query. */
export const chatFoldersStub = {
  data: noFolders(),
  setDataMock: vi.fn(),
  fileMock: vi.fn(async () => noFolders()),
  reset() {
    this.data = noFolders();
    this.setDataMock.mockClear();
    this.fileMock.mockClear();
  },
};

export const chatFoldersUtilsMock = {
  list: {
    invalidate: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    getData: () => chatFoldersStub.data,
    setData: chatFoldersStub.setDataMock,
  },
};

const mutation = (mutateAsync = vi.fn(async () => noFolders())) => ({
  useMutation: () => ({ mutateAsync }),
});
export const chatFoldersTrpcMock = {
  list: { useQuery: () => ({ data: chatFoldersStub.data }) },
  create: mutation(),
  rename: mutation(),
  remove: mutation(),
  file: mutation(chatFoldersStub.fileMock),
};
