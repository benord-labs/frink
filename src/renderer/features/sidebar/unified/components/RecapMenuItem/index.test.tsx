// @vitest-environment happy-dom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DropdownMenu, DropdownMenuContent } from '../../../../../components/ui/dropdown-menu';
import { renderWithTrpc } from '../../../../../lib/test-utils/render-with-trpc';
import { RecapMenuItem } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

it('leaves this chat out of catch-ups, or lets it back in', async () => {
  let leftOut = ['other'];
  renderWithTrpc(
    <DropdownMenu open>
      <DropdownMenuContent>
        <RecapMenuItem chatId="a" />
      </DropdownMenuContent>
    </DropdownMenu>,
    async ({ path, input }) => {
      if (path === 'brief.leftOut') return leftOut;
      // SAFETY: the item's typed mutation is the only other call.
      const change = input as { chatId: string; leftOut: boolean };
      leftOut = change.leftOut ? [...leftOut, change.chatId] : ['other'];
      return null;
    },
  );
  const item = (name: string) => screen.findByRole('menuitem', { name });

  const leaveOut = await item('Leave out of catch-ups');
  await waitFor(() => expect(leaveOut.hasAttribute('data-disabled')).toBe(false));
  fireEvent.click(leaveOut);
  await item('Include in catch-ups');
  expect(leftOut).toEqual(['other', 'a']);
});
