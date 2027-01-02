import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TalkAsk } from '../../../../../shared/types/talk';
import { readerHost } from '../../../bot/reader';
import { readAnswer } from './answer';

const send: TalkAsk = { id: '1', kind: 'send', chat: 'Payments', text: 'Use "Postgres"' };
const start: TalkAsk = { id: '2', kind: 'start', chat: 'New chat in Shop', text: 'Fix it' };
const stop: TalkAsk = { id: '3', kind: 'stop', chat: 'Search', text: 'Stop what it is doing' };

describe('reading an answer', () => {
  const askClaude = readerHost.ask;
  const ask = vi.fn<typeof readerHost.ask>();
  beforeEach(() => {
    ask.mockReset();
    readerHost.ask = ask;
  });
  afterEach(() => {
    readerHost.ask = askClaude;
  });

  it.each([
    [send, 'Send to the chat "Payments": "Use \\"Postgres\\""'],
    [start, 'New chat in Shop, with this task: "Fix it"'],
    [stop, 'Stop what the chat "Search" is doing'],
  ])('puts the whole act of %o beside their words', async (asked, action) => {
    ask.mockResolvedValue('yes');
    await readAnswer(asked, 'Works for me.\nDo it tonight.');
    expect(ask).toHaveBeenCalledOnce();
    expect(JSON.parse(ask.mock.calls[0][1])).toEqual({
      action,
      bot: null,
      owner: ['Works for me.', 'Do it tonight.'],
    });
  });

  it.each([
    ['yes', true],
    ['no', false],
    ['other', null],
    [null, null],
  ])('takes %s for %s', async (reply, yes) => {
    ask.mockResolvedValue(reply);
    expect(await readAnswer(send, 'Works for me.')).toBe(yes);
  });
});
