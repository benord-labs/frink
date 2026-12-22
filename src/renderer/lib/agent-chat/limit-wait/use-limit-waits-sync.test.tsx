// @vitest-environment happy-dom
import { cleanup, screen } from '@testing-library/react';
import { Chat } from '@ai-sdk/react';
import type { UIMessage } from 'ai';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentChatStore, pendingChatRetryAtomFamily } from '@/features/agents';
import { renderWithTrpc } from '../../test-utils/render-with-trpc';
import { trpc } from '../../trpc';
import { useLimitWaitsSync } from './use-limit-waits-sync';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
const listeners = vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
  return new Map<string, Listener>();
});

type Listener = Parameters<DesktopApi['on']>[1];
type DesktopApi = NonNullable<typeof window.desktopApi>;

beforeEach(() => {
  Object.assign(window, {
    desktopApi: {
      on: (channel: string, listener: Listener) => {
        listeners.set(channel, listener);
        return () => listeners.delete(channel);
      },
    },
  });
});
afterEach(cleanup);

function Sync() {
  useLimitWaitsSync();
  return null;
}

describe('useLimitWaitsSync', () => {
  it('reads the setting again when another window changes it', async () => {
    let enabled = true;
    const Setting = () => <p>{String(trpc.limitWaits.setting.useQuery().data?.enabled)}</p>;
    renderWithTrpc(
      <>
        <Sync />
        <Setting />
      </>,
      async () => ({ enabled }),
    );
    await screen.findByText('true');

    enabled = false;
    listeners.get('limit-waits:changed')?.({});
    await screen.findByText('false');
  });

  it('clears the stale Retry of a tab main carried on, and drops the reply a Retry replaced, noting its prompt', async () => {
    const messages: UIMessage[] = [
      { id: 'p-1', role: 'user', parts: [] },
      { id: 'a-1', role: 'assistant', parts: [] },
    ];
    const chat = new Chat<UIMessage>({ id: 'tab', messages });
    agentChatStore.set('tab', chat, 'chat-1');
    const store = getDefaultStore();
    store.set(pendingChatRetryAtomFamily('tab'), {
      chatId: 'chat-1',
      subChatId: 'tab',
      projectId: 'project-1',
      trigger: 'submit-message',
      errorCategory: 'RATE_LIMIT_SDK',
      errorText: "You've hit your limit",
      createdAt: 0,
    });
    renderWithTrpc(<Sync />, async () => []);

    listeners.get('limit-waits:changed')?.({
      subChatId: 'tab',
      carriedOn: { retry: { promptId: 'p-1', dropMessageId: 'a-1', at: 5 } },
    });

    await vi.waitFor(() => expect(chat.messages.map((m) => m.id)).toEqual(['p-1']));
    expect(chat.messages[0]?.metadata).toEqual({ limitCarryOn: { at: 5 } });
    expect(store.get(pendingChatRetryAtomFamily('tab'))).toBeNull();
  });
});
