import { z } from 'zod';
import type { WatchState } from '../../../shared/types/noticed';
import { createNoticer, type Eye, type NoticingHost } from './index';
import type { Blocked } from './rules';
import { type Kept, type Look, lookSchema, type Seen } from './seen';

const time = z.string().regex(/^\d\d:\d\d:\d\d$/);

/** A made-up stretch of work, as a person would write it down. */
export const sessionSchema = z.strictObject({
  about: z.string(),
  day: z.iso.date(),
  steps: z.array(
    z.union([
      /** What is in front from then on. */
      z.strictObject({ at: time, shows: lookSchema.omit({ at: true }) }),
      z.strictObject({
        at: time,
        does: z.enum(['off', 'on', 'pause', 'lock', 'unlock', 'sleep', 'wake', 'forget all']),
      }),
      z.strictObject({ at: time, does: z.literal('pause'), until: time }),
      z.strictObject({ at: time, does: z.literal('forget'), since: time }),
      z.strictObject({ at: time, does: z.literal('block'), app: z.string() }),
    ]),
  ),
  /** For whoever scores an answer. Never shown to what gives it. */
  questions: z.array(
    z.strictObject({
      at: time,
      ask: z.string(),
      answer: z.string(),
      /** The times of the steps that show it. Empty when it can't be known. */
      because: z.array(time),
      /** What would be a wrong answer, such as that something was sent. */
      never: z.array(z.string()),
    }),
  ),
});
export type Session = z.infer<typeof sessionSchema>;

type Step = Session['steps'][number];
type Host = Omit<NoticingHost, 'now' | 'watch'>;

const timeOn = (day: string, at: string): number => new Date(`${day}T${at}`).getTime();
const isTheComputer = (step: Step): boolean =>
  'shows' in step || ['lock', 'unlock', 'sleep', 'wake'].includes(step.does);

/** The real switch and memory, with a made-up session in place of the screen and the clock. Reads
 * nothing from this computer and needs no permission. */
function createPlayer(day: string, steps: Step[], host: Host) {
  let now = timeOn(day, '00:00:00');
  let next = 0;
  let front: Omit<Look, 'at'> | null = null;
  let eye: Eye | null = null;

  const look = (): void => {
    if (!front || !eye || eye.signal.aborted) return;
    const seen: Seen = eye.mayRead(front.where)
      ? { at: now, ...front }
      : { at: now, gap: 'not allowed' };
    eye.see(JSON.stringify(seen));
  };
  const noticing = createNoticer({
    ...host,
    now: () => now,
    watch: (another) => {
      eye = another;
      look();
      return new Promise((resolve) => another.signal.addEventListener('abort', () => resolve()));
    },
  });

  function take(step: Step): void {
    if ('shows' in step) {
      front = step.shows;
      look();
    } else if ('until' in step) noticing.pause(timeOn(day, step.until) - now);
    else if ('since' in step) noticing.forgetLast(now - timeOn(day, step.since));
    else if ('app' in step) noticing.block({ apps: [step.app] });
    else if (step.does === 'on') noticing.turnOn();
    else if (step.does === 'off') noticing.turnOff();
    else if (step.does === 'pause') noticing.pause(null);
    else if (step.does === 'forget all') noticing.forgetAll();
    else if (step.does === 'lock' || step.does === 'unlock')
      noticing.hold('locked', step.does === 'lock');
    else noticing.hold('asleep', step.does === 'sleep');
  }

  /** A pause that ends does so at its own time, not at the next step. */
  function passTo(at: number): void {
    const state = noticing.state();
    if (state.is === 'paused' && state.until !== null && state.until <= at) {
      now = Math.max(now, state.until);
      noticing.settle();
    }
    now = Math.max(now, at);
  }

  return {
    noticing,
    goTo: (at: number): void => {
      for (let step = steps[next]; step && timeOn(day, step.at) <= at; step = steps[next]) {
        next++;
        passTo(timeOn(day, step.at));
        take(step);
      }
      passTo(at);
    },
  };
}

/** Plays a session up to and with a time, all at once. */
export function play({ day, steps }: Session, upTo = '23:59:59') {
  let blocked: Blocked = { apps: [], sites: [] };
  const states: WatchState[] = [];
  const { noticing, goTo } = createPlayer(day, steps, {
    ownApps: ['dev.frink'],
    readBlocked: () => blocked,
    saveBlocked: (next) => void (blocked = next),
    onState: (state) => void states.push(state),
  });
  noticing.turnOn();
  goTo(timeOn(day, upTo));
  const seen: Kept[] = noticing.seen();
  noticing.turnOff();
  return { seen, states };
}

/** Plays a session by the clock, `speed` times as fast, from when it is first turned on. Whoever
 * tries it has the switch, so what the session says its owner did is left out. After the last step
 * the clock runs at normal speed, or the day would soon be too old to keep. */
export function playByClock({ day, steps }: Session, host: Host, speed: number) {
  const { noticing, goTo } = createPlayer(day, steps.filter(isTheComputer), host);
  const start = timeOn(day, steps[0]?.at ?? '00:00:00');
  const lasts = timeOn(day, steps.at(-1)?.at ?? '00:00:00') - start;
  goTo(start);
  let began: number | null = null;
  setInterval(() => {
    if (noticing.state().is !== 'off') began ??= Date.now();
    if (began === null) return;
    const passed = Date.now() - began;
    goTo(start + Math.min(passed * speed, lasts + Math.max(passed - lasts / speed, 0)));
  }, 250).unref();
  return noticing;
}
