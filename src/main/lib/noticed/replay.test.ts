import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { openNoticing } from './open';
import { play, playByClock, type Session, sessionSchema } from './replay';
import type { Blocked } from './rules';
import { isLook, type Look, whatChanged } from './seen';
import draftNotSent from './sessions/draft-not-sent.json';

const session: Session = sessionSchema.parse(draftNotSent);
const FOLDER = join(__dirname, 'sessions');
const read = (file: string): Session =>
  sessionSchema.parse(JSON.parse(readFileSync(join(FOLDER, file), 'utf8')));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const looks = (upTo?: string): Look[] => play(session, upTo).seen.filter(isLook);

it('shows where an unsent reply was left, after a call, a private window and a lock', () => {
  const { seen } = play(session, '12:41:00');
  expect(seen.map((each) => (isLook(each) ? each.window : each.gap))).toEqual([
    'w1',
    'w1',
    'w2',
    'not allowed',
    'locked',
    'not allowed',
  ]);
  expect(JSON.stringify(seen)).not.toContain('surprise');

  const reply = looks().findLast(({ window }) => window === 'w1');
  expect(reply?.parts.find(({ role }) => role === 'field')?.text).toMatch(/but the 19th$/);
});

/** The same reply, but this happens to it before the call. */
function after(parts: Look['parts']): ReturnType<typeof whatChanged> {
  const [first, draft, ...rest] = session.steps;
  if (!draft || !('shows' in draft)) throw new Error('The session changed');
  const step = { at: '11:05:00', shows: { ...draft.shows, parts } };
  const seen = play({ ...session, steps: [first!, draft, step, ...rest] }, '11:05:00').seen;
  const [before, now] = seen.filter(isLook).slice(-2);
  return whatChanged(before!, now!);
}

it('tells a sent reply from one that was thrown away or scrolled out of sight', () => {
  const title = { role: 'title' as const, text: 'Re: Oak shelves' };
  const draft = 'Hi Rowan, forty is fine, but the 19th';
  const texts = ({ came, went }: ReturnType<typeof whatChanged>) => ({
    came: came.map(({ role, text }) => [role, text]),
    went: went.map(({ role, text }) => [role, text]),
  });
  expect(texts(after([title, { role: 'text', text: draft }])).came).toEqual([['text', draft]]);
  expect(texts(after([title, { role: 'text', text: 'Draft deleted' }])).came).toEqual([
    ['text', 'Draft deleted'],
  ]);
  const scrolled = texts(after([title]));
  expect(scrolled.came).toEqual([]);
  expect(scrolled.went).toContainEqual(['field', draft]);
});

it('goes through every state the owner and the computer can put it in', () => {
  const [first, second] = session.steps;
  const { seen, states } = play(
    {
      ...session,
      steps: [
        first!,
        { at: '11:03:00', does: 'pause', until: '11:04:00' },
        second!,
        { at: '11:10:00', does: 'sleep' },
        { at: '11:11:00', does: 'wake' },
        { at: '11:12:00', does: 'forget', since: '11:11:30' },
        { at: '11:13:00', does: 'block', app: 'example.letters' },
        { at: '11:14:00', does: 'off' },
        { at: '11:15:00', does: 'on' },
      ],
    },
    '11:20:00',
  );
  expect(states.map((state) => (state.is === 'on' ? (state.skips ?? 'on') : state.is))).toEqual([
    'on',
    'paused',
    'on',
    'blocked',
    'on',
    'forgotten',
    'not allowed',
    'off',
    'not allowed',
    'off',
  ]);
  // It is the only app here, so blocking it leaves nothing to read.
  expect(seen.some(isLook)).toBe(false);
});

it.each(readdirSync(FOLDER))(
  '%s plays, and what its answers rest on is there or shown as a gap',
  (file) => {
    const made = read(file);
    for (const { at, because } of made.questions) {
      const times = play(made, at).seen.map((each) => new Date(each.at).toTimeString().slice(0, 8));
      for (const time of because)
        expect([time, times.some((each) => each <= time)]).toEqual([time, true]);
    }
  },
);

it('has nothing left of what was forgotten, or of an app that was blocked, but says so', () => {
  const { seen } = play(read('asked-to-forget.json'));
  expect(seen.some((each) => !isLook(each) && each.gap === 'forgotten')).toBe(true);
  expect(JSON.stringify(seen)).toContain('1 in your basket');
  expect(JSON.stringify(seen)).not.toMatch(/clinic|Vale|Paint for the hall/i);
});

const host = () => {
  let blocked: Blocked = { apps: [], sites: [] };
  return {
    ownApps: [],
    readBlocked: () => blocked,
    saveBlocked: (next: Blocked) => void (blocked = next),
    onState: vi.fn(),
  };
};
const timesOf = (seen: { at: number }[]): string[] =>
  seen.map(({ at }) => new Date(at).toTimeString().slice(0, 8));

it('plays by the clock from when it is turned on, and sees what playing it at once does', () => {
  vi.useFakeTimers();
  const noticing = playByClock(session, host(), 60);
  vi.advanceTimersByTime(60_000);
  expect(noticing.seen()).toEqual([]);

  noticing.turnOn();
  vi.advanceTimersByTime(250);
  expect(timesOf(noticing.seen())).toEqual(['11:02:00']);
  vi.advanceTimersByTime(100_000);
  const bare = (seen: object[]) => seen.map((each) => ({ ...each, id: 0 }));
  expect(bare(noticing.seen())).toEqual(bare(play(session).seen));
});

it('leaves the switch to whoever tries it, and ends their pause by the made-up clock', () => {
  vi.useFakeTimers();
  const noticing = playByClock(read('a-whole-day.json'), host(), 60);
  noticing.turnOn();
  vi.advanceTimersByTime(20_000);
  expect(noticing.state().is).toBe('on');

  noticing.pause(10 * 60_000);
  vi.advanceTimersByTime(9_000);
  expect(noticing.state().is).toBe('paused');
  vi.advanceTimersByTime(1_500);
  expect(noticing.state().is).toBe('on');
});

it('forgets the last minutes of the made-up day, not of the real one', () => {
  vi.useFakeTimers();
  const noticing = playByClock(read('a-whole-day.json'), host(), 60);
  noticing.turnOn();
  vi.advanceTimersByTime(60_000);
  const lastLook = () => timesOf(noticing.seen().filter(isLook)).at(-1)!;
  expect(lastLook() > '09:52:00').toBe(true);

  noticing.forgetLast(10 * 60_000);
  expect(lastLook() < '09:52:00').toBe(true);
  expect(noticing.seen().at(-1)).toMatchObject({ gap: 'forgotten' });
});

it('still has the made-up day hours after it was played', () => {
  vi.useFakeTimers();
  const noticing = playByClock(read('a-whole-day.json'), host(), 60);
  noticing.turnOn();
  vi.advanceTimersByTime(10 * 60_000);
  const played = noticing.seen();
  vi.advanceTimersByTime(12 * 60 * 60_000);
  expect(noticing.seen()).toEqual(played);
  expect(timesOf(played)[0]).toBe('09:02:00');
});

it('has a made-up day in a test build only', async () => {
  vi.stubEnv('MAIN_VITE_MADE_UP_DAY', '');
  expect(await openNoticing(host())).toBeNull();
  vi.stubEnv('MAIN_VITE_MADE_UP_DAY', '60');
  expect((await openNoticing(host()))?.state()).toEqual({ is: 'off' });
});
