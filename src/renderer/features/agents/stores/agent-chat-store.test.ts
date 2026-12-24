// @vitest-environment happy-dom
import type { Chat } from '@ai-sdk/react';
import type { UIMessage } from 'ai';
import { expect, it } from 'vitest';
import { cleanupChatScopedState } from '../../../lib/atoms/atom-family-factory';
import { appStore } from '../../../lib/jotai-store';
import '../main/active-chat/hooks/useCacheCleanup';
import { agentChatStore } from './agent-chat-store';
import { messageAtomFamily, syncMessagesWithStatusAtom } from './message-store';

it('lets go of a removed chat’s messages, and keeps every other chat’s', () => {
  // SAFETY: the store only holds the instance; nothing here calls it.
  const chat = {} as Chat<UIMessage>;
  agentChatStore.set('removed-tab-1', chat, 'removed');
  agentChatStore.set('removed-tab-2', chat, 'removed');
  agentChatStore.set('kept-tab', chat, 'kept');
  for (const subChatId of ['removed-tab-1', 'kept-tab']) {
    appStore.set(syncMessagesWithStatusAtom, {
      messages: [{ id: `${subChatId}-message`, role: 'user', parts: [] }],
      status: 'streaming',
      subChatId,
    });
  }

  cleanupChatScopedState('removed');

  expect(agentChatStore.has('removed-tab-1')).toBe(false);
  expect(agentChatStore.has('removed-tab-2')).toBe(false);
  expect(agentChatStore.has('kept-tab')).toBe(true);
  expect(appStore.get(messageAtomFamily('removed-tab-1-message'))).toBeNull();
  expect(appStore.get(messageAtomFamily('kept-tab-message'))).not.toBeNull();
});
