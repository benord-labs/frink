import { seedParent, seedSubAgent } from '../db/repos/sub-agents/test-fixtures';
import { subAgents } from '../db/schema/sub-agents';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { appendUserMessage } from '../db/repos/sub-chats';
import * as schema from '../db/schema';
import { startLoop, tickLimitWaits, tickNow } from './loop';
import { setCarryOnEnabled, setLimitWaitArmed, settleWait, tabAwaitsLimit } from './record';
import { getWaitRow, putWaitRow, saveCarryOnEnabled } from './store';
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
import { listWaits, turnAnchor } from './view';

const limit = (resetsAt: number | null) => ({ resetsAt });

async function limitedTab(id = 'tab', options = {}) {
  const setup = limitWaitWorld();
  await setup.tab(id, { answer: WORKED, ...options });
  const hit = (resetsAt: number | null, extra = {}) =>
    settleWait(
      { subChatId: id, messageId: `a-${id}`, limit: limit(resetsAt), ...extra },
      setup.deps,
    );
  return { ...setup, hit };
}

describe('settleWait', () => {
  it('carries on a minute after the reset by default, and a clean turn end clears the wait', async () => {
    const { world, deps, hit } = await limitedTab();
    await hit(NOW + HOUR);
    expect(getWaitRow(world.db, 'tab')).toMatchObject({
      resumeAt: NOW + HOUR + MINUTE,
      armed: true,
      attempts: 0,
    });
    await settleWait({ subChatId: 'tab', messageId: 'a-tab', limit: null }, deps);
    expect(getWaitRow(world.db, 'tab')).toBeUndefined();
  });

  it('records the wait unarmed while the setting is off', async () => {
    const { world, hit } = await limitedTab();
    saveCarryOnEnabled(world.db, false);
    await hit(NOW + HOUR);
    expect(getWaitRow(world.db, 'tab')).toMatchObject({ resetsAt: NOW + HOUR, armed: false });
  });

  it('never arms a reset already due, so a stale window cannot start a loop', async () => {
    const { world, hit } = await limitedTab();
    await hit(NOW + 30_000);
    expect(getWaitRow(world.db, 'tab')).toMatchObject({ resetsAt: null, resumeAt: null });
  });

  it('asks the adapter for the plan only when the stream gave no reset', async () => {
    const { world, hit } = await limitedTab();
    await hit(
      null,
      plan(async () => NOW + 2 * HOUR),
    );
    expect(getWaitRow(world.db, 'tab')?.resetsAt).toBe(NOW + 2 * HOUR);
  });

  it('trusts no reset from a provider whose capability row lacks it', async () => {
    const { world, hit } = await limitedTab('tab', { provider: 'opencode' });
    await hit(NOW + HOUR);
    expect(getWaitRow(world.db, 'tab')).toMatchObject({ resetsAt: null, resumeAt: null });
  });

  it('leaves Flow steps to their own recovery', async () => {
    const { world, hit } = await limitedTab('tab', { taskId: 'task-1' });
    await hit(NOW + HOUR);
    expect(getWaitRow(world.db, 'tab')).toBeUndefined();
  });

  it('leaves a sub-agent to the chat that started it', async () => {
    const { world, hit } = await limitedTab();
    seedParent(world.db, 'parent');
    const { id } = seedSubAgent(world.db, 'parent');
    world.db.update(subAgents).set({ subChatId: 'tab' }).where(eq(subAgents.id, id)).run();
    await hit(NOW + HOUR);
    expect(getWaitRow(world.db, 'tab')).toBeUndefined();
  });

  it('never shows or keeps a slow record for a turn the chat has moved past', async () => {
    const { world, deps, hit } = await limitedTab();
    let release = () => {};
    const slow = hit(
      null,
      plan(() => new Promise<number>((r) => (release = () => r(NOW + HOUR)))),
    );
    await appendUserMessage(world.db, 'tab', { id: 'p-next', role: 'user', parts: [] });
    release();
    await slow;
    expect(listWaits(deps, true)).toEqual([]);
    expect(getWaitRow(world.db, 'tab')).toBeUndefined();
  });

  it('holds the computer awake as soon as a wait is recorded, not at the next minute', async () => {
    const { world, deps, hit } = await limitedTab();
    vi.useFakeTimers();
    try {
      startLoop({ ...deps, onResume: () => {} });
      await hit(NOW + HOUR);
      tickNow();
      await vi.advanceTimersByTimeAsync(0);
      expect(world.awake).toEqual([true]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a try claimed, and a cancel made, while the plan was being read', async () => {
    const { world, deps, tab, hit } = await limitedTab('tried');
    await tab('cancelled', { answer: WORKED });
    const cancelled = { subChatId: 'cancelled', messageId: 'a-cancelled' };
    await hit(NOW + HOUR);
    await settleWait({ ...cancelled, limit: { resetsAt: NOW + 5 * HOUR, perModel: true } }, deps);
    world.clock = NOW + 2 * HOUR;
    const releases: Array<() => void> = [];
    const slow = plan(() => new Promise((r) => releases.push(() => r(NOW + 4 * HOUR))));
    const again = [
      hit(null, slow),
      settleWait({ ...cancelled, limit: limit(null), ...slow }, deps),
    ];
    await tickLimitWaits(deps);
    setLimitWaitArmed('cancelled', false, deps);
    for (const release of releases) release();
    await Promise.all(again);
    expect(getWaitRow(world.db, 'tried')).toMatchObject({ attempts: 1, armed: true });
    expect(getWaitRow(world.db, 'cancelled')).toMatchObject({ resumeAt: null, armed: false });
  });

  it('lists a wait while the turn that hit the limit is still winding down', async () => {
    const { world, deps, hit } = await limitedTab();
    world.running = 'a-tab';
    await hit(NOW + HOUR);
    expect(listWaits(deps, true)).toEqual([expect.objectContaining({ state: 'waiting' })]);
  });

  it("keeps a record that landed after a login switch as the person's, never Frink's", async () => {
    const { world, deps, hit } = await limitedTab();
    let release = () => {};
    const slow = hit(
      null,
      plan(() => new Promise<number>((r) => (release = () => r(NOW + HOUR)))),
    );
    switchLogin(world.db, 'tab');
    release();
    await slow;
    expect(listWaits(deps, true)).toEqual([
      expect.objectContaining({ state: 'moved', kind: 'retry', resumeAt: null, keepsAwake: false }),
    ]);
  });

  it('moves the earlier waits on the same login behind a fresh, later reset', async () => {
    const { world, deps, tab, hit } = await limitedTab('first');
    await tab('second', { answer: WORKED });
    await tab('other', { answer: WORKED, provider: 'codex' });
    await tab('cancelled', { answer: WORKED });
    await hit(NOW + HOUR);
    await settleWait({ subChatId: 'other', messageId: 'a-other', limit: limit(NOW + HOUR) }, deps);
    const cancelled = {
      subChatId: 'cancelled',
      messageId: 'a-cancelled',
      limit: limit(NOW + HOUR),
    };
    await settleWait(cancelled, deps);
    setLimitWaitArmed('cancelled', false, deps);
    await settleWait(
      { subChatId: 'second', messageId: 'a-second', limit: limit(NOW + 3 * HOUR) },
      deps,
    );
    expect(getWaitRow(world.db, 'first')).toMatchObject({
      resetsAt: NOW + 3 * HOUR,
      resumeAt: NOW + 3 * HOUR + MINUTE,
    });
    // A cancelled wait still learns the later reset, so it never says the limit has reset early.
    expect(getWaitRow(world.db, 'cancelled')).toMatchObject({
      resetsAt: NOW + 3 * HOUR,
      resumeAt: null,
    });
    expect(getWaitRow(world.db, 'other')?.resumeAt).toBe(NOW + HOUR + MINUTE);
    // Turning the setting off and on keeps that later time.
    setCarryOnEnabled(false, deps);
    setCarryOnEnabled(true, deps);
    expect(getWaitRow(world.db, 'first')).toMatchObject({
      armed: true,
      resumeAt: NOW + 3 * HOUR + MINUTE,
    });
  });

  it("never moves them behind one model's own weekly window, or a reset only the plan gave", async () => {
    const { world, deps, tab, hit } = await limitedTab('sonnet');
    await tab('opus', { answer: WORKED });
    await tab('planned', { answer: WORKED });
    await hit(NOW + HOUR);
    const opusWeek = { resetsAt: NOW + 3 * HOUR, perModel: true };
    await settleWait({ subChatId: 'opus', messageId: 'a-opus', limit: opusWeek }, deps);
    await settleWait(
      {
        subChatId: 'planned',
        messageId: 'a-planned',
        limit: limit(null),
        ...plan(async () => NOW + 3 * HOUR),
      },
      deps,
    );
    expect(getWaitRow(world.db, 'sonnet')?.resumeAt).toBe(NOW + HOUR + MINUTE);
  });

  it('stops after three automatic tries, and counts again once the person arms it', async () => {
    const { world, deps, hit } = await limitedTab('tab', { answer: NOTICE_ONLY });
    await hit(NOW + HOUR);
    putWaitRow(world.db, { ...getWaitRow(world.db, 'tab')!, armed: false, attempts: 3 });
    await hit(NOW + HOUR);
    expect(listWaits(deps, true)[0]).toMatchObject({ state: 'stopped' });
    setLimitWaitArmed('tab', true, deps);
    expect(getWaitRow(world.db, 'tab')).toMatchObject({
      attempts: 0,
      armed: true,
      resumeAt: NOW + HOUR + MINUTE,
    });
  });
});

describe('tries', () => {
  it('start again once a carried-on turn got through, but not when it hit the limit at once', async () => {
    const { world, deps, tab, hit } = await limitedTab();
    await hit(NOW + HOUR);
    putWaitRow(world.db, { ...getWaitRow(world.db, 'tab')!, messageId: 'a-earlier', attempts: 2 });
    await hit(NOW + 2 * HOUR);
    expect(getWaitRow(world.db, 'tab')).toMatchObject({ attempts: 0, armed: true });

    await tab('blocked', { answer: NOTICE_ONLY });
    const blocked = (resetsAt: number) =>
      settleWait({ subChatId: 'blocked', messageId: 'a-blocked', limit: limit(resetsAt) }, deps);
    await blocked(NOW + HOUR);
    putWaitRow(world.db, {
      ...getWaitRow(world.db, 'blocked')!,
      messageId: 'a-earlier',
      attempts: 2,
    });
    await blocked(NOW + 2 * HOUR);
    expect(getWaitRow(world.db, 'blocked')).toMatchObject({ attempts: 2 });
  });

  it('start again for a fresh prompt or another login, even when nothing got through', async () => {
    const { world, hit } = await limitedTab('tab', { answer: NOTICE_ONLY });
    await hit(NOW + HOUR);
    const row = getWaitRow(world.db, 'tab')!;
    const used = [];
    for (const stale of [{ afterId: 'p-older' }, { limitKey: 'codex:default' }]) {
      putWaitRow(world.db, { ...row, ...stale, attempts: 2 });
      await hit(NOW + HOUR);
      used.push(getWaitRow(world.db, 'tab')?.attempts);
    }
    expect(used).toEqual([0, 0]);
  });
});

describe('tabAwaitsLimit', () => {
  it('holds from the turn end, while its reset is still being read, until the chat has carried on', async () => {
    const { world, deps, hit } = await limitedTab();
    expect(await tabAwaitsLimit('tab', deps)).toBe(false);
    let release = () => {};
    const slow = hit(
      null,
      plan(() => new Promise<number>((r) => (release = () => r(NOW + HOUR)))),
    );
    const asked = tabAwaitsLimit('tab', deps);
    release();
    await slow;
    expect(await asked).toBe(true);
    // Past the reset the carry-on is still to come, and then its own turn is running.
    world.clock = NOW + 2 * HOUR;
    expect(await tabAwaitsLimit('tab', deps)).toBe(true);
    world.running = 'a-carried-on';
    expect(await tabAwaitsLimit('tab', deps)).toBe(true);
    world.running = null;
    await settleWait({ subChatId: 'tab', messageId: 'a-carried-on', limit: null }, deps);
    expect(await tabAwaitsLimit('tab', deps)).toBe(false);
  });

  it('lets go at the reset once turned off or out of tries, and at once on another login', async () => {
    const { world, deps, tab, hit } = await limitedTab('off');
    await hit(NOW + HOUR);
    for (const id of ['spent', 'moved']) {
      await tab(id, { answer: WORKED });
      await settleWait({ subChatId: id, messageId: `a-${id}`, limit: limit(NOW + HOUR) }, deps);
    }
    setLimitWaitArmed('off', false, deps);
    putWaitRow(world.db, { ...getWaitRow(world.db, 'spent')!, armed: false, attempts: 3 });
    switchLogin(world.db, 'moved');
    const held = () => Promise.all(['off', 'spent', 'moved'].map((id) => tabAwaitsLimit(id, deps)));
    expect(await held()).toEqual([true, true, false]);
    world.clock = NOW + HOUR + 1;
    expect(await held()).toEqual([false, false, false]);
  });

  it('holds messages queued before the chat stopped, never one sent to a chat already waiting', async () => {
    const { deps, hit } = await limitedTab();
    await hit(NOW + HOUR);
    expect(await tabAwaitsLimit('tab', deps, NOW - MINUTE)).toBe(true);
    expect(await tabAwaitsLimit('tab', deps, NOW + 1)).toBe(false);
  });
});

describe('setCarryOnEnabled', () => {
  it('leaves a chat you cancelled cancelled when you carry it on yourself and it hits the limit again', async () => {
    const { world, deps, hit } = await limitedTab();
    await hit(NOW + HOUR);
    setLimitWaitArmed('tab', false, deps);
    await appendUserMessage(world.db, 'tab', {
      id: 'limit-carry-on:a-tab:0',
      role: 'user',
      parts: [],
    });
    const again = { subChatId: 'tab', messageId: 'a-again', limit: limit(NOW + 2 * HOUR) };
    await settleWait(again, deps);
    expect(getWaitRow(world.db, 'tab')).toMatchObject({
      messageId: 'a-again',
      armed: false,
      resumeAt: null,
    });
  });

  it('leaves a chat you cancelled cancelled when the setting goes off and on again', async () => {
    const { world, deps, hit } = await limitedTab();
    await hit(NOW + HOUR);
    setLimitWaitArmed('tab', false, deps);
    setCarryOnEnabled(false, deps);
    setCarryOnEnabled(true, deps);
    expect(getWaitRow(world.db, 'tab')).toMatchObject({ armed: false, resumeAt: null });
    setLimitWaitArmed('tab', true, deps);
    expect(getWaitRow(world.db, 'tab')).toMatchObject({
      armed: true,
      resumeAt: NOW + HOUR + MINUTE,
    });
  });

  it('off disarms every wait; on re-arms only resets ahead with tries left', async () => {
    const { world, deps, tab, hit } = await limitedTab('ahead');
    await tab('spent', { answer: WORKED });
    await tab('tried', { answer: WORKED });
    await hit(NOW + HOUR);
    const row = getWaitRow(world.db, 'ahead')!;
    putWaitRow(world.db, { ...row, subChatId: 'spent', resetsAt: NOW - HOUR, armed: false });
    putWaitRow(world.db, { ...row, subChatId: 'tried', attempts: 3, armed: false });
    setCarryOnEnabled(false, deps);
    expect(getWaitRow(world.db, 'ahead')?.armed).toBe(false);
    setCarryOnEnabled(true, deps);
    const armed = ['ahead', 'spent', 'tried'].map((id) => getWaitRow(world.db, id)?.armed);
    expect(armed).toEqual([true, false, false]);
  });
});

describe('listWaits', () => {
  it('offers Continue only for a session that answered: the limit notice is not an answer', async () => {
    const { deps, tab, hit } = await limitedTab('worked');
    await tab('notice', { answer: NOTICE_ONLY });
    await tab('fresh', { answer: WORKED, sessionId: null });
    await hit(null);
    for (const id of ['notice', 'fresh']) {
      await settleWait({ subChatId: id, messageId: `a-${id}`, limit: limit(null) }, deps);
    }
    const kinds = listWaits(deps, true);
    expect(Object.fromEntries(kinds.map((w) => [w.subChatId, [w.state, w.kind]]))).toEqual({
      worked: ['unknown', 'continue'],
      notice: ['unknown', 'retry'],
      fresh: ['unknown', 'retry'],
    });
  });

  it('shows a moved chat as its buttons alone, drops a rolled-back one, and arms neither', async () => {
    const { world, deps, tab, hit } = await limitedTab('switched');
    await tab('rolled', { answer: WORKED });
    await tab('reverted', { answer: WORKED });
    await hit(NOW + HOUR);
    for (const id of ['rolled', 'reverted']) {
      await settleWait({ subChatId: id, messageId: `a-${id}`, limit: limit(NOW + HOUR) }, deps);
    }
    switchLogin(world.db, 'switched');
    await rollBack(world.db, 'rolled');
    // A rollback that leaves the stopped reply newest still clears the tab's session.
    world.db
      .update(schema.subChats)
      .set({ sessionId: '' })
      .where(eq(schema.subChats.id, 'reverted'))
      .run();
    world.broadcasts.length = 0;
    const waits = listWaits(deps, true);
    expect(Object.fromEntries(waits.map((w) => [w.subChatId, [w.state, w.kind]]))).toEqual({
      switched: ['moved', 'retry'],
      reverted: ['waiting', 'retry'],
    });
    expect([getWaitRow(world.db, 'rolled'), world.broadcasts]).toEqual([
      undefined,
      [{ subChatId: 'rolled' }],
    ]);
    setLimitWaitArmed('switched', false, deps);
    expect(getWaitRow(world.db, 'switched')?.armed).toBe(true);
  });
});

describe('turnAnchor', () => {
  const user = (id: string) => ({ id, role: 'user' as const, parts: [] });
  const reply = (id: string) => ({ id, role: 'assistant' as const, parts: [] });

  it('ties a turn to the message it came after, and to nothing once a newer one lands', () => {
    expect(turnAnchor([user('p1'), reply('a1')], 'a1')).toBe('p1');
    expect(turnAnchor([user('p1'), reply('a1'), reply('self')], 'self')).toBe('a1');
    expect(turnAnchor([user('p1'), reply('a1'), user('p2')], 'a1')).toBeNull();
    expect(turnAnchor([user('p1')], 'a1')).toBe('p1');
    expect(turnAnchor([user('p1'), reply('a1')], 'self')).toBe('a1');
  });
});
