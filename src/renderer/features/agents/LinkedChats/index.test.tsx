// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, onTestFinished, vi } from 'vitest';
import { z } from 'zod';
import { ChatMarkdownRenderer } from '@/components/chat-markdown-renderer';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import type { BriefAnswer, BriefRow } from '../../../../shared/types/brief';
import type { ChatPeek } from '../../../../shared/types/brief/peek';
import { LinkedChats } from '.';

vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

const target = { chatId: 'c', subChatId: 'tab-1', messageId: 'm' };
const peek: ChatPeek = {
  id: 'tab-1',
  chat: 'Lamp photos',
  project: 'lamp-shop',
  state: 'needs_you',
  says: 'Should I make them smaller?',
  at: Date.now(),
  target,
  row: {
    key: 'ask:tab-1',
    kind: 'ask',
    chatId: 'c',
    subChatId: 'tab-1',
    chat: 'Lamp photos',
    project: 'lamp-shop',
    title: 'Should I make them smaller?',
    why: null,
    options: ['Yes', 'No'],
    since: Date.now(),
    reply: { messageId: 'm', textHash: 'h' },
    target,
  },
};
const TEXT = 'See [the photos](frink://chat/tab-1) and [an old one](frink://chat/gone).';

const wordsSchema = z.object({ text: z.string() });

type Shown = {
  isNewest?: boolean;
  fails?: string;
  /** Why the chat does not take an answer. */
  refuses?: string;
  answers?: BriefAnswer[];
  row?: Partial<BriefRow>;
};

function show({ isNewest = true, fails, refuses, answers = [], row = {} }: Shown = {}) {
  const peeked = vi.fn();
  const asked = Object.assign(vi.fn(), { peeked });
  renderWithTrpc(
    <LinkedChats text={TEXT} isNewest={isNewest} isStreaming={false}>
      <ChatMarkdownRenderer content={TEXT} />
    </LinkedChats>,
    async ({ path, input }) => {
      if (path === 'brief.peek') peeked();
      if (path === 'brief.peek') return [{ ...peek, row: peek.row && { ...peek.row, ...row } }];
      if (path === 'brief.answers') return [...answers];
      asked(path, input);
      if (path === 'brief.undo') return true;
      if (path !== 'brief.answer') return null;
      if (fails) throw new Error(fails);
      const answer: BriefAnswer = {
        id: 'a',
        rowKey: 'ask:tab-1',
        ...wordsSchema.parse(input),
        state: refuses ? 'refused' : 'held',
        sendsAt: 1,
        reason: refuses ?? null,
      };
      if (refuses) answers.splice(0, 1, answer);
      return answer;
    },
  );
  return asked;
}

it('opens a linked chat where it asks, and leaves one that is gone as words', async () => {
  const asked = show();
  fireEvent.click(await screen.findByRole('link', { name: 'the photos' }));
  await waitFor(() => expect(asked).toHaveBeenCalledWith('brief.openTarget', target));
  expect(screen.queryByRole('link', { name: 'an old one' })).toBeNull();
  expect(screen.getByText(/an old one/)).toBeTruthy();
});

it('sends an answer once, with the question it was given for, and offers to undo it', async () => {
  const asked = show();
  const yes = await screen.findByRole('button', { name: 'Yes' });
  fireEvent.click(yes);
  fireEvent.click(yes);
  await screen.findByRole('button', { name: 'Undo' });
  const sent = asked.mock.calls.filter(([path]) => path === 'brief.answer');
  expect(sent).toEqual([
    ['brief.answer', { rowKey: 'ask:tab-1', reply: peek.row?.reply, text: 'Yes' }],
  ]);
});

/** Call it before `show`. What it returns tells every listener that something has changed. */
function onChanges(): () => void {
  const listeners: (() => void)[] = [];
  const on = (_channel: string, heard: () => void) => {
    listeners.push(heard);
    return () => undefined;
  };
  vi.stubGlobal('desktopApi', { on });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return () => {
    for (const heard of listeners) heard();
  };
}

it('says an answer is sent once it has left', async () => {
  const change = onChanges();
  const answers: BriefAnswer[] = [];
  show({ answers });
  fireEvent.click(await screen.findByRole('button', { name: 'Yes' }));
  await screen.findByRole('button', { name: 'Undo' });
  const sent: BriefAnswer = {
    id: 'a',
    rowKey: 'ask:tab-1',
    text: 'Yes',
    state: 'sent',
    sendsAt: Date.now() + 1000,
    reason: null,
  };
  answers.push(sent);
  change();
  expect(await screen.findByText('Sent: Yes')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

it('says why an answer was not sent, and lets you answer again', async () => {
  show({ fails: 'That chat has moved on.' });
  fireEvent.click(await screen.findByRole('button', { name: 'Yes' }));
  expect(await screen.findByText('Not sent. That chat has moved on.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Yes' })).toBeTruthy();
});

it('gives typed words back when they are refused, but never to a newer question', async () => {
  const change = onChanges();
  const row: Partial<BriefRow> = { options: [] };
  show({ row, refuses: 'That chat has moved on.' });
  const box = await screen.findByRole('textbox');
  fireEvent.change(box, { target: { value: 'Only the big ones' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await screen.findByText('Not sent. That chat has moved on.');
  expect(screen.getByRole('textbox')).toHaveProperty('value', 'Only the big ones');

  Object.assign(row, { title: 'Delete them?', reply: { messageId: 'm2', textHash: 'h2' } });
  change();
  await screen.findByText('Delete them?');
  expect(screen.getByRole('textbox')).toHaveProperty('value', '');
  expect(screen.getByText(/You wrote: Only the big ones/)).toBeTruthy();
});

it('keeps the question while its refused answer is being changed', async () => {
  const change = onChanges();
  const row: Partial<BriefRow> = { options: [] };
  const asked = show({ row, refuses: 'Try again.' });
  const box = await screen.findByRole('textbox');
  fireEvent.change(box, { target: { value: 'Only the big ones' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await screen.findByText('Not sent. Try again.');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'All of them' } });

  Object.assign(row, { title: 'Delete them?', reply: { messageId: 'm2', textHash: 'h2' } });
  change();
  await waitFor(() => expect(asked.peeked).toHaveBeenCalledTimes(2));
  // Long enough for the newer question to have been drawn.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  await waitFor(() =>
    expect(asked).toHaveBeenLastCalledWith('brief.answer', {
      rowKey: 'ask:tab-1',
      reply: peek.row?.reply,
      text: 'All of them',
    }),
  );
});

it('shows the chat’s own words beside a question that was put more plainly', async () => {
  show({ row: { asked: 'Shall I downscale the assets?' } });
  expect(await screen.findByText('It asked: Shall I downscale the assets?')).toBeTruthy();
});

it('reads only its own chats again when something changes', async () => {
  const change = onChanges();
  const peeked: unknown[] = [];
  const reply = (id: string) => `See [it](frink://chat/${id}).`;
  renderWithTrpc(
    <>
      {['one', 'two', 'three'].map((id) => (
        <LinkedChats key={id} text={reply(id)} isNewest={false} isStreaming={false}>
          {id}
        </LinkedChats>
      ))}
    </>,
    async ({ path, input }) => {
      if (path === 'brief.peek') peeked.push(input);
      return [];
    },
  );
  await waitFor(() => expect(peeked).toHaveLength(3));
  change();
  await waitFor(() => expect(peeked.length).toBeGreaterThan(3));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(peeked).toHaveLength(6);
});

it('asks nothing under a reply that is no longer the newest', async () => {
  show({ isNewest: false });
  await screen.findByRole('link', { name: 'the photos' });
  expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull();
});

it('sends own words on Enter, and gives them back when they are undone', async () => {
  const asked = show({ row: { options: [] } });
  const box = await screen.findByRole('textbox');
  fireEvent.change(box, { target: { value: 'Only the big ones' } });
  fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
  expect(asked).not.toHaveBeenCalled();
  fireEvent.keyDown(box, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(asked).toHaveBeenCalledWith('brief.undo', { id: 'a' }));
  expect(await screen.findByDisplayValue('Only the big ones')).toBeTruthy();
});

it('always shows what a long question asks, and the rest on a press', async () => {
  const start = 'The old shop has many photos. '.repeat(12).trim();
  show({ row: { title: `${start} Should I delete them?` } });
  expect(await screen.findByText('Should I delete them?')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
  expect(screen.getByText(`${start} Should I delete them?`)).toBeTruthy();
});

it('shows the words a short question leans on, before and after it', async () => {
  show({
    row: { before: 'They take 11 minutes to send.', after: 'The old ones stay as they are.' },
  });
  const question = await screen.findByText('Should I make them smaller?');
  expect(question.previousElementSibling?.textContent).toBe('They take 11 minutes to send.');
  expect(question.nextElementSibling?.textContent).toBe('The old ones stay as they are.');
});

it('opens a chat that wants to run something, and does not answer it here', async () => {
  const asked = show({ row: { kind: 'review', title: 'Wants to run a command', options: [] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Open chat' }));
  await waitFor(() => expect(asked).toHaveBeenCalledWith('brief.openTarget', target));
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('leaves the rest of the reply as it is when its first link arrives', async () => {
  const reply = (text: string) => (
    <LinkedChats text={text} isNewest isStreaming>
      <input aria-label="opened step" />
    </LinkedChats>
  );
  const { rerender } = renderWithTrpc(reply('Looking'), async () => []);
  const step = screen.getByRole('textbox');
  rerender(reply(TEXT));
  expect(screen.getByRole('textbox')).toBe(step);
});
