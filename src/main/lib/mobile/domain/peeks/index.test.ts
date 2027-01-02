import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAX_CHAT_LINKS } from '../../../../../shared/lib/chat-links';
import type { BriefAnswer } from '../../../../../shared/types/brief';
import type { ChatPeek } from '../../../../../shared/types/brief/peek';
import { type MobileRequest, mobileRequestSchema } from '../../../../../shared/types/remote/mobile';
import * as brief from '../../../brief';
import { answerPeekRequest, isPeekRequest } from '.';

const answer: BriefAnswer = {
  id: 'a1',
  rowKey: 'row',
  text: 'Yes',
  state: 'held',
  sendsAt: 1,
  reason: null,
};
const peek: ChatPeek = {
  id: 'sub-1',
  chat: 'Draft release notes',
  project: null,
  state: 'done',
  says: null,
  at: 1,
  target: { chatId: 'chat-1', subChatId: 'sub-1' },
  row: null,
};
const ask = (request: MobileRequest) => {
  if (!isPeekRequest(request)) throw new Error('Not about a linked chat');
  return answerPeekRequest(request);
};

afterEach(() => void vi.restoreAllMocks());

describe('the chats a reply links to, on the phone', () => {
  it('reads them together with how the answers to them stand', async () => {
    vi.spyOn(brief, 'peekChats').mockResolvedValue([peek]);
    vi.spyOn(brief, 'listAnswers').mockReturnValue([answer]);
    expect(await ask({ type: 'chatPeeks', ids: ['sub-1'] })).toEqual({
      peeks: [peek],
      answers: [answer],
    });
  });

  it('answers through the brief, which checks that the question is still the one that was read', async () => {
    const answerRow = vi.spyOn(brief, 'answerRow').mockResolvedValue(answer);
    const reply = { messageId: 'm1', textHash: 'h1' };
    expect(await ask({ type: 'answerPeek', rowKey: 'row', reply, text: 'Yes' })).toBe(answer);
    expect(answerRow).toHaveBeenCalledWith(
      expect.objectContaining({ rowKey: 'row', reply, text: 'Yes' }),
    );
  });

  it('says whether an answer could still be taken back', async () => {
    vi.spyOn(brief, 'undoAnswer')
      .mockReturnValueOnce({ ...answer, state: 'undone' })
      .mockReturnValueOnce(null);
    expect(await ask({ type: 'undoPeek', id: 'a1' })).toEqual({ undone: true });
    expect(await ask({ type: 'undoPeek', id: 'a1' })).toEqual({ undone: false });
  });

  it('refuses an empty answer and more chats than a reply is looked up for', () => {
    const isValid = (request: MobileRequest) => mobileRequestSchema.safeParse(request).success;
    const ids = Array.from({ length: MAX_CHAT_LINKS + 1 }, (_, index) => `sub-${index}`);
    expect(isValid({ type: 'chatPeeks', ids })).toBe(false);
    expect(isValid({ type: 'chatPeeks', ids: ids.slice(1) })).toBe(true);
    expect(isValid({ type: 'answerPeek', rowKey: 'row', reply: null, text: '  ' })).toBe(false);
  });
});
