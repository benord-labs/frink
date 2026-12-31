import { beforeEach, describe, expect, it } from 'vitest';
import { CUT_SHORT, limitWaitWorld, NOTICE_ONLY, WORKED } from '../../../limit-waits/test-fixtures';
import {
  _clearLiveStreamRegistryForTests,
  beginLiveStreamCompletion,
  recordLiveStreamError,
  recordLiveStreamStart,
  settleLiveStreamCompletion,
} from './registry';
import { isSettling, limitBeforeWork } from './turn-error';

describe('a usage limit before any work', () => {
  let made: ReturnType<typeof limitWaitWorld>;
  beforeEach(() => {
    made = limitWaitWorld();
    _clearLiveStreamRegistryForTests();
  });

  it.each([
    ['nothing but the notice', NOTICE_ONLY],
    [
      'the notice and Frink’s own note on the goal',
      [...NOTICE_ONLY, { type: 'data-goal', id: 'goal-1', data: { state: 'stopped' } }],
    ],
  ])('is told when the reply is %s', async (_, answer) => {
    await made.tab('t', { answer });
    expect(limitBeforeWork('t', made.world.db)).toEqual({ resetsAt: null });
  });

  it.each([
    ['the agent said something first', WORKED],
    ['a tool ran first', [CUT_SHORT[1], ...NOTICE_ONLY]],
    ['the turn ended on something else', [{ type: 'text', text: 'Posted.' }]],
  ])('is not told when %s, as running it again could do that twice', async (_, answer) => {
    await made.tab('t', { answer });
    expect(limitBeforeWork('t', made.world.db)).toBeNull();
  });

  it.each([
    ['nothing but the notice', NOTICE_ONLY, { resetsAt: null }],
    ['a tool that ran', [CUT_SHORT[1], ...NOTICE_ONLY], null],
  ])('reads a reply that could not be saved, with %s', async (_, finalParts, told) => {
    await made.tab('t', { answer: NOTICE_ONLY });
    const turn = { chatId: 'c', subChatId: 't', assistantMessageId: 'a', streamEpoch: 'e' };
    recordLiveStreamStart(turn);
    beginLiveStreamCompletion({ ...turn, finalParts, continuesWakeHold: false });
    expect(isSettling('t')).toBe(true);
    settleLiveStreamCompletion({ ...turn, terminalDurability: { durability: 'non-durable' } });
    expect(isSettling('t')).toBe(false);
    expect(limitBeforeWork('t', made.world.db)).toEqual(told);
  });

  it('does not call an unsaved reply without known parts empty', async () => {
    await made.tab('t', { answer: NOTICE_ONLY });
    recordLiveStreamError({
      chatId: 'c',
      subChatId: 't',
      assistantMessageId: 'b',
      streamEpoch: 'e2',
      error: "You've hit your limit \u00b7 resets 2:20pm (Europe/London)",
      terminalDurability: { durability: 'non-durable' },
    });
    expect(limitBeforeWork('t', made.world.db)).toBeNull();
  });

  it('does not read the turn before while this one still settles', async () => {
    await made.tab('t', { answer: NOTICE_ONLY });
    const first = { chatId: 'c', subChatId: 't', assistantMessageId: 'a', streamEpoch: 'e' };
    recordLiveStreamStart(first);
    beginLiveStreamCompletion({ ...first, finalParts: NOTICE_ONLY, continuesWakeHold: false });
    settleLiveStreamCompletion({ ...first, terminalDurability: { durability: 'non-durable' } });
    const second = { ...first, assistantMessageId: 'b', streamEpoch: 'e2' };
    recordLiveStreamStart(second);
    beginLiveStreamCompletion({
      ...second,
      finalParts: [CUT_SHORT[1], ...NOTICE_ONLY],
      continuesWakeHold: false,
    });
    expect(isSettling('t')).toBe(true);
    expect(limitBeforeWork('t', made.world.db)).toBeNull();
  });
});
