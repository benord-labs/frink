import { beforeEach, describe, expect, it } from 'vitest';
import { buildWakeHoldIo } from '../socket/streaming/wake-hold-io';
import { deleteActiveExecution, setActiveExecution } from '../socket/streaming/execution-registry';
import { _resetOpenTurnsForTests, freezeOpenTurns, saveOpenTurnsWith } from './open-turns';

const TESTS = { id: 'b1', label: 'Command', description: 'npm test', stoppable: true };
const DOCS = { id: 'a1', label: 'Agent', description: 'fix the docs', stoppable: true };

/** A tab driven through the two registries the app drives, and what was last saved for it. */
function trackedTab() {
  const saved = new Map<string, unknown>();
  saveOpenTurnsWith((id, turn) => {
    if (turn) saved.set(id, turn);
    else saved.delete(id);
  });
  const ignore = () => {};
  const io = buildWakeHoldIo({
    chatId: 'chat',
    subChatId: 'tab',
    projectPath: '/p',
    buildFinalParts: () => [],
    usageTaskId: null,
    flowDriven: false,
    planAutoApproval: null,
    nextMessageIndex: () => 0,
    send: {
      sendStreamChunkDirect: ignore,
      sendExecuteCompleteDirect: async () => {},
      sendStreamSettledDirect: ignore,
      sendWakeHoldChanged: ignore,
      sendMessage: async () => {},
    },
    clearPendingApprovals: ignore,
    getLatestTaskSignal: () => null,
    clearCurrentExecutionChat: ignore,
  });
  return {
    tab: () => saved.get('tab'),
    start: (assistantMessageId: string) =>
      setActiveExecution('tab', new AbortController(), undefined, {
        chatId: 'chat',
        assistantMessageId,
      }),
    end: () => deleteActiveExecution('tab'),
    waitOn: (...items: Array<typeof TESTS>) => io.setHeld(true, { waitingOn: items }),
    stopWaiting: () => io.setHeld(false),
    takeOver: () => io.setHeld(false, undefined, 'adopted'),
  };
}

describe('what the next launch is told was open', () => {
  beforeEach(_resetOpenTurnsForTests);

  it('is a running turn until it ends or is stopped', () => {
    const { tab, start, end } = trackedTab();
    start('a-1');
    expect(tab()).toMatchObject({ messageId: 'a-1', running: true, background: null });
    end();
    expect(tab()).toBeUndefined();
  });

  it('is the work a chat waits on between turns, with an id only where it can be resumed', () => {
    const { tab, start, end, waitOn, stopWaiting } = trackedTab();
    start('a-1');
    waitOn(TESTS, DOCS);
    end();
    expect(tab()).toMatchObject({
      messageId: 'a-1',
      running: false,
      background: [
        { name: 'Command “npm test”', id: null },
        { name: 'Agent “fix the docs”', id: 'a1' },
      ],
    });
    stopWaiting();
    expect(tab()).toBeUndefined();
  });

  it('keeps that work through a turn that takes the wait over, and drops it when that turn ends', () => {
    const { tab, start, end, waitOn, takeOver } = trackedTab();
    start('a-1');
    waitOn(TESTS);
    end();
    start('a-2');
    takeOver();
    const names = [{ name: 'Command “npm test”', id: null }];
    expect(tab()).toMatchObject({ messageId: 'a-2', running: true, background: names });
    end();
    expect(tab()).toBeUndefined();
  });

  it('stays as it was once Frink starts to quit, though quitting ends every turn and wait', () => {
    const { tab, start, end, waitOn, stopWaiting } = trackedTab();
    start('a-1');
    waitOn(TESTS);
    freezeOpenTurns();
    stopWaiting();
    end();
    expect(tab()).toMatchObject({ messageId: 'a-1', running: true });
  });

  it('never fails a turn when it cannot be saved', () => {
    const { start } = trackedTab();
    saveOpenTurnsWith(() => {
      throw new Error('database is locked');
    });
    expect(() => start('a-1')).not.toThrow();
  });
});
