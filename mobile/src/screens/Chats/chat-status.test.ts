import { describe, expect, it } from 'vitest';
import type { MobileChatSummary, MobileOverview } from '@frink/shared/types/remote/mobile';
import { overviewFixture } from '../../../tests/fixtures/data';
import { chatSignals, chatStatus } from './chat-status';

const chat = (fields: Partial<MobileChatSummary> = {}): MobileChatSummary => ({
  id: 'chat',
  name: 'Count the boxes',
  projectId: 'stockroom',
  projectName: 'Stockroom',
  activity: 'idle',
  kind: 'chat',
  lastActiveAt: '2026-10-05T10:00:00.000Z',
  ...fields,
});
const [TASK] = overviewFixture().queue;
const [QUESTION] = overviewFixture().questions;
const [PERMISSION] = overviewFixture().permissions;

/** An overview whose queue holds this chat's tasks, in this order. */
const overview = (
  statuses: string[] = [],
  asks: Partial<Pick<MobileOverview, 'questions' | 'permissions'>> = {},
): MobileOverview => ({
  ...overviewFixture(),
  questions: [],
  permissions: [],
  ...asks,
  queue: statuses.map((status) => ({ ...TASK, chatId: 'chat', status })),
});
const word = (row: MobileChatSummary, data?: MobileOverview) =>
  chatStatus(row, chatSignals(data))?.word;

describe('chatStatus', () => {
  const asks = { questions: [{ ...QUESTION, chatId: 'chat' }] };

  it('puts what waits for you first, then live work, then its task', () => {
    const busy = chat({ activity: 'running', planOpen: true });
    expect(word(busy, overview(['failed'], asks))).toBe('Waiting');
    expect(word(busy, overview(['failed']))).toBe('Plan');
    expect(word(chat({ activity: 'running' }), overview(['failed']))).toBe('Running');
    expect(word(chat({ activity: 'background' }), overview(['running']))).toBe('Background');
    expect(word(chat(), overview(['failed']))).toBe('Fail');
    expect(chatStatus(chat(), chatSignals(overview()))).toBeNull();
  });

  it('waits for a permission as for a question, and only in the chat that asks', () => {
    const data = overview([], { permissions: [{ ...PERMISSION, chatId: 'chat' }] });
    expect(word(chat(), data)).toBe('Waiting');
    expect(word(chat({ id: 'other' }), data)).toBeUndefined();
  });

  it('shows a reviewed task’s plan as an open plan', () => {
    expect(
      chatStatus(chat({ activity: 'running' }), chatSignals(overview(['plan_ready']))),
    ).toEqual({ word: 'Plan', spoken: 'Plan awaiting approval', tone: 'info', mark: 'plan' });
  });

  it('names a chat with several tasks after the one that needs you most', () => {
    expect(word(chat(), overview(['done', 'needs_attention', 'failed']))).toBe('Attention');
    expect(word(chat(), overview(['running', 'done']))).toBe('Review');
  });

  it('still says something for a status the lists have no word for', () => {
    expect(word(chat(), overview(['interrupted']))).toBe('Interrupted');
    expect(word(chat(), overview(['interrupted', 'pending']))).toBe('Queue');
  });

  it('says only what the chat itself knows before the overview is here', () => {
    expect(word(chat())).toBeUndefined();
    expect(word(chat({ activity: 'running' }))).toBe('Running');
  });
});
