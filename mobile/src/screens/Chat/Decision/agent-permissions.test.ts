import { expect, it } from 'vitest';
import type { MobilePermission } from '@frink/shared/types/remote/mobile';
import { agentPermissions } from './agent-permissions';

const permission = (
  requestId: string,
  chatId: string,
  subAgentTitle?: string,
): MobilePermission => ({
  requestId,
  chatId,
  subChatId: `${chatId}-1`,
  title: 'Allow write in Stockroom?',
  description: 'photos/lamp.png',
  supported: true,
  ...(subAgentTitle && { subAgentTitle }),
});
const lamp = {
  chatId: 'lamp',
  subChatId: 'lamp-1',
  title: 'Clean lamp photo',
  provider: 'Codex',
  state: 'needs_permission' as const,
};
const step = { type: 'tool' as const, id: 'ask', name: 'ask', state: 'completed' as const };
const messages = [
  { id: 'u', role: 'user', text: 'Tidy it' },
  { id: 'a', role: 'assistant', text: '', parts: [step, { ...step, agent: lamp }] },
];

it('finds what the sub-agents of this chat wait for, and names them', () => {
  const open = [permission('own', 'lamp', 'Lamp'), permission('other', 'else')];
  expect(agentPermissions({ messages, permissions: [] }, open)).toEqual([open[0]]);
  // An older computer sends no name.
  expect(agentPermissions({ messages, permissions: [] }, [permission('own', 'lamp')])).toEqual([
    permission('own', 'lamp', 'Clean lamp photo'),
  ]);
});

it('leaves out what the chat shows already', () => {
  const own = permission('own', 'lamp');
  expect(agentPermissions({ messages, permissions: [own] }, [own])).toEqual([]);
});
