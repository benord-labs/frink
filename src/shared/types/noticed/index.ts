/** Whether Frink is reading what is on the screen. */
export type WatchState =
  | { is: 'off' }
  /** `skips`: why what is in front now isn't read, though it is on. */
  | { is: 'on'; skips: 'not allowed' | 'forgotten' | null }
  /** Null: until the owner says so. */
  | { is: 'paused'; until: number | null }
  /** Why it can't though it is on. The last two need the owner to turn it on again. */
  | { is: 'blocked'; why: 'locked' | 'asleep' | 'no permission' | 'crashed' };

/** A window that was in front, as the owner knows it. */
export type Place = { app: string; name: string; site: string | null };

/** What shows a claim: words that were on the screen, and the number of the look they are in. */
export type Moment = { id: number; at: number; says: string };

/** One plain line about it, and what shows it. */
export type Claim = {
  says: string;
  /** Never empty: a claim nothing shows is not made. */
  because: Moment[];
};

/** One thing the owner was doing, worked out from what was seen. */
export type Activity = {
  id: string;
  /** In the words that were on the screen. */
  title: string;
  places: Place[];
  from: number;
  to: number;
  /** Still in front, so `ended` says how it stands and not how it was left. */
  isInFront: boolean;
  /** Never "finished": a screen doesn't show that something is done.
   * Unfinished: words were seen coming into a box, and were still in it. Nothing open: no words were
   * in a box and no box was waiting. Unknown: anything between, as when words left their box. */
  ended: 'unfinished' | 'unknown' | 'nothing open';
  /** The one that matters most first; empty when the owner only read something. */
  claims: Claim[];
  /** The looks it was seen in. Never empty. */
  seen: Moment[];
};

/** A stretch of the day, for whoever looks something up. `to` is null while it goes on. */
export type Stretch = { id: number; from: number; to: number | null } & (
  | { place: Place; title: string; says: string[] }
  | { gap: string }
);

export type NoticedPage = {
  /** The time to read the others against: a made-up day has its own. */
  now: number;
  activities: Activity[];
  /** When nothing was read, and why. */
  gaps: Stretch[];
  blocked: { apps: { id: string; name: string }[]; sites: string[] };
};

/** Null while this Frink has nothing to watch with. */
export type NoticedSwitch = {
  state: WatchState;
  /** How many times as fast a made-up day plays in place of the owner's own screen. Null: it's real. */
  madeUpSpeed: number | null;
  /** Why the last thing asked from the menu bar didn't work, until it stands differently. */
  failed?: string;
} | null;
