// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { BotChatGate } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

afterEach(cleanup);

const renderGate = (isBot: boolean) =>
  renderWithTrpc(
    <BotChatGate chatId="c1">
      <textarea aria-label="Message" />
    </BotChatGate>,
    async () => ({ id: 'c1', isBot }),
  );

it('has no message box where the bot did a job, and says where to answer', async () => {
  renderGate(true);
  expect(await screen.findByText(/worked here/)).toHaveTextContent('in its own chat');
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

it('leaves the message box in every other chat', () => {
  renderGate(false);
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument();
});
