import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WatchState } from '../../../shared/types/noticed';
import { createNoticer, type Eye, NoPermission, type NoticingHost } from './index';
import { createMemory } from './memory';
import type { Blocked } from './rules';
import type { Seen } from './seen';

const NOW = new Date(2026, 5, 10, 12, 0).getTime();
const MINUTE = 60_000;

let eyes: Eye[];
let states: WatchState[];
let blocked: Blocked;
let endWatch: (error?: Error) => void;

const start = (more: Partial<NoticingHost> = {}) =>
  createNoticer({
    ...more,
    now: () => Date.now(),
    ownApps: ['dev.frink'],
    watch: (eye) => {
      eyes.push(eye);
      return new Promise((resolve, reject) => {
        endWatch = (error) => (error ? reject(error) : resolve());
      });
    },
    readBlocked: () => blocked,
    saveBlocked: (next) => void (blocked = next),
    onState: (state) => void states.push(state),
  });

const look = (text: string, where = {}, window = 'w1') => ({
  at: Date.now(),
  window,
  where: { app: 'example.notes', name: 'Notes', site: null, isPrivate: false, ...where },
  from: 'app' as const,
  parts: [{ role: 'text' as const, text }],
});

/** The words it kept, and why there are none where it has a gap. */
const said = (seen: Seen[]) =>
  seen.map((each) => ('gap' in each ? `(${each.gap})` : each.parts.map(({ text }) => text).join()));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  eyes = [];
  states = [];
  blocked = { apps: [], sites: [] };
});
afterEach(() => vi.useRealTimers());

describe('the switch', () => {
  it('is off at first: nothing is watched and nothing is kept', () => {
    const noticing = start();
    noticing.pause(null);
    noticing.hold('locked', true);
    noticing.hold('locked', false);
    noticing.forgetAll();
    noticing.block({ apps: ['example.bank'] });
    vi.advanceTimersByTime(24 * 60 * MINUTE);
    expect(noticing.state()).toEqual({ is: 'off' });
    expect([eyes, states, noticing.seen()]).toEqual([[], [], []]);
  });

  it('says that it is on before it reads anything', () => {
    const seenAtStart: WatchState[][] = [];
    createNoticer({
      now: () => NOW,
      ownApps: [],
      watch: async () => void seenAtStart.push([...states]),
      readBlocked: () => blocked,
      saveBlocked: () => undefined,
      onState: (state) => void states.push(state),
    }).turnOn();
    expect(seenAtStart).toEqual([[{ is: 'on', skips: null }]]);
  });

  it.each<[string, (noticing: ReturnType<typeof start>) => void]>([
    ['turning it off', ({ turnOff }) => turnOff()],
    ['a pause', ({ pause }) => pause(null)],
    ['the lock', ({ hold }) => hold('locked', true)],
    ['sleep', ({ hold }) => hold('asleep', true)],
    ['forgetting everything', ({ forgetAll }) => forgetAll()],
    ['forgetting the last minutes', ({ forgetLast }) => forgetLast(0)],
    ['a new rule', ({ block }) => block({ apps: ['example.bank'] })],
  ])('drops what was being read at %s', (_, stop) => {
    const noticing = start();
    noticing.turnOn();
    const [first] = eyes;
    stop(noticing);
    expect(first?.signal.aborted).toBe(true);
    first?.see(JSON.stringify(look('too late')));
    expect(said(noticing.seen())).not.toContain('too late');
  });

  it('stays paused until the owner says so, or until the time they chose', () => {
    const noticing = start();
    noticing.turnOn();
    noticing.pause(null);
    noticing.hold('asleep', true);
    noticing.hold('asleep', false);
    vi.advanceTimersByTime(24 * 60 * MINUTE);
    expect(noticing.state()).toEqual({ is: 'paused', until: null });

    noticing.pause(30 * MINUTE);
    vi.advanceTimersByTime(29 * MINUTE);
    expect([noticing.state().is, eyes.length]).toEqual(['paused', 1]);
    vi.advanceTimersByTime(MINUTE);
    expect([noticing.state().is, eyes.length]).toEqual(['on', 2]);
  });

  it('waits quietly through a pause longer than a timer can hold', () => {
    const noticing = start();
    noticing.turnOn();
    noticing.pause(30 * 24 * 60 * MINUTE);
    expect(vi.getTimerCount()).toBeLessThan(3);
    vi.advanceTimersToNextTimer();
    expect(noticing.state().is).toBe('paused');
    vi.advanceTimersByTime(30 * 24 * 60 * MINUTE);
    expect(noticing.state().is).toBe('on');
  });

  it('does not go on behind a locked screen when a pause ends', () => {
    const noticing = start();
    noticing.turnOn();
    noticing.pause(MINUTE);
    noticing.hold('asleep', true);
    noticing.hold('locked', true);
    vi.advanceTimersByTime(2 * MINUTE);
    noticing.hold('asleep', false);
    expect(noticing.state()).toEqual({ is: 'blocked', why: 'locked' });
    expect(eyes).toHaveLength(1);
    noticing.hold('locked', false);
    expect(eyes).toHaveLength(2);
  });

  it.each([
    ['no permission', new NoPermission()],
    ['crashed', new Error('gone')],
    ['crashed', undefined],
  ])('says "%s" and waits for the owner', async (why, error) => {
    const noticing = start();
    noticing.turnOn();
    eyes[0]?.see(JSON.stringify(look('before')));
    endWatch(error);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    noticing.hold('locked', true);
    noticing.hold('locked', false);
    expect(states).toEqual([
      { is: 'on', skips: null },
      { is: 'blocked', why },
    ]);
    expect(said(noticing.seen())).toEqual(['before', `(${why})`]);
    expect(eyes).toHaveLength(1);
    noticing.turnOn();
    expect(eyes).toHaveLength(2);
  });
});

it('is not stopped by an earlier watch that ends late', async () => {
  const noticing = start();
  noticing.turnOn();
  const endFirst = endWatch;
  noticing.turnOff();
  noticing.turnOn();
  endFirst(new Error('gone'));
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect([noticing.state().is, eyes.length]).toEqual(['on', 2]);
});

describe('what it keeps', () => {
  const on = () => {
    const noticing = start();
    noticing.turnOn();
    const see = <T>(seen: T) => {
      vi.advanceTimersByTime(MINUTE);
      eyes.at(-1)?.see(JSON.stringify(seen));
    };
    return { ...noticing, see };
  };

  it.each([
    ['a private window', { isPrivate: true }],
    ['a window that may be private', { isPrivate: undefined }],
    ['a page of an unknown site', { site: undefined }],
    ['a blocked app', { app: 'example.bank' }],
    ['a blocked site', { site: 'money.example' }],
    ['a part of a blocked site', { site: 'My.Money.example' }],
    ['a blocked site with a dot at the end', { site: 'money.example.' }],
    ['a site that is none', { site: '' }],
    ["Frink's own window, which can show what was seen elsewhere", { app: 'dev.frink' }],
  ])('leaves a gap for %s, even if the watcher read it', (_, where) => {
    blocked = { apps: ['example.bank'], sites: ['money.example'] };
    const { see, seen } = on();
    see(look('fine', { site: 'notmoney.example' }));
    see(look('secret', where));
    expect(eyes[0]?.mayRead(look('', where).where)).toBe(false);
    expect(said(seen())).toEqual(['fine', '(not allowed)']);
    expect(states.at(-1)).toEqual({ is: 'on', skips: 'not allowed' });
  });

  it.each([
    ['a picture', { ...look('x'), picture: 'aGk=' }],
    ['keys', { ...look('x'), keys: 'hunter2' }],
    ['a password', { ...look('x'), parts: [{ text: 'hunter2', missing: 'password' }] }],
    ['no reason for missing words', { ...look('x'), parts: [{ role: 'text' }] }],
    ['nonsense', 'hunter2'],
  ])('refuses %s, and says that it missed something', (_, sent) => {
    const { see, seen } = on();
    see(look('before'));
    see(sent);
    expect(said(seen())).toEqual(['before', '(missed)']);
  });

  it('says that it missed a line cut off halfway', () => {
    const { see, seen } = on();
    see(look('before'));
    eyes[0]?.see('{"at":1,"win');
    expect(said(seen())).toEqual(['before', '(missed)']);
  });

  it('keeps the same screen once', () => {
    const { see, seen } = on();
    see(look('one'));
    see(look('one'));
    see(look('one', {}, 'w2'));
    see(look('two', {}, 'w2'));
    expect(said(seen())).toEqual(['one', 'one', 'two']);
  });

  it('forgets the last minutes, with what was already on the screen then', () => {
    const { see, seen, forgetLast } = on();
    see(look('early'));
    see(look('still there'));
    vi.advanceTimersByTime(20 * MINUTE);
    see(look('late'));
    forgetLast(10 * MINUTE);
    expect(said(seen())).toEqual(['early', '(forgotten)']);
  });

  it('forgets an app it may no longer read, and keeps the rest', () => {
    const { see, seen, block } = on();
    see(look('mine'));
    see(look('secret', { app: 'example.bank' }));
    see(look('mine again'));
    block({ apps: ['example.bank'] });
    expect(said(seen())).toEqual(['mine', '(not allowed)', 'mine again']);
    see(look('secret', { app: 'example.bank' }));
    expect(said(seen()).at(-1)).toBe('(not allowed)');
  });

  it('blocks a site by its address, and refuses what is no site', () => {
    const { see, seen, block } = on();
    block({ sites: ['https://Money.example/login?x=1'] });
    see(look('fine'));
    see(look('secret', { site: 'money.example' }));
    expect(said(seen())).toEqual(['fine', '(not allowed)']);
    expect(() => block({ sites: ['not a site'] })).toThrow('not a site');
  });

  it.each(['https://www.money.example/login', '*.money.example'])('blocks all of %s', (site) => {
    const { see, seen, block } = on();
    block({ sites: [site] });
    see(look('fine', { site: 'www.example' }));
    for (const part of ['money.example', 'www.money.example', 'login.money.example'])
      see(look('secret', { site: part }));
    expect(said(seen())).toEqual(['fine', '(not allowed)']);
  });

  it('leaves the window in front alone after forgetting, until the owner goes to another', () => {
    const { see, seen, forgetAll } = on();
    see(look('secret'));
    forgetAll();
    see(look('secret'));
    see(look('secret still'));
    expect(said(seen())).toEqual([]);
    expect(states.at(-1)).toEqual({ is: 'on', skips: 'forgotten' });
    see(look('other', {}, 'w2'));
    expect(states.at(-1)).toEqual({ is: 'on', skips: null });
    see(look('back'));
    expect(said(seen())).toEqual(['other', 'back']);
  });

  it('leaves it alone when only its title changed', () => {
    const { see, seen, forgetAll } = on();
    const titled = (title: string) => {
      const { parts, ...rest } = look('secret');
      return { ...rest, parts: [{ role: 'title', text: title }, ...parts] };
    };
    see(titled('Letter'));
    forgetAll();
    see(titled('Letter - Edited'));
    expect(said(seen())).toEqual([]);
  });

  it.each<[string, (noticing: ReturnType<typeof start>, isHeld: boolean) => void]>([
    ['paused', ({ pause, turnOn }, isHeld) => (isHeld ? pause(null) : turnOn())],
    ['locked', ({ hold }, isHeld) => hold('locked', isHeld)],
  ])('leaves it alone when it was forgotten while %s', (_, stop) => {
    const noticing = on();
    noticing.see(look('secret'));
    stop(noticing, true);
    noticing.forgetAll();
    stop(noticing, false);
    noticing.see(look('secret'));
    expect(said(noticing.seen()).join()).not.toContain('secret');
  });

  it('notices that the owner went to another field', () => {
    const { see, seen } = on();
    const form = (focus: string) => ({
      ...look(''),
      parts: ['Reply', 'Notes'].map((text) => ({ role: 'field', text, hasFocus: text === focus })),
    });
    see(form('Reply'));
    see(form('Reply'));
    see(form('Notes'));
    expect(seen()).toHaveLength(2);
  });

  it('keeps a day, also while the owner looks at nothing else', () => {
    const { see, seen, turnOff } = on();
    see(look('yesterday'));
    vi.advanceTimersByTime(30 * 60 * MINUTE);
    expect(said(seen())).toEqual(['yesterday']);
    see(look('today', {}, 'w2'));
    vi.advanceTimersByTime(23 * 60 * MINUTE);
    expect(said(seen())).toEqual(['yesterday', 'today']);
    turnOff();
    vi.advanceTimersByTime(23 * 60 * MINUTE);
    expect(said(seen())).toEqual(['today', '(off)']);
    vi.advanceTimersByTime(60 * MINUTE + 1);
    expect(said(seen())).toEqual(['(off)']);
  });

  it('keeps what came before an hour of typing in the longest page', () => {
    let now = NOW;
    const memory = createMemory(() => now);
    memory.add(look('before the call', {}, 'w2'));
    const page = Array.from({ length: 499 }, (_, index) => ({ text: `${index}`.padEnd(120, 'x') }));
    for (let index = 0; index < 60 * 30; index++) {
      now += 2_000;
      memory.add({ ...look(''), at: now, parts: [...page, { text: `typing ${index}` }] });
    }
    expect(said(memory.all()).slice(0, 1)).toEqual(['before the call']);
  });

  it('says so when something gets too old by itself, also once it is off', () => {
    const onGone = vi.fn();
    const noticing = start({ onGone });
    noticing.turnOn();
    eyes[0]!.see(JSON.stringify(look('a secret')));
    vi.advanceTimersByTime(MINUTE);
    noticing.turnOff();
    vi.advanceTimersByTime(24 * 60 * MINUTE - MINUTE);
    expect(onGone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2 * MINUTE);
    expect(onGone).toHaveBeenCalled();
    expect(said(noticing.seen())).toEqual(['(off)']);
  });

  it('says that there is something new only when there is', () => {
    const onSeen = vi.fn();
    const noticing = start({ onSeen });
    noticing.turnOn();
    for (const text of ['one', 'one', 'one', 'two']) eyes[0]!.see(JSON.stringify(look(text)));
    expect(onSeen).toHaveBeenCalledTimes(2);
  });

  it('drops the oldest when it holds more than fits, and frees what it drops', () => {
    const memory = createMemory(() => Date.now());
    const page = (index: number) => ({
      ...look(''),
      parts: Array.from({ length: 500 }, (_, part) => ({
        text: `${index} ${part} `.padEnd(4_000, 'x'),
      })),
    });
    for (let index = 0; index < 40; index++) memory.add(page(index));
    const kept = memory.all();
    expect(kept.length).toBeGreaterThan(3);
    expect(kept.length).toBeLessThan(12);
    expect(kept.at(-1)?.id).toBe(40);
  });

  it('takes no time in the future', () => {
    const { see, seen } = on();
    see({ ...look('one'), at: 9_999_999_999_999 });
    see(look('two'));
    expect(seen().map(({ at }) => at)).toEqual([NOW + MINUTE, NOW + MINUTE]);
  });

  it('keeps the order when the clock is set back', () => {
    const { see, seen } = on();
    see(look('one'));
    see({ ...look('two'), at: NOW - 60 * MINUTE });
    expect(seen().map(({ at }) => at)).toEqual([NOW, NOW]);
  });
});
