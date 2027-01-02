import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BriefAnswer, BriefRow } from '@frink/shared/types/brief';
import type { ChatPeek } from '@frink/shared/types/brief/peek';
import * as connection from '../../../lib/connection';
import { DraftProvider } from '../../../lib/drafts';
import * as routes from '../../../navigation/routes';
import { LinkedChats } from '.';

const NOW = Date.UTC(2027, 0, 1, 12);
const LONG = `${'The table has fourteen settings and is read by every page. '.repeat(5)}Shall I move it?`;

function peek(id: string, row: Partial<BriefRow> = {}): ChatPeek {
  const chat = `Chat ${id}`;
  const target = { chatId: `chat-${id}`, subChatId: id };
  const waits: BriefRow = {
    key: id,
    kind: 'ask',
    ...target,
    chat,
    project: null,
    title: `Shall I do ${id}?`,
    why: null,
    options: ['Yes', 'No'],
    since: NOW - 3_600_000,
    reply: null,
    target,
    ...row,
  };
  return { id, chat, project: null, state: 'needs_you', says: null, at: NOW, target, row: waits };
}

const held = (text: string): BriefAnswer => ({
  id: 'answer-1',
  rowKey: 'a',
  text,
  state: 'held',
  sendsAt: NOW + 5_000,
  reason: null,
});

const push = vi.fn();
const refresh = vi.fn();
const request = vi.fn();
let close = () => {};
/** Shows the same chat with its next reply. */
let showNext = async () => {};

/** Shows a reply that links to these chats, as it is when the computer answers so. */
async function show(peeks: ChatPeek[], answers: BriefAnswer[] = []) {
  // SAFETY: only what the rows read of each hook is given; anything else would fail the test.
  vi.spyOn(connection, 'useConnection').mockReturnValue({ request, computers: [] } as never);
  // SAFETY: as above.
  vi.spyOn(connection, 'useResource').mockReturnValue({
    data: { peeks, answers },
    refresh,
  } as never);
  // SAFETY: as above.
  vi.spyOn(routes, 'useRootNavigation').mockReturnValue({ push, isFocused: () => true } as never);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const text = peeks.map(({ id, chat }) => `[${chat}](frink://chat/${id})`).join(' and ');
  const reply = (key: string) =>
    act(async () =>
      root.render(
        <DraftProvider>
          <LinkedChats key={key} text={text} isNewest isRunning={false}>
            The reply
          </LinkedChats>
        </DraftProvider>,
      ),
    );
  await reply('first');
  showNext = () => reply('next');
  close = () => act(() => root.unmount());
}

const words = () => document.body.textContent;
async function tap(name: string) {
  const button = [...document.querySelectorAll<HTMLElement>('[role="button"], button')].find(
    (node) => (node.getAttribute('aria-label') ?? node.textContent)?.includes(name),
  );
  if (!button) throw new Error(`No button "${name}" in: ${words()}`);
  await act(async () => button.click());
}
const box = () => document.querySelector('textarea');
async function type(text: string) {
  const field = box();
  if (!field) throw new Error('No box to type in');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, text);
  await act(async () => field.dispatchEvent(new Event('input', { bubbles: true })));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});
afterEach(() => {
  close();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it('sends the answer that was tapped, and takes it back on Undo', async () => {
  await show([peek('a', { before: 'It is ready.', after: 'It takes an hour.' })]);
  expect(words()).toContain('It is ready.Shall I do a?It takes an hour.');
  request.mockResolvedValueOnce(held('Yes'));
  await tap('Yes');
  expect(request).toHaveBeenCalledWith({
    type: 'answerPeek',
    rowKey: 'a',
    reply: null,
    text: 'Yes',
  });
  expect(words()).toContain('Sending: Yes');

  request.mockResolvedValueOnce({ undone: true });
  await tap('Undo');
  expect(request).toHaveBeenLastCalledWith({ type: 'undoPeek', id: 'answer-1' });
  expect(words()).not.toContain('Sending');
  expect(box()).toBeNull();
});

it('gives typed words back when they are taken back', async () => {
  await show([peek('a')]);
  await tap('Something else');
  await type('Only the first two');
  request.mockResolvedValueOnce(held('Only the first two'));
  await tap('Send answer');
  expect(words()).toContain('Sending: Only the first two');
  request.mockResolvedValueOnce({ undone: true });
  await tap('Undo');
  expect(box()?.value).toBe('Only the first two');
});

it('takes typing at once after "Something else"', async () => {
  await show([peek('a')]);
  await tap('Something else');
  expect(document.activeElement).toBe(box());
});

it('shows only the chat being answered while the keyboard is up', async () => {
  await show(['a', 'b', 'c', 'd'].map((id) => peek(id)));
  await tap('Something else');
  expect(words()).toContain('Shall I do a?');
  expect(words()).not.toContain('Shall I do b?');
  expect(words()).not.toContain('Show 2 more');
  await act(async () => box()?.blur());
  expect(words()).toContain('Shall I do b?');
});

it('keeps half-typed words for the next reply that names the chat', async () => {
  await show([peek('a')]);
  await tap('Something else');
  await type('Only the first');
  await showNext();
  expect(box()?.value).toBe('Only the first');
  expect(document.activeElement).not.toBe(box());
});

it('never puts half-typed words under a newer question of the same chat', async () => {
  const asks = (textHash: string) => peek('a', { reply: { messageId: textHash, textHash } });
  await show([asks('first')]);
  await tap('Something else');
  await type('Only the first');
  // SAFETY: only what the rows read is given; anything else would fail the test.
  vi.mocked(connection.useResource).mockReturnValue({
    data: { peeks: [asks('second')], answers: [] },
    refresh,
  } as never);
  await showNext();
  expect(words()).toContain('Shall I do a?');
  expect(box()?.value ?? '').toBe('');
});

it('says why an answer was not sent, and leaves the answers there', async () => {
  await show([peek('a')]);
  request.mockRejectedValueOnce(new Error('The chat has moved on.'));
  await tap('No');
  expect(words()).toContain('Not sent. The chat has moved on.');
  expect(words()).toContain('Yes');
});

it('gives refused words back, and never puts them under a newer question', async () => {
  const asks = (id: string, title: string) =>
    peek('a', { title, options: [], reply: { messageId: id, textHash: id } });
  await show([asks('first', 'Shall I do a?')]);
  await type('Only the first');
  request.mockRejectedValueOnce(new Error('The chat has moved on.'));
  await tap('Send answer');
  expect(words()).toContain('Not sent. The chat has moved on.');
  expect(box()?.value).toBe('Only the first');

  const refused: BriefAnswer = {
    ...held('Only the first'),
    state: 'refused',
    reason: 'The chat has moved on.',
  };
  // SAFETY: only what the rows read is given; anything else would fail the test.
  vi.mocked(connection.useResource).mockReturnValue({
    data: { peeks: [asks('second', 'Delete it all?')], answers: [refused] },
    refresh,
  } as never);
  await showNext();
  expect(words()).toContain('Delete it all?');
  expect(box()?.value).toBe('');
  expect(words()).toContain('You wrote: Only the first');
});

it('shows the chat’s own words beside a question that was put more plainly', async () => {
  await show([peek('a', { asked: 'Shall I downscale the assets?' })]);
  expect(words()).toContain('It asked: Shall I downscale the assets?');
});

it('keeps an answer that had already gone when Undo comes too late', async () => {
  await show([peek('a')], [held('Yes')]);
  request.mockRejectedValueOnce(new Error('Offline'));
  await tap('Undo');
  expect(words()).toContain('Sending: Yes');
  expect(refresh).toHaveBeenCalled();
});

it('opens one row at a time, and its chat on a tap on the name', async () => {
  await show([peek('a'), peek('b', { options: ['Later'] })]);
  expect(words()).not.toContain('Later');
  await tap('Shall I do b?');
  expect(words()).toContain('Later');
  await tap('Open Chat b');
  expect(push).toHaveBeenCalledWith('Chat', { id: 'chat-b', subChatId: 'b' });
});

it('shows two of many, and the rest when asked', async () => {
  await show(['a', 'b', 'c', 'd'].map((id) => peek(id)));
  expect(words()).not.toContain('Shall I do c?');
  await tap('Show 2 more');
  expect(words()).toContain('Shall I do d?');
});

it('leaves a permission to its own chat', async () => {
  await show([peek('a', { kind: 'review', why: 'It changes the database.' })]);
  expect(words()).toContain('It changes the database.');
  expect(words()).not.toContain('Yes');
  await tap('Open chat');
  expect(push).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
});

it('shows the end of a long question first, and all of it when asked', async () => {
  await show([peek('a', { title: LONG })]);
  expect(words()).toContain('Shall I move it?');
  expect(words()).not.toContain(LONG);
  await tap('Show more');
  expect(words()).toContain(LONG);
});
