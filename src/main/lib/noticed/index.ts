import type { WatchState } from '../../../shared/types/noticed';
import { createMemory } from './memory';
import { type Blocked, isBlocked, mayRead, siteName } from './rules';
import { isLook, type Look, readSeen, type Seen, type Where } from './seen';

type Wish = Exclude<WatchState, { is: 'blocked' | 'on' }> | { is: 'on' };

export class NoPermission extends Error {}

/** Without the title: that changes by itself, as in "Letter - Edited". */
const placeOf = ({ window, where }: Look): string => JSON.stringify([window, where.site]);

const LONGEST_TIMER = 2 ** 31 - 1;

export type Eye = {
  /** To be asked before anything in a window is read. */
  mayRead: (where: Where) => boolean;
  /** Takes one look or gap, as the line of JSON that another process sends. */
  see: (line: string) => void;
  /** Aborted: stop, and drop what is being read. A later start gets another one. */
  signal: AbortSignal;
};

export type NoticingHost = {
  now: () => number;
  /** Frink's own identifiers. Its windows show what was seen elsewhere, so they are never read, or
   * forgetting that would leave a copy. */
  ownApps: string[];
  /** Tells the window in front, then every change. Settles only when it can't go on. */
  watch: (eye: Eye) => Promise<void>;
  /** The rules outlive a restart, unlike what was seen. */
  readBlocked: () => Blocked;
  saveBlocked: (blocked: Blocked) => void;
  /** Whether it is watching has to be on the screen all the time. */
  onState: (state: WatchState) => void;
  /** Something new was seen or missed: what was worked out before is out of date. */
  onSeen?: () => void;
  /** Something was forgotten or got too old: what was worked out from it has to go at once. */
  onGone?: () => void;
};

/** Watches the screen when the owner turned it on. Off after every start of Frink. */
export function createNoticer(host: NoticingHost) {
  const { now, ownApps, watch, readBlocked, saveBlocked, onState, onSeen, onGone } = host;
  const memory = createMemory(now, onGone);
  const held = new Set<'locked' | 'asleep'>();
  let wish: Wish = { is: 'off' };
  let skips: Extract<WatchState, { is: 'on' }>['skips'] = null;
  let broken: 'no permission' | 'crashed' | null = null;
  let running: AbortController | null = null;
  let timer: NodeJS.Timeout | undefined;
  /** What was in front when the owner had something forgotten. It is left alone until they go to
   * another window or site, or what is gone would be back at once. */
  let leftAlone: string | null = null;
  let lastPlace: string | null = null;
  let told = JSON.stringify(wish);

  function state(): WatchState {
    if (wish.is !== 'on') return wish;
    const why = broken ?? [...held][0];
    return why ? { is: 'blocked', why } : { is: 'on', skips };
  }

  const isAllowed = (where: Where): boolean =>
    !ownApps.includes(where.app) && mayRead(where, readBlocked());

  /** Why this isn't read, null when it is. Asked here too, for a watcher that forgets to ask. */
  function skipsWhy(look: Look): typeof skips {
    if (!isAllowed(look.where)) return 'not allowed';
    return placeOf(look) === leftAlone ? 'forgotten' : null;
  }

  function take(seen: Seen): void {
    if (isLook(seen)) {
      lastPlace = placeOf(seen);
      skips = skipsWhy(seen);
    } else if (seen.gap === 'not allowed') skips = seen.gap;
    if (isLook(seen) && !skips) leftAlone = null;
    const isNew = memory.add(isLook(seen) && skips ? { at: seen.at, gap: skips } : seen);
    tell(state());
    if (isNew) onSeen?.();
  }

  function start(): void {
    const mine = new AbortController();
    const { signal } = mine;
    running = mine;
    const see = (line: string): void => {
      if (signal.aborted) return;
      take(readSeen(line) ?? { at: now(), gap: 'missed' });
    };
    const end = (why: typeof broken): void => {
      if (signal.aborted) return;
      broken = why;
      settle();
    };
    void (async () => watch({ mayRead: isAllowed, see, signal }))().then(
      () => end('crashed'),
      (error) => end(error instanceof NoPermission ? 'no permission' : 'crashed'),
    );
  }

  function stop(): void {
    running?.abort();
    running = null;
  }

  function tell(current: WatchState): void {
    const next = JSON.stringify(current);
    if (next === told) return;
    told = next;
    try {
      onState(current);
    } catch (error) {
      // It may not be on without showing it, so it is off and says so.
      if (wish.is !== 'off') want({ is: 'off' });
      throw error;
    }
  }

  /** Makes what runs match what the owner wants and what the computer allows. */
  function settle(): void {
    if (wish.is === 'paused' && wish.until !== null && wish.until <= now()) wish = { is: 'on' };
    clearTimeout(timer);
    if (wish.is === 'paused' && wish.until !== null)
      timer = setTimeout(settle, Math.min(wish.until - now(), LONGEST_TIMER)).unref();

    const current = state();
    if (current.is !== 'on') {
      stop();
      memory.add({ at: now(), gap: current.is === 'blocked' ? current.why : current.is });
    }
    // Before anything is read, so it never watches without showing it.
    tell(current);
    if (current.is === 'on' && !running) start();
  }

  function want(next: Wish): void {
    wish = next;
    settle();
  }

  /** What is being read may be what the owner wants gone, so it is dropped and begun again. */
  function forgetting(forget: () => void): void {
    stop();
    forget();
    settle();
    onGone?.();
  }

  return {
    state,
    /** The time by the clock it goes by, which in a made-up day is another one. */
    now,
    /** Looks again at what should run now. The clock does this by itself. */
    settle,
    turnOn: (): void => {
      broken = null;
      want({ is: 'on' });
    },
    turnOff: (): void => want({ is: 'off' }),
    /** For as long as the owner chose, then it goes on by itself. Null: until they turn it on. */
    pause: (length: number | null): void => {
      const until = length === null ? null : now() + length;
      if (wish.is !== 'off') want({ is: 'paused', until });
    },
    /** The screen is locked or the computer asleep, or no longer. */
    hold: (why: 'locked' | 'asleep', isHeld: boolean): void => {
      if (isHeld) held.add(why);
      else held.delete(why);
      settle();
    },
    seen: memory.all,
    /** A length, not a time: whoever asks may have another clock, as in a made-up day. */
    forgetLast: (length: number): void => {
      leftAlone = lastPlace;
      forgetting(() => memory.forgetSince(now() - length));
    },
    forgetAll: (): void => {
      leftAlone = lastPlace;
      forgetting(memory.clear);
    },
    /** Never reads these again, and forgets what it read in them. Another app that showed the same
     * words keeps them. */
    block: ({ apps = [], sites = [] }: Partial<Blocked>): void => {
      const names = sites.map((site) => {
        const name = siteName(site);
        if (!name) throw new Error(`${site} is not a site.`);
        return name;
      });
      const before = readBlocked();
      const blocked = {
        apps: [...new Set([...before.apps, ...apps])],
        sites: [...new Set([...before.sites, ...names])],
      };
      saveBlocked(blocked);
      forgetting(() => memory.forgetWhere(({ where }) => isBlocked(where, blocked)));
    },
    /** Takes a rule back. What was forgotten for it stays gone. */
    allow: ({ apps = [], sites = [] }: Partial<Blocked>): void => {
      const before = readBlocked();
      saveBlocked({
        apps: before.apps.filter((app) => !apps.includes(app)),
        sites: before.sites.filter((site) => !sites.includes(site)),
      });
      stop();
      settle();
    },
  };
}
