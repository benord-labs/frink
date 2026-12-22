import { describe, expect, it } from 'vitest';
import { MAX_AUTO_CARRY_ONS } from '../../../shared/types/limit-wait';
import { readTranscript } from '../db/repos/sub-chat-messages';
import { appendUserMessage, updateSubChatMessages } from '../db/repos/sub-chats';
import * as schema from '../db/schema';
import { ChatBusyError } from '../socket/execution/send-admission';
import { carryOn } from './carry-on';
import { tickLimitWaits } from './loop';
import { setCarryOnEnabled, setLimitWaitArmed, settleWait } from './record';
import { getWaitRow, putWaitRow } from './store';
import {
  HOUR,
  limitWaitWorld,
  MINUTE,
  NOTICE_ONLY,
  NOW,
  plan,
  rollBack,
  switchLogin,
  WORKED,
} from './test-fixtures';
import { listWaits } from './view';

/** Tabs that each stopped at a limit resetting `resetsAt`, with the clock just past their carry-on. */
async function dueTabs(
  tabs: Array<[id: string, answer: unknown[], provider?: string]>,
  resetsAt = NOW + HOUR,
) {
  const setup = limitWaitWorld();
  for (const [id, answer, provider] of tabs) {
    await setup.tab(id, { answer, provider });
    await settleWait({ subChatId: id, messageId: `a-${id}`, limit: { resetsAt } }, setup.deps);
  }
  setup.world.clock = resetsAt + 2 * MINUTE;
  return setup;
}

describe('carryOn', () => {
  it('continues a session that answered with the hidden nudge, saying it carried on by itself', async () => {
    const { world, deps } = await dueTabs([['tab', WORKED]]);
    await carryOn('tab', true, deps);
    expect(world.sent).toEqual([
      expect.objectContaining({
        userMessage: expect.objectContaining({
          id: 'limit-carry-on:a-tab:1',
          metadata: { limitCarryOn: { at: world.clock } },
        }),
      }),
    ]);
    expect(world.broadcasts.at(-1)).toEqual({ subChatId: 'tab', carriedOn: {} });
  });

  it('re-sends a prompt the provider never answered, replacing the failed reply and saying it carried on', async () => {
    const { world, deps } = await dueTabs([['tab', NOTICE_ONLY]]);
    await carryOn('tab', true, deps);
    expect(world.sent[0]).toMatchObject({
      trigger: 'regenerate-message',
      userMessage: { id: 'p-tab' },
    });
    const note = { limitCarryOn: { at: world.clock } };
    expect(readTranscript(world.db, 'tab').messages).toEqual([
      expect.objectContaining({ id: 'p-tab', metadata: note }),
    ]);
    expect(world.broadcasts.at(-1)?.carriedOn).toEqual({
      retry: { promptId: 'p-tab', dropMessageId: 'a-tab', at: world.clock },
    });
  });

  it('forgets the wait instead of firing once the chat has moved on, or is busy or archived', async () => {
    const { world, deps, tab } = await dueTabs([
      ['moved', WORKED],
      ['busy', WORKED],
    ]);
    await appendUserMessage(world.db, 'moved', { id: 'p-new', role: 'user', parts: [] });
    await carryOn('moved', true, deps);
    world.sendError = new ChatBusyError();
    await carryOn('busy', true, deps);
    await tab('archived', { answer: WORKED });
    await settleWait(
      { subChatId: 'archived', messageId: 'a-archived', limit: { resetsAt: NOW + 3 * HOUR } },
      deps,
    );
    await world.db.update(schema.chats).set({ archivedAt: new Date() }).run();
    await carryOn('archived', false, deps);
    // A busy chat keeps its wait: the turn already running settles it when it ends.
    const rows = ['moved', 'busy', 'archived'].map((id) => getWaitRow(world.db, id)?.attempts);
    expect(rows).toEqual([undefined, 1, undefined]);
  });

  it('tries a start that failed for a passing reason again shortly, until the last try, and tells a click', async () => {
    const { world, deps } = await dueTabs([
      ['tab', WORKED],
      ['last', WORKED, 'codex'],
    ]);
    putWaitRow(world.db, { ...getWaitRow(world.db, 'last')!, attempts: MAX_AUTO_CARRY_ONS - 1 });
    world.sendError = new Error('Chat execution is not ready.');
    const retry = { attempts: 1, armed: true, resumeAt: world.clock + 2 * MINUTE };
    await carryOn('tab', true, deps);
    await carryOn('last', true, deps);
    expect(getWaitRow(world.db, 'tab')).toMatchObject(retry);
    expect(getWaitRow(world.db, 'last')).toMatchObject({
      attempts: MAX_AUTO_CARRY_ONS,
      armed: false,
    });
    await expect(carryOn('tab', false, deps)).rejects.toThrow('not ready');
    expect(getWaitRow(world.db, 'tab')).toMatchObject(retry);
  });

  it('sends a saved nudge again when its first start failed, instead of losing the wait', async () => {
    const { world, deps } = await dueTabs([['tab', WORKED]]);
    const nudge = { id: 'limit-carry-on:a-tab:1', role: 'user' as const, parts: [] };
    await appendUserMessage(world.db, 'tab', nudge);
    await carryOn('tab', false, deps);
    expect(world.sent).toEqual([
      expect.objectContaining({
        trigger: 'regenerate-message',
        userMessage: expect.objectContaining({ id: nudge.id }),
      }),
    ]);
  });

  it('never carries on a moved chat by itself, but a click there re-sends on the new login', async () => {
    const { world, deps } = await dueTabs([['tab', WORKED]]);
    switchLogin(world.db, 'tab');
    const row = getWaitRow(world.db, 'tab');
    await tickLimitWaits(deps);
    expect([world.sent, getWaitRow(world.db, 'tab')]).toEqual([[], row]);
    await carryOn('tab', false, deps);
    expect(world.sent).toEqual([
      expect.objectContaining({
        trigger: 'regenerate-message',
        userMessage: expect.objectContaining({ id: 'p-tab' }),
      }),
    ]);
  });

  it('keeps a disarm made while a start was in flight, by the setting or by the chat', async () => {
    const { world, deps } = await dueTabs([
      ['setting', WORKED],
      ['chat', WORKED],
    ]);
    let started = 0;
    const failingAfter = (disarm: () => void) => async () => {
      started += 1;
      disarm();
      throw new Error('Chat execution is not ready.');
    };
    // The chat's own disarm first: turning the setting off disarms every wait.
    await carryOn('chat', true, {
      ...deps,
      send: failingAfter(() => setLimitWaitArmed('chat', false, deps)),
    });
    await carryOn('setting', true, {
      ...deps,
      send: failingAfter(() => setCarryOnEnabled(false, deps)),
    });
    expect(started).toBe(2);
    expect(['chat', 'setting'].map((id) => getWaitRow(world.db, id)?.armed)).toEqual([
      false,
      false,
    ]);
  });

  it('starts nothing once a cancel, a turn end or a rollback lands before the send is admitted', async () => {
    const { world, deps } = await dueTabs([
      ['last', WORKED],
      ['chat', NOTICE_ONLY],
      ['setting', WORKED],
      ['ended', WORKED],
      ['rolled', WORKED],
      ['switched', WORKED],
      ['clicked', WORKED],
    ]);
    // A last try still starts, and still yields to a cancel.
    for (const id of ['last', 'setting']) {
      putWaitRow(world.db, { ...getWaitRow(world.db, id)!, attempts: MAX_AUTO_CARRY_ONS - 1 });
    }
    const cancels: Array<[id: string, automatic: boolean, cancel: () => void | Promise<void>]> = [
      ['last', true, () => {}],
      ['chat', true, () => setLimitWaitArmed('chat', false, deps)],
      ['rolled', true, () => rollBack(world.db, 'rolled')],
      // A login the person switched to mid-send is theirs: their own click still goes.
      ['switched', true, () => switchLogin(world.db, 'switched')],
      ['clicked', false, () => switchLogin(world.db, 'clicked')],
      // After the other automatic tries: turning the setting off disarms every wait.
      ['setting', true, () => setCarryOnEnabled(false, deps)],
      [
        'ended',
        false,
        () => settleWait({ subChatId: 'ended', messageId: 'a-ended', limit: null }, deps),
      ],
    ];
    for (const [id, automatic, cancel] of cancels) {
      const send: typeof deps.send = async (payload, options) => {
        await cancel();
        await deps.send(payload, options);
      };
      await carryOn(id, automatic, { ...deps, send });
    }
    expect(world.sent.map((sent) => sent.subChatId)).toEqual(['last', 'clicked']);
    expect(['rolled', 'switched'].map((id) => getWaitRow(world.db, id)?.messageId)).toEqual([
      undefined,
      'a-switched',
    ]);
    // The switched chat's try never sent, so switching back finds it unused.
    expect(getWaitRow(world.db, 'switched')?.attempts).toBe(0);
    expect(readTranscript(world.db, 'chat').messages.map((m) => m.id)).toEqual([
      'p-chat',
      'a-chat',
    ]);
    expect(['chat', 'setting'].map((id) => getWaitRow(world.db, id)?.armed)).toEqual([
      false,
      false,
    ]);
  });

  it('waits for a later reset that another chat on the login reports before the send is admitted, using no try', async () => {
    const { world, deps, tab } = await dueTabs([['tab', NOTICE_ONLY]]);
    await tab('other', { answer: WORKED });
    const later = world.clock + HOUR;
    const send: typeof deps.send = async (payload, options) => {
      const limit = { resetsAt: later };
      await settleWait({ subChatId: 'other', messageId: 'a-other', limit }, deps);
      await deps.send(payload, options);
    };
    await carryOn('tab', true, { ...deps, send });
    expect(world.sent).toEqual([]);
    expect(getWaitRow(world.db, 'tab')).toMatchObject({
      armed: true,
      attempts: 0,
      resumeAt: later + MINUTE,
    });
  });

  it('leaves the tries of a newer limit alone when the try it overtook is cancelled', async () => {
    const { world, deps } = await dueTabs([['tab', WORKED]]);
    const send: typeof deps.send = async (payload, options) => {
      const nudge = { id: 'limit-carry-on:a-tab:1', role: 'user' as const, parts: [] };
      await appendUserMessage(world.db, 'tab', nudge);
      const limit = { resetsAt: world.clock + HOUR };
      await settleWait({ subChatId: 'tab', messageId: 'a-newer', limit }, deps);
      await deps.send(payload, options);
    };
    await carryOn('tab', true, { ...deps, send });
    expect(world.sent).toEqual([]);
    expect(getWaitRow(world.db, 'tab')).toMatchObject({ messageId: 'a-newer', attempts: 1 });
  });

  it('fires once when two passes claim the same due wait', async () => {
    const { world, deps } = await dueTabs([['tab', WORKED]]);
    await Promise.all([carryOn('tab', true, deps), carryOn('tab', true, deps)]);
    expect(world.sent).toHaveLength(1);
    expect(getWaitRow(world.db, 'tab')?.attempts).toBe(1);
  });

  it('carries on a limit on a turn the agent started by itself, with Continue, in place of the older wait', async () => {
    const { world, deps, tab } = limitWaitWorld();
    await tab('tab', { answer: NOTICE_ONLY });
    await settleWait(
      { subChatId: 'tab', messageId: 'a-tab', limit: { resetsAt: NOW + HOUR } },
      deps,
    );
    const self = { subChatId: 'tab', messageId: 'a-self', limit: { resetsAt: NOW + 2 * HOUR } };
    await settleWait(self, deps);
    const reply = { id: 'a-self', role: 'assistant' as const, parts: WORKED };
    await updateSubChatMessages(world.db, 'tab', (all) => [...all, reply]);
    world.clock = NOW + 3 * HOUR;
    await tickLimitWaits(deps);
    expect(world.sent).toEqual([
      expect.objectContaining({
        userMessage: expect.objectContaining({ id: 'limit-carry-on:a-self:1' }),
      }),
    ]);
    expect(world.sent[0]).not.toHaveProperty('trigger');
    const ids = readTranscript(world.db, 'tab').messages.map((m) => m.id);
    expect(ids).toEqual(['p-tab', 'a-tab', 'a-self']);
  });

  it("keeps a carry-on's used try while its own turn runs and while its limit is recorded", async () => {
    const { world, deps } = await dueTabs([['tab', WORKED]]);
    await tickLimitWaits(deps);
    expect(getWaitRow(world.db, 'tab')?.attempts).toBe(1);
    const nudge = { id: 'limit-carry-on:a-tab:1', role: 'user' as const, parts: [] };
    const next = { id: 'a-next', role: 'assistant' as const, parts: NOTICE_ONLY };
    await updateSubChatMessages(world.db, 'tab', (all) => [...all, nudge, next]);
    world.running = 'a-next';
    world.clock += 3 * MINUTE;
    const shown = listWaits(deps, true);
    await tickLimitWaits(deps);
    expect([shown, world.sent.length, world.awake.at(-1)]).toEqual([[], 1, false]);
    expect(getWaitRow(world.db, 'tab')?.attempts).toBe(1);
    // Its own end, with a reset only the plan knows: the turn has left the registry by then.
    world.running = null;
    let release = () => {};
    const slow = plan(() => new Promise((r) => (release = () => r(world.clock + HOUR))));
    const limit = { resetsAt: null };
    const settled = settleWait({ subChatId: 'tab', messageId: 'a-next', limit, ...slow }, deps);
    listWaits(deps, true);
    release();
    await settled;
    expect(getWaitRow(world.db, 'tab')).toMatchObject({ messageId: 'a-next', attempts: 1 });
  });
});

describe('tickLimitWaits', () => {
  it("carries on one chat per login per pass, oldest first, and shares a pass that's running", async () => {
    const { world, deps } = await dueTabs([
      ['old', WORKED],
      ['young', WORKED],
      ['codex', WORKED, 'codex'],
    ]);
    await Promise.all([tickLimitWaits(deps), tickLimitWaits(deps)]);
    expect(world.sent.map((sent) => sent.subChatId).sort()).toEqual(['codex', 'old']);
  });

  it('leaves a wait more than a day late, or a last try a quit cut off, to the person', async () => {
    const late = await dueTabs([['tab', WORKED]]);
    late.world.clock += 25 * HOUR;
    await tickLimitWaits(late.deps);
    const cut = await dueTabs([['tab', WORKED]]);
    putWaitRow(cut.world.db, { ...getWaitRow(cut.world.db, 'tab')!, attempts: MAX_AUTO_CARRY_ONS });
    await tickLimitWaits(cut.deps);
    expect([late.world.sent, cut.world.sent]).toEqual([[], []]);
    expect([late.world.db, cut.world.db].map((db) => getWaitRow(db, 'tab')?.armed)).toEqual([
      false,
      false,
    ]);
  });

  it('leaves a tab that is already running a turn to that turn, using no try', async () => {
    const { world, deps } = await dueTabs([['tab', WORKED]]);
    world.running = 'a-other';
    await tickLimitWaits(deps);
    expect([world.sent, getWaitRow(world.db, 'tab')?.attempts]).toEqual([[], 0]);
  });

  it('holds nothing awake and fires nothing for a wait whose chat moved on or to another login, until it moves back', async () => {
    const { world, deps } = await dueTabs([
      ['rolled', WORKED],
      ['switched', WORKED],
    ]);
    world.clock = NOW;
    await rollBack(world.db, 'rolled');
    switchLogin(world.db, 'switched');
    await tickLimitWaits(deps);
    expect([world.awake, getWaitRow(world.db, 'rolled')]).toEqual([[false], undefined]);
    world.clock = NOW + HOUR + 2 * MINUTE;
    await tickLimitWaits(deps);
    expect(world.sent).toEqual([]);
    switchLogin(world.db, 'switched', 'claude-code');
    await tickLimitWaits(deps);
    expect(world.sent.map((sent) => sent.subChatId)).toEqual(['switched']);
  });

  it('keeps the computer awake for a reset within six hours, never for one further off', async () => {
    const { world, deps } = await dueTabs([['soon', WORKED]], NOW + 5 * HOUR);
    world.clock = NOW;
    await tickLimitWaits(deps);
    const later = await dueTabs([['later', WORKED]], NOW + 7 * HOUR);
    later.world.clock = NOW;
    await tickLimitWaits(later.deps);
    expect([world.awake, later.world.awake]).toEqual([[true], [false]]);
  });
});

describe('a login signed in to another account', () => {
  /** Tabs stopped on the account `first`, whose limit resets in five hours. */
  async function stoppedTabs(...ids: string[]) {
    const setup = limitWaitWorld();
    const stop = (id: string, messageId: string, account: string | null, resetsAt: number) =>
      settleWait(
        { subChatId: id, messageId, limit: { resetsAt }, ...plan(undefined, account) },
        setup.deps,
      );
    for (const id of ids) {
      await setup.tab(id, { answer: WORKED });
      await stop(id, `a-${id}`, 'first', NOW + 5 * HOUR);
    }
    /** A minute passes and the loop runs, `times` over. */
    const minutes = async (times: number) => {
      for (let i = 0; i < times; i++) {
        setup.world.clock += MINUTE;
        await tickLimitWaits(setup.deps);
      }
    };
    /** The carried-on turn of a tab hits a limit before it answers anything. */
    const limitAgain = async (id: string, account: string, resetsAt: number) => {
      const nudge = setup.world.sent.at(-1)!.userMessage;
      const reply = { id: `${nudge.id}-reply`, role: 'assistant' as const, parts: NOTICE_ONLY };
      await updateSubChatMessages(setup.world.db, id, (all) => [...all, nudge, reply]);
      await stop(id, reply.id, account, resetsAt);
    };
    return { ...setup, stop, minutes, limitAgain };
  }

  it('carries on before the reset, and only then', async () => {
    const { world, deps, minutes } = await stoppedTabs('tab');
    await minutes(2);
    // A login that can't be read is no sign of a change.
    world.account = undefined;
    await minutes(2);
    expect(world.sent).toEqual([]);
    world.account = 'second';
    await minutes(1);
    expect(world.sent.map((sent) => sent.subChatId)).toEqual(['tab']);
    expect(listWaits(deps, true)[0]?.resumeAt).toBeLessThan(NOW + HOUR);
  });

  it('never does for a wait that recorded no account, was cancelled, or is a day late', async () => {
    const { world, deps, tab, stop, minutes } = await stoppedTabs('cancelled', 'late');
    await tab('codex', { answer: WORKED, provider: 'codex' });
    await stop('codex', 'a-codex', null, NOW + 40 * HOUR);
    setLimitWaitArmed('cancelled', false, deps);
    world.account = 'second';
    world.clock = NOW + 30 * HOUR;
    await minutes(3);
    expect(world.sent).toEqual([]);
  });

  it('starts several chats a minute apart, the rest waiting once the new account is full too', async () => {
    const { world, minutes, limitAgain } = await stoppedTabs('one', 'two', 'three');
    world.account = 'second';
    await minutes(1);
    expect(world.sent).toHaveLength(1);
    await minutes(1);
    expect(world.sent).toHaveLength(2);
    const started = world.sent.map((sent) => sent.subChatId);
    expect(new Set(started).size).toBe(2);
    await limitAgain(started[1]!, 'second', NOW + 2 * HOUR);
    await minutes(30);
    expect(world.sent).toHaveLength(2);
  });

  it("waits for the new account's own reset when that is out of usage too", async () => {
    const { world, minutes, limitAgain } = await stoppedTabs('tab');
    world.account = 'second';
    await minutes(1);
    await limitAgain('tab', 'second', NOW + 2 * HOUR);
    await minutes(30);
    expect(world.sent).toHaveLength(1);
    expect(getWaitRow(world.db, 'tab')).toMatchObject({
      account: 'second',
      attempts: 1,
      resumeAt: NOW + 2 * HOUR + MINUTE,
    });
    // The last try is kept for the reset, however often a full account takes over.
    world.account = 'third';
    await minutes(1);
    await limitAgain('tab', 'third', NOW + 3 * HOUR);
    world.account = 'first';
    await minutes(30);
    expect(world.sent).toHaveLength(2);
    world.clock = NOW + 3 * HOUR;
    await minutes(1);
    expect(world.sent).toHaveLength(3);
  });

  it('reads the login once a minute at most, and only while a wait could use it', async () => {
    const { deps, minutes } = await stoppedTabs('one', 'two');
    let reads = 0;
    const counted = { ...deps, liveAccount: () => (reads++, 'first') };
    await tickLimitWaits(counted);
    await tickLimitWaits(counted, false);
    expect(reads).toBe(1);
    await minutes(1);
    for (const id of ['one', 'two']) setLimitWaitArmed(id, false, deps);
    await tickLimitWaits(counted);
    expect(reads).toBe(1);
  });
});
