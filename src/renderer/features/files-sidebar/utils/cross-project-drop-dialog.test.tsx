// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import superjson, { type SuperJSONResult } from 'superjson';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TRPCProvider } from '@/contexts/TRPCProvider';
import { CrossProjectDropDialog } from '../CrossProjectDropDialog';

type BridgeReply = { id: number; result: { type: 'data'; data: SuperJSONResult } };
type Bridge = { calls: string[]; answer: SuperJSONResult; reply: (message: BridgeReply) => void };
type BatchAnswer = {
  completed?: string[] | Array<{ sourcePath: string; destPath: string }>;
  conflicts?: Array<{ path: string; name: string }>;
  errors?: Array<{ path: string; error: string }>;
};

/** Stands in for the main process: records each call and answers it with `bridge.answer`. */
const bridge = vi.hoisted(() => {
  const state: Bridge = { calls: [], answer: { json: null }, reply: () => {} };
  Object.assign(globalThis, {
    electronTRPC: {
      onMessage: (reply: Bridge['reply']) => {
        state.reply = reply;
      },
      sendMessage: ({ operation }: { operation: { id: number; path: string } }) => {
        state.calls.push(operation.path);
        queueMicrotask(() =>
          state.reply({ id: operation.id, result: { type: 'data', data: state.answer } }),
        );
      },
    },
  });
  return state;
});

const ITEMS = ['a.ts', 'b.ts'].map((name) => ({ path: name, name, type: 'file' as const }));
const MOVED = ITEMS.map(({ path }) => ({ sourcePath: path, destPath: path }));
const COPIED = ITEMS.map(({ path }) => path);
const FAILED = [{ path: 'b.ts', error: 'no access' }];

/** Drops both items on another project, then presses C (copy) or M (move). */
function dropBatch(key: string, answer: BatchAnswer) {
  bridge.answer = superjson.serialize({ conflicts: [], completed: [], errors: [], ...answer });
  const onClose = vi.fn();
  render(
    <TRPCProvider>
      <CrossProjectDropDialog
        dropInfo={{
          sourcePath: 'a.ts',
          sourceName: 'a.ts',
          sourceProjectPath: '/from',
          destProjectPath: '/to',
          destFolder: '',
          items: ITEMS,
        }}
        onClose={onClose}
      />
    </TRPCProvider>,
  );
  fireEvent.keyDown(screen.getByRole('alertdialog'), { key });
  return onClose;
}

const shownToasts = () => toast.getToasts().map((t) => ('title' in t ? t.title : undefined));

beforeEach(() => {
  bridge.calls.length = 0;
});

afterEach(() => {
  cleanup();
  toast.dismiss();
});

it.each([
  ['c', 'batchCrossProjectCopy', { completed: COPIED }, 'Copied 2 items'],
  ['m', 'batchCrossProjectMove', { completed: MOVED }, 'Moved 2 items'],
  ['c', 'batchCrossProjectCopy', {}, 'No items were copied'],
  ['m', 'batchCrossProjectMove', {}, 'No items were moved'],
  [
    'c',
    'batchCrossProjectCopy',
    { completed: ['a.ts'], errors: FAILED },
    'Copied 1 item, 1 failed',
  ],
  ['m', 'batchCrossProjectMove', { errors: FAILED }, '1 item failed to move'],
])('key %s calls %s and, given %o, says "%s"', async (key, procedure, answer, message) => {
  const onClose = dropBatch(key, answer);
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(bridge.calls).toEqual([`files.${procedure}`]);
  expect(shownToasts()).toEqual([message]);
});

it('stays open on a conflict and shows what failed', async () => {
  const onClose = dropBatch('c', { conflicts: [ITEMS[0]], errors: FAILED });
  await screen.findByText('1 conflict found');
  expect(screen.getByRole('alert').textContent).toBe('1 item failed');
  expect(onClose).not.toHaveBeenCalled();
  expect(shownToasts()).toEqual([]);
});
