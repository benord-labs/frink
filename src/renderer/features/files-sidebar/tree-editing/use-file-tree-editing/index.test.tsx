// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { observable } from '@trpc/server/observable';
import type { ClipboardEvent, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trpc } from '@/lib/trpc';
import { FILE_TREE_REVEAL_EVENT } from '../../refresh-trigger';
import { useFileTreeEditing } from './index';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

/** Every file change the tree asked for, in order, as `[procedure, input]`. */
const sent: Array<[path: string, input: unknown]> = [];
const client = trpc.createClient({
  links: [
    () =>
      ({ op }) =>
        observable((observer) => {
          sent.push([op.path, op.input]);
          observer.next({ result: { data: { results: [] } } });
          observer.complete();
        }),
  ],
});

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient();
  return (
    <trpc.Provider client={client} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </trpc.Provider>
  );
}

const TREE = `
  <button data-tree-path="src" data-tree-type="folder"></button>
  <button data-tree-path="src/a.ts" data-tree-type="file"></button>
  <button data-tree-path="src/b.ts" data-tree-type="file"></button>`;

function setup() {
  const tree = document.createElement('div');
  tree.innerHTML = TREE;
  const setShowModifiedOnly = vi.fn();
  const setPathToExpandAfterDrop = vi.fn();
  const view = renderHook(
    (props: { projectPath?: string; hasGitDiff?: boolean; showModifiedOnly?: boolean }) =>
      useFileTreeEditing({
        projectPath: '/one',
        hasGitDiff: true,
        showModifiedOnly: false,
        ...props,
        invalidateTree: vi.fn(),
        treeContainerRef: { current: tree },
        setPathToExpandAfterDrop,
        setShowModifiedOnly,
        acceptsExternalFiles: false,
      }),
    { initialProps: {}, wrapper },
  );
  return { ...view, setShowModifiedOnly, setPathToExpandAfterDrop };
}

/** Pastes into an element carrying the tree's handler; true when the handler took the paste. */
function paste(onPaste: (event: ClipboardEvent) => void) {
  const { container } = render(<div onPaste={onPaste} />);
  return !fireEvent.paste(container.children[0]);
}

beforeEach(() => {
  sent.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useFileTreeEditing', () => {
  it.each([
    ['a file', 'src/a.ts', 'file', 'src'],
    ['a folder', 'src', 'folder', 'src'],
    ['a file at the top', 'readme.md', 'file', ''],
  ] as const)(
    'pastes a copied file next to or inside %s that is selected',
    async (_, path, type, to) => {
      const { result } = setup();
      act(() => result.current.treeProps.onCopyItem('docs/x.md'));
      act(() => result.current.treeProps.onSelect(path, path, type));
      expect(paste(result.current.handlePasteEvent)).toBe(true);

      await waitFor(() =>
        expect(sent).toEqual([
          [
            'files.duplicateFile',
            { projectPath: '/one', relativePath: 'docs/x.md', destinationFolder: to },
          ],
        ]),
      );
      expect(result.current.treeProps.hasCopiedItem).toBe(false);
    },
  );

  it('forgets the copied path and the selection when the project changes', () => {
    const { result, rerender, setShowModifiedOnly } = setup();
    act(() => result.current.treeProps.onCopyItem('src/a.ts'));
    act(() => result.current.treeProps.onSelect('src/a.ts', 'a.ts', 'file'));
    rerender({ projectPath: '/two' });

    expect(paste(result.current.handlePasteEvent)).toBe(false);
    expect(result.current.multiSelect.getPrimary()).toBeNull();
    expect(setShowModifiedOnly).toHaveBeenCalledWith(false);
  });

  it('leaves the changed-files view once nothing is changed any more', () => {
    const { rerender, setShowModifiedOnly } = setup();
    rerender({ showModifiedOnly: true });
    expect(setShowModifiedOnly).not.toHaveBeenCalled();
    rerender({ showModifiedOnly: true, hasGitDiff: false });
    expect(setShowModifiedOnly).toHaveBeenCalledWith(false);
  });

  it('creates what was asked for at the top of the tree', async () => {
    const { result } = setup();
    act(() => result.current.setRootCreating('folder'));
    act(() => result.current.handleRootCreateConfirm('lib'));
    act(() => result.current.setRootCreating('file'));
    act(() => result.current.handleRootCreateConfirm('new.ts'));

    await waitFor(() =>
      expect(sent).toEqual([
        ['files.createFolder', { projectPath: '/one', relativePath: 'lib' }],
        ['files.createFile', { projectPath: '/one', relativePath: 'new.ts' }],
      ]),
    );
    expect(result.current.isInlineActive).toBe(false);
  });

  it('renames the file whose name is being edited', async () => {
    const { result } = setup();
    act(() => result.current.navigation.onStartRename('src/a.ts'));
    act(() => result.current.treeProps.onRenameConfirm('c.ts'));
    await waitFor(() =>
      expect(sent).toEqual([
        ['files.renameFile', { projectPath: '/one', relativePath: 'src/a.ts', newName: 'c.ts' }],
      ]),
    );
    expect(result.current.treeProps.renamingPath).toBeNull();
  });

  it('extends the selection with shift and adds single items with cmd', () => {
    const { result } = setup();
    act(() => result.current.navigation.onSelectByPath('src'));
    act(() =>
      result.current.treeProps.onModifiedClick('src/b.ts', 'b.ts', 'file', {
        shift: true,
        meta: false,
      }),
    );
    expect([...result.current.multiSelect.selection.paths]).toEqual([
      'src',
      'src/a.ts',
      'src/b.ts',
    ]);
    act(() =>
      result.current.treeProps.onModifiedClick('src/a.ts', 'a.ts', 'file', {
        shift: false,
        meta: true,
      }),
    );
    expect([...result.current.multiSelect.selection.paths]).toEqual(['src', 'src/b.ts']);
  });

  it.each([true, false])(
    'moves the selection to the Trash only when confirmed (%s)',
    async (yes) => {
      vi.stubGlobal('confirm', () => yes);
      const { result } = setup();
      act(() => result.current.navigation.onSelectAll());
      act(() => result.current.handleBatchDelete(['src/a.ts', 'src/b.ts']));
      act(() => result.current.handleDeleteFile('src/a.ts'));

      await act(() => Promise.resolve());
      expect(sent.map(([path]) => path)).toEqual(
        yes ? ['files.batchDeleteFiles', 'files.deleteFile'] : [],
      );
      expect(result.current.multiSelect.count).toBe(yes ? 0 : 3);
    },
  );

  it('opens the folder a file was moved into once the move is done', async () => {
    const revealed = vi.fn();
    window.addEventListener(
      FILE_TREE_REVEAL_EVENT,
      (event) => revealed(event instanceof CustomEvent && event.detail),
      { once: true },
    );
    const { result } = setup();
    act(() => result.current.treeProps.onMoveFile('a.ts', 'src'));
    expect(revealed).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(revealed).toHaveBeenCalledWith({ projectPath: '/one', folderPath: 'src' }),
    );
  });
});
