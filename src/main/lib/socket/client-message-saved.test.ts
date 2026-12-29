import { BrowserWindow } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A send that no window initiated (the phone) must still put the user bubble in every window.
vi.mock('electron', () => ({
  app: { getPath: (name: string) => (name === 'home' ? '/tmp/frink-test-home' : '/tmp') },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

const { appendUserMessageLocalMock } = vi.hoisted(() => ({
  appendUserMessageLocalMock: vi.fn(async () => {}),
}));

vi.mock('../db', () => ({ getDatabase: vi.fn(() => ({}) as unknown) }));
vi.mock('../db/repos/project-ai-accounts', () => ({ assertChatLogin: vi.fn() }));

vi.mock('../db/repos/sub-chats', () => ({
  appendUserMessage: appendUserMessageLocalMock,
  readSubChatRow: vi.fn(() => ({ sessionId: null })),
  resolveSendMode: vi.fn(async (_db: unknown, _id: string, intent?: string) => intent ?? 'agent'),
  setStreamId: vi.fn(async () => {}),
  markPlanApproved: vi.fn(async () => {}),
}));

vi.mock('../credentials', () => ({
  getClaudeCodeTokenByLabel: vi.fn(),
  getDefaultClaudeCodeToken: vi.fn(),
  isResolvedCredential: () => true,
}));

import { getDatabase } from '../db';
import { assertChatLogin } from '../db/repos/project-ai-accounts';
import * as transcripts from '../db/repos/sub-chat-messages';
import { setStreamId } from '../db/repos/sub-chats';
import { chats, subChatMessages, subChats } from '../db/schema';
import { freshDb } from '../db/test-utils/fresh-db';
import { onExecuteRequest, sendMessage } from './client';
import { DuplicateMessageError } from './execution/send-admission';
import { onLiveChatEvent, TURN_SENT } from './streaming/live-stream/events';

const send = vi.fn();
const events: string[] = [];

async function sendFromPhone(over: Record<string, unknown> = {}): Promise<void> {
  const off = onExecuteRequest((p: { onExecutionStarted?: (e?: Error) => void }) => {
    events.push('execute');
    p.onExecutionStarted?.();
  });
  try {
    await sendMessage({
      chatId: 'c1',
      subChatId: 's1',
      projectId: 'p1',
      trigger: 'submit-message',
      userMessage: {
        id: 'u1',
        role: 'user',
        parts: [{ type: 'text', text: 'hi' }],
        metadata: { source: 'mobile' },
      },
      ...over,
    } as unknown as Parameters<typeof sendMessage>[0]);
  } finally {
    off();
  }
}

describe('sendMessage → socket:message-saved', () => {
  beforeEach(() => {
    events.length = 0;
    send.mockReset();
    send.mockImplementation((channel: string) => events.push(channel));
    appendUserMessageLocalMock.mockReset();
    appendUserMessageLocalMock.mockResolvedValue(undefined);
    // A phone send replays the stored transcript; the stubbed database has none.
    vi.spyOn(transcripts, 'readTranscript').mockClear().mockReturnValue({ rows: [], messages: [] });
    vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([
      { isDestroyed: () => false, webContents: { isCrashed: () => false, id: 1, send } },
    ] as unknown as ReturnType<typeof BrowserWindow.getAllWindows>);
  });

  it('broadcasts the persisted user message before the turn is dispatched', async () => {
    await sendFromPhone();

    expect(send).toHaveBeenCalledWith('socket:message-saved', {
      chatId: 'c1',
      subChatId: 's1',
      message: {
        id: 'u1',
        role: 'user',
        parts: [{ type: 'text', text: 'hi' }],
        metadata: { source: 'mobile' },
      },
    });
    expect(events.indexOf('socket:message-saved')).toBeLessThan(events.indexOf('execute'));
  });

  it('says in this process that a turn was sent, once it has started and only then', async () => {
    const off = onLiveChatEvent(({ channel, subChatId }) => {
      if (channel === TURN_SENT) events.push(`sent ${subChatId}`);
    });
    try {
      await sendFromPhone();
      expect(events.slice(-2)).toEqual(['execute', 'sent s1']);
      expect(send.mock.calls.map(([channel]) => channel)).not.toContain(TURN_SENT);

      vi.mocked(assertChatLogin).mockRejectedValueOnce(new Error('No login'));
      events.length = 0;
      await expect(sendFromPhone()).rejects.toThrow('No login');
      expect(events).not.toContain('sent s1');
    } finally {
      off();
    }
  });

  it("stamps a dispatched prompt with its task, the resume gate's proof the prompt was sent", async () => {
    await sendFromPhone({ dispatchTaskId: 'task-1' });

    expect(appendUserMessageLocalMock).toHaveBeenCalledWith(
      expect.anything(),
      's1',
      expect.objectContaining({ metadata: { source: 'mobile', dispatchTaskId: 'task-1' } }),
    );
  });

  it('never persists a dispatch stamp the caller supplied in metadata', async () => {
    await sendFromPhone({
      userMessage: {
        id: 'u1',
        role: 'user',
        parts: [{ type: 'text', text: 'hi' }],
        metadata: { source: 'mobile', dispatchTaskId: 'forged' },
      },
    });

    expect(appendUserMessageLocalMock).toHaveBeenCalledWith(
      expect.anything(),
      's1',
      expect.objectContaining({ metadata: { source: 'mobile' } }),
    );
  });

  it('does not broadcast a regenerate, which appends no new user message', async () => {
    await sendFromPhone({ trigger: 'regenerate-message' });

    expect(send).not.toHaveBeenCalledWith('socket:message-saved', expect.anything());
  });

  it('does not announce a user message that failed to persist', async () => {
    appendUserMessageLocalMock.mockRejectedValueOnce(new Error('disk full'));

    await sendFromPhone();

    expect(send).not.toHaveBeenCalledWith('socket:message-saved', expect.anything());
  });

  it('keeps the message but never starts a turn in a chat whose login was removed', async () => {
    const blocked = Object.assign(new Error('removed'), { category: 'LOGIN_REMOVED' });
    vi.mocked(assertChatLogin).mockRejectedValueOnce(blocked);
    vi.mocked(setStreamId).mockClear();

    await expect(sendFromPhone()).rejects.toBe(blocked);

    expect(send).toHaveBeenCalledWith('socket:message-saved', expect.anything());
    expect(events).not.toContain('execute');
    expect(setStreamId).not.toHaveBeenCalled();
  });

  it('refuses a resent phone message by id without reading the transcript', async () => {
    const db = freshDb();
    db.insert(chats).values({ id: 'c1' }).run();
    db.insert(subChats).values({ id: 's1', chatId: 'c1' }).run();
    db.insert(subChatMessages).values({ subChatId: 's1', seq: 0, message: '{"id":"u1"}' }).run();
    vi.mocked(getDatabase).mockReturnValueOnce(db);
    const readTranscript = vi.spyOn(transcripts, 'readTranscript');
    const off = onExecuteRequest(() => events.push('execute'));
    const payload: Parameters<typeof sendMessage>[0] = {
      chatId: 'c1',
      subChatId: 's1',
      projectId: 'p1',
      trigger: 'submit-message',
      userMessage: { id: 'u1', role: 'user', parts: [] },
    };

    await expect(sendMessage(payload, { rejectIfBusy: true }).finally(off)).rejects.toBeInstanceOf(
      DuplicateMessageError,
    );

    expect(readTranscript).not.toHaveBeenCalled();
    expect(appendUserMessageLocalMock).not.toHaveBeenCalled();
    expect(events).not.toContain('execute');
  });
});
