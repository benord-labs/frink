// @vitest-environment happy-dom
import { screen, waitFor } from '@testing-library/react';
import { useAtomValue } from 'jotai';
import { expect, it, vi } from 'vitest';
import type { BriefRow } from '../../../../shared/types/brief';
import { renderWithTrpc } from '../../test-utils/render-with-trpc';
import { chatAsksAtom } from '.';
import { asksByChat, useChatAsks } from './use-chat-asks';

vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

const row = (chatId: string, kind: BriefRow['kind'], title: string): BriefRow => ({
  key: `${kind}:${chatId}:${title}`,
  kind,
  chatId,
  subChatId: `${chatId}-1`,
  chat: 'Lamp photos',
  project: null,
  title,
  why: null,
  options: [],
  since: 0,
  reply: null,
  target: { chatId },
});

it('keeps the newest question of a chat, and leaves what has its own sign', () => {
  const asks = asksByChat([
    row('a', 'question', 'Blue or green?'),
    row('a', 'ask', 'Should I go on?'),
    row('b', 'plan', 'Has a plan for you to review'),
    row('c', 'review', 'Pull request #1 is ready to merge'),
  ]);
  expect([...asks]).toEqual([['a', 'Blue or green?']]);
});

function Asks({ working }: { working: ReadonlySet<string> }) {
  useChatAsks(working);
  return <p>{useAtomValue(chatAsksAtom).get('a') ?? 'nothing'}</p>;
}

it('reads the questions again when a chat stops working', async () => {
  let needs: BriefRow[] = [];
  const { rerender } = renderWithTrpc(<Asks working={new Set(['a'])} />, async () => needs);
  await waitFor(() => expect(screen.getByText('nothing')).toBeTruthy());
  needs = [row('a', 'ask', 'Should I go on?')];
  rerender(<Asks working={new Set()} />);
  expect(await screen.findByText('Should I go on?')).toBeTruthy();
});
