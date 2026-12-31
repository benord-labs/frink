import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAppRunnerForTests } from '../../../apps/runner';
import { botRouter } from '../../../trpc/routers/bot';
import { startBot, stopBot } from '../..';
import { checkRoutines, comingUp, deleteRoutine, saveRoutine } from '../../routines';
import { BOT_TIMING, isTold } from '../../runner';
import { botSpawnOptions, judgeBotTool, resetBotScopesForTests } from '../../scope';
import * as store from '../../store';
import { type AgentTurn, TestHost } from '../../test-host';
import { botToolList } from '../../tools';
import { allowLooks } from '..';
import { keepDailyLook } from '.';

const caller = botRouter.createCaller({ getWindow: () => null });
const DEFAULT_TIMING = { ...BOT_TIMING };
const HOUR_MS = 3_600_000;
const MAIL = {
  name: 'Made-up mail',
  server: 'made-up-mail',
  reads: ['mcp__made-up-mail__list_messages'],
  others: ['mcp__made-up-mail__send_message'],
};
const quiet = { ok: true, summary: 'Two newsletters.', nothingNew: true, note: 'Saw two.' };

let host: TestHost;

beforeEach(async () => {
  host = new TestHost();
  Object.assign(BOT_TIMING, DEFAULT_TIMING, { pollMs: 1 });
  host.now = new Date(2026, 5, 10, 7, 30).getTime();
  host.services = { reached: [MAIL], missed: ['Made-up calendar'] };
  host.agent = (turn) => turn.call('bot_finish', quiet);
  await startBot();
  await caller.home();
  keepDailyLook();
});

afterEach(async () => {
  await stopBot();
  resetAppRunnerForTests();
  resetBotScopesForTests();
});

/** It is this time on a day, counted from the first. */
async function at(hour: number, day = 0): Promise<void> {
  host.now = new Date(2026, 5, 10 + day, hour, 0).getTime();
  keepDailyLook();
  checkRoutines();
  await vi.waitFor(() => expect(store.jobsIn(host.db, store.OPEN_STATES)).toEqual([]));
}

const dayOfNext = () => new Date(comingUp()[0].nextAt ?? 0).getDate();

describe('the look over everything, once a day', () => {
  it('is not there for somebody who never opened the bot', async () => {
    await stopBot();
    host = new TestHost();
    host.services = { reached: [MAIL], missed: [] };
    await startBot();
    keepDailyLook();
    expect(comingUp()).toEqual([]);
    expect(store.shownJobs(host.db)).toEqual([]);
  });

  it('runs at its time when nobody is at the computer, and once a day', async () => {
    await at(9);
    expect(host.sent).toHaveLength(0);
    await at(11);
    await at(15);
    expect(host.sent).toHaveLength(1);
    await at(11, 1);
    expect(host.sent).toHaveLength(2);
  });

  it('runs once the owner sits down, not in the night, and then not again that day', async () => {
    host.idleSeconds = 5;
    await at(7);
    expect(host.sent).toHaveLength(0);
    await at(8);
    expect(host.sent).toHaveLength(1);
    expect(dayOfNext()).toBe(11);
    await at(9);
    await at(11);
    expect(host.sent).toHaveLength(1);
  });

  it('keeps to a time the owner picked, and still only reads', async () => {
    const seen: unknown[] = [];
    host.agent = (turn) => {
      const has = botToolList(turn.subChatId, []).map(({ name }) => name);
      const mail = judgeBotTool(turn.subChatId, MAIL.reads[0])?.allowed;
      seen.push([mail, has.filter((name) => /ask|remind|look_again/.test(name))]);
      return turn.call('bot_finish', quiet);
    };
    const [{ id, title, instructions }] = comingUp();
    const task = { id, name: title, instructions, sites: [], appIds: [], isReminder: false };
    const when = { kind: 'daily', time: '18:00' } as const;
    expect(() => saveRoutine({ ...task, when, sites: ['https://shop.example'] })).toThrow(
      'only reads',
    );
    saveRoutine({ ...task, when });
    host.idleSeconds = 5;
    await at(9);
    expect(seen).toEqual([]);
    await at(18);
    expect(seen).toEqual([[true, []]]);
  });

  it('looks once on the first day back, not again for a day that was missed', async () => {
    host.idleSeconds = 5;
    await at(9);
    await at(9, 3);
    host.idleSeconds = 600;
    await at(10, 3);
    expect(host.sent).toHaveLength(2);
    await at(11, 4);
    expect(host.sent).toHaveLength(3);
  });

  it('is silent when there is nothing, and remembers what it saw', async () => {
    await at(11);
    expect(host.notified).toEqual([]);
    expect(store.shownJobs(host.db)).toHaveLength(1);
    await at(11, 1);
    expect(host.sent[1].text).toMatch('Saw two.');
  });

  it('says who waits in its own few lines, not once more beside them', async () => {
    host.agent = (turn) => turn.call('bot_finish', { ...quiet, alsoSaw: 'Dana waits for you.' });
    await at(11);
    expect(host.notified).toEqual([]);
  });

  it('may use only what a service says reads, and is told which one did not answer', async () => {
    const verdicts: unknown[] = [];
    let spawn: ReturnType<typeof botSpawnOptions> = {};
    host.agent = (turn) => {
      spawn = botSpawnOptions(turn.subChatId);
      for (const tool of [...MAIL.reads, ...MAIL.others, 'mcp__other__read']) {
        verdicts.push(judgeBotTool(turn.subChatId, tool)?.allowed);
      }
      return turn.call('bot_finish', quiet);
    };
    await at(11);
    expect(verdicts).toEqual([true, false, false]);
    expect(spawn).toMatchObject({ disallowedTools: MAIL.others });
    expect(host.sent[0].text).toMatch(MAIL.reads[0]);
    expect(host.sent[0].text).toMatch('Made-up calendar');
    expect(host.sent[0].text).not.toMatch(MAIL.others[0]);
  });

  it('can leave nothing behind that acts later, whatever a mail tells it', async () => {
    const said: string[] = [];
    host.agent = async (turn: AgentTurn) => {
      const names = botToolList(turn.subChatId, []).map(({ name }) => name);
      said.push(...names.filter((name) => /remind|look_again/.test(name)));
      return turn.call('bot_finish', quiet);
    };
    await at(11);
    expect(said).toEqual([]);
    expect(comingUp()).toHaveLength(1);
  });

  it('leaves the bot able to say when it looked, where, and what came of it', async () => {
    const told = async (): Promise<string> =>
      (await host.use('tasks', {})).content.map(({ text }) => text).join('');
    expect(await told()).not.toContain('lastLook');
    host.agent = async (turn) => {
      judgeBotTool(turn.subChatId, MAIL.reads[0]);
      return turn.call('bot_finish', quiet);
    };
    await at(11);
    expect(await told()).toContain(
      '"lastLook":{"at":"Wed, 10 Jun 2026, 11:00","lookedIn":["Made-up mail"],"noAnswer":["Made-up calendar"],"found":"nothing worth telling"}',
    );
    host.agent = (turn) => turn.call('bot_finish', { ok: false, summary: 'The mail was shut.' });
    await at(11, 1);
    expect(await told()).toContain(
      '"lookedIn":[],"noAnswer":["Made-up calendar"],"found":"It did not finish: The mail was shut."',
    );
  });

  it('counts as one of the looks of a day', async () => {
    const before = store.countLooksSince(host.db, 0);
    await at(11);
    expect(store.countLooksSince(host.db, 0)).toBe(before + 1);
  });

  it('says once in the chat what it looks through and how to stop it, and alerts nobody', async () => {
    const said = () => store.shownJobs(host.db).map(({ summary }) => summary);
    expect(said()).toEqual([
      'From now on I look through your made-up-mail and Made-up calendar once a day, and tell you only if something needs you. I can only read there. To stop it, tell me, or remove Daily look under Coming up.',
    ]);
    allowLooks(false);
    keepDailyLook();
    allowLooks(true);
    await at(11);
    expect(said()).toHaveLength(1);
    expect(store.shownJobs(host.db).filter(isTold)).toEqual([]);
    expect(host.notified).toEqual([]);
  });

  it('is there only while a service is connected', async () => {
    expect(comingUp()).toMatchObject([{ isOwn: true, sites: [] }]);
    host.services = { reached: [], missed: [] };
    await at(11);
    expect(comingUp()).toEqual([]);
    expect(host.sent).toHaveLength(0);
  });

  it('does not come back once the owner dropped it, until they allow looks again', async () => {
    deleteRoutine(comingUp()[0].id);
    await at(11);
    await at(11, 20);
    expect(comingUp()).toEqual([]);
    allowLooks(true);
    expect(comingUp()).toHaveLength(1);
    allowLooks(false);
    await at(11, 21);
    expect(host.sent).toHaveLength(0);
  });

  it('knows what was said in the chat and what the bot already does', async () => {
    await caller.home();
    host.now += HOUR_MS;
    await host.say('Can you find me a lamp?');
    await at(11);
    expect(host.sent.at(-1)?.text).toMatch('find me a lamp');
  });
});
