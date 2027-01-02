// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { TooltipProvider } from '../../../../components/ui/tooltip';
import { RenderFileMentions } from '../render-file-mentions';

vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

afterEach(cleanup);

const target = { chatId: 'c', subChatId: 'tab-1', messageId: 'm' };
const peek = {
  id: 'tab-1',
  chat: 'Lamp photos, smaller',
  project: 'lamp-shop',
  state: 'done',
  says: 'All smaller now.',
  at: Date.now(),
  target,
  row: null,
};

function show(found: unknown[]) {
  const asked = vi.fn();
  renderWithTrpc(
    <TooltipProvider>
      <RenderFileMentions text="Do it like @[chat:tab-1:Lamp photos] did" />
    </TooltipProvider>,
    async ({ path, input }) => {
      if (path === 'brief.peek') return found;
      asked(path, input);
      return null;
    },
  );
  return asked;
}

it('opens the chat on a press, and only then', async () => {
  const asked = show([peek]);
  const chip = await screen.findByRole('button', { name: 'Lamp photos' });
  expect(asked).not.toHaveBeenCalled();
  fireEvent.click(chip);
  await waitFor(() => expect(asked).toHaveBeenCalledWith('brief.openTarget', target));
});

it('is the name of a chat that is gone', async () => {
  show([]);
  expect(await screen.findByText('Lamp photos')).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});
