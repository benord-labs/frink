import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { build } from '../../../../package.json';
import type { NoticedSwitch } from '../../../shared/types/noticed';
import { createNoticer } from '../../lib/noticed';
import { playByClock, sessionSchema } from '../../lib/noticed/replay';
import { createNoticing, type NoticingParts } from './service';
import type { MenuBar } from './sign';

const MINUTE = 60_000;
const POST = { app: 'example.post', name: 'Post', site: null };

type Bar = { sign: Parameters<MenuBar['show']>[0] | null };
type Kept = { rules?: string };

/** One start of Frink. What the owner refused is kept from the start before, when that is given. */
function start(kept: Kept = {}, open?: NoticingParts['open']) {
  const bar: Bar = { sign: null };
  const menuBar: MenuBar = {
    show: (sign) => {
      bar.sign = sign;
    },
    hide: () => {
      bar.sign = null;
    },
  };
  const showPage = vi.fn();
  const report = vi.fn<NoticingParts['report']>();
  const noticing = createNoticing({
    rules: {
      read: () => kept.rules,
      save: (rules) => {
        kept.rules = JSON.stringify(rules);
      },
    },
    menuBar,
    showPage,
    report,
    open,
  });
  return { ...noticing, bar, menuBar, showPage, report, kept };
}

/** Turned on, with the made-up day played up to about a time in it. */
async function playedTo(hours: number, minutes: number, kept?: Kept) {
  const frink = start(kept);
  await frink.turnOn();
  const begin = 9 * 60 + 2;
  await vi.advanceTimersByTimeAsync((hours * 60 + minutes - begin) * 1_000);
  return frink;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('MAIN_VITE_MADE_UP_DAY', '60');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('noticing', () => {
  it('is off, reads nothing and shows no sign until the owner turns it on', async () => {
    const { readPage, watchSwitch, bar } = start();
    const told: NoticedSwitch[] = [];
    watchSwitch((value) => told.push(value));
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(told).toEqual([{ state: { is: 'off' }, madeUpSpeed: 60 }]);
    expect(await readPage()).toMatchObject({ activities: [], gaps: [] });
    expect(bar.sign).toBeNull();
  });

  it('shows its sign for as long as it is on, paused too', async () => {
    const { turnOff, pause, bar } = await playedTo(9, 30);
    expect(bar.sign).toMatchObject({ isReading: true });
    await pause(null);
    expect(bar.sign).toMatchObject({ isReading: false });
    expect(bar.sign?.menu).toContainEqual(expect.objectContaining({ label: 'Turn on again' }));
    await turnOff();
    expect(bar.sign).toBeNull();
  });

  it('turns off from the menu bar', async () => {
    const { bar, watchSwitch } = await playedTo(9, 30);
    const told: NoticedSwitch[] = [];
    watchSwitch((value) => told.push(value));
    for (const line of bar.sign?.menu ?? [])
      if ('click' in line && line.label === 'Turn off') line.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(bar.sign).toBeNull();
    expect(told.at(-1)?.state).toEqual({ is: 'off' });
  });

  it('reads nothing when its sign can’t be shown', async () => {
    const { turnOn, readPage, menuBar, watchSwitch } = start();
    vi.spyOn(menuBar, 'show').mockImplementation(() => {
      throw new Error('no menu bar');
    });
    await expect(turnOn()).rejects.toThrow('no menu bar');
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect((await readPage()).activities).toEqual([]);
    const told: NoticedSwitch[] = [];
    watchSwitch((value) => told.push(value));
    await vi.advanceTimersByTimeAsync(0);
    expect(told).toEqual([{ state: { is: 'off' }, madeUpSpeed: 60 }]);
  });

  it('can’t be turned on when what the owner refused can’t be read', async () => {
    const { turnOn, bar, report } = start({ rules: '{"apps":["example.po' });
    const error = await turnOn().catch(String);
    expect(error).toContain('damaged');
    // It is reported, and what the owner refuses is nobody's business.
    expect(inspect(report.mock.calls, { depth: null })).toContain('damaged');
    expect(inspect(report.mock.calls, { depth: null })).not.toContain('example.po');
    expect(error).not.toContain('example.po');
    expect(bar.sign).toBeNull();
  });

  it('opens the page and says why when something from the menu failed', async () => {
    const kept: Kept = {};
    const { bar, pause, watchSwitch, showPage } = await playedTo(9, 20, kept);
    await pause(null);
    const told = vi.fn();
    watchSwitch(told);
    kept.rules = '{"apps":[';
    for (const line of bar.sign?.menu ?? [])
      if ('click' in line && line.label === 'Turn on again') line.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(showPage).toHaveBeenCalledOnce();
    expect(told.mock.lastCall?.[0]).toMatchObject({ failed: expect.stringContaining('damaged') });
    // It is paused already, so this changes nothing and still replaces what went wrong before.
    await pause(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(told.mock.lastCall?.[0]).toMatchObject({ failed: undefined });
  });

  it('forgets the last 10 minutes and keeps what came before', async () => {
    const { find, forget } = await playedTo(9, 20);
    expect(await find('Ticket 88')).not.toEqual([]);
    await forget(10 * MINUTE);
    expect(await find('Ticket 88')).toEqual([]);
    expect(await find('dentist')).not.toEqual([]);
  });

  it.each([build.appId, 'com.github.Electron'])(
    'never reads Frink’s own window: %s',
    async (app) => {
      const session = sessionSchema.parse({
        about: 'Frink in front, showing what was seen elsewhere.',
        day: '2026-06-22',
        steps: [
          {
            at: '09:00:00',
            shows: {
              window: 'w1',
              where: { app, name: 'Frink', site: null, isPrivate: false },
              from: 'app',
              parts: [{ role: 'title', text: 'Where was I' }],
            },
          },
        ],
        questions: [],
      });
      const { turnOn, find, bar } = start({}, async (host) => ({
        ...playByClock(session, host, 60),
        madeUpSpeed: 60,
      }));
      await turnOn();
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(await find('Where was I')).toEqual([]);
      expect(bar.sign?.tip).toContain('Not reading this window');
    },
  );

  it('tells an open page when the menu bar forgets, paused too', async () => {
    const { pause, forget, watchSwitch } = await playedTo(9, 20);
    await pause(null);
    const told = vi.fn();
    watchSwitch(told);
    await vi.advanceTimersByTimeAsync(0);
    told.mockClear();
    await forget(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(told).toHaveBeenCalled();
  });

  it('lets an open page work the day out again for a fiftieth of the time at most', async () => {
    const TOOK = 1_400;
    let seen = () => {};
    const { readPage, watchSwitch } = start({}, async (host) => {
      seen = host.onSeen ?? seen;
      const long = () => void vi.advanceTimersByTime(TOOK);
      const watched = createNoticer({ ...host, now: Date.now, watch: () => new Promise(() => {}) });
      return { ...watched, seen: () => (long(), []), madeUpSpeed: 1 };
    });
    await readPage();
    const told = vi.fn();
    watchSwitch(told);
    seen();
    await vi.advanceTimersByTimeAsync(10);
    told.mockClear();
    for (let second = 0; second < 69; second++) {
      seen();
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(told).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(told).toHaveBeenCalledOnce();
  });

  it('never reads an app again after a no, also in the next start of Frink, until allowed', async () => {
    const { never, find, kept } = await playedTo(9, 20);
    await never(POST);
    expect(await find('Holm')).toEqual([]);

    const next = await playedTo(13, 20, kept);
    expect(await next.find('Holm')).toEqual([]);
    expect((await next.readPage()).blocked.apps).toEqual([{ id: 'example.post', name: 'Post' }]);
    await next.allow({ app: 'example.post' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await next.find('Accounts')).not.toEqual([]);
  });

  it('keeps the other sites of a browser when one is refused', async () => {
    const { never, find } = await playedTo(9, 40);
    await never({ app: 'example.browser', name: 'Browser', site: 'tickets.example' });
    expect(await find('tickets.example')).toEqual([]);
    expect(await find('forum.example')).not.toEqual([]);
  });

  it('has nothing to notice with in a Frink that people install', async () => {
    vi.stubEnv('MAIN_VITE_MADE_UP_DAY', '');
    const { turnOn, watchSwitch } = start();
    const told: NoticedSwitch[] = [];
    watchSwitch((value) => told.push(value));
    await vi.advanceTimersByTimeAsync(0);
    expect(told).toEqual([null]);
    await expect(turnOn()).rejects.toThrow();
  });
});

const SRC = join(import.meta.dirname, '../../..');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf-8' }).filter(
  (path) => /\.tsx?$/.test(path) && !/\.test\./.test(path),
);
const namesIn = (pattern: RegExp): string[] =>
  files.filter((path) => pattern.test(readFileSync(join(SRC, path), 'utf-8'))).sort();

describe('what was seen', () => {
  // Any other way to it could put it in a prompt, a tool's answer, a log or on the phone.
  it('can only be reached by the page', () => {
    const outside = (paths: string[]) =>
      paths.filter((path) => !path.startsWith('main/lib/noticed/'));
    expect(
      outside(namesIn(/(from |import\()'[^']*lib\/noticed(\/(?!use-noticed)[^']*)?'/)),
    ).toEqual(
      [
        'main/windows/noticing/service.ts',
        // These two only take the words for how the switch stands.
        'renderer/features/where-was-i/SwitchBar/index.tsx',
        'renderer/features/sidebar/unified/components/WhereWasINavRow/index.tsx',
        'main/windows/noticing/menu.ts',
        'main/windows/noticing/sign.ts',
      ].sort(),
    );
    expect(namesIn(/(from |import\()'[^']*(windows|\.)\/noticing(\/[^']*)?'/)).toEqual([
      'main/lib/trpc/routers/noticed/index.ts',
    ]);
    expect(namesIn(/\bnoticed\.(page|find)\b/)).toEqual([
      'renderer/features/where-was-i/Lookup/index.tsx',
      'renderer/features/where-was-i/WhereWasI/index.tsx',
    ]);
  });
});
