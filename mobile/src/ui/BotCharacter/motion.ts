import type { BotStatus } from '@frink/shared/types/bot';

/** `done` lasts a moment, after a job went well. */
export type BotMood = BotStatus | 'done';

/** Poses through one move: `at` from 0 to 1, turns in degrees, `y` in parts of its height. */
type Move = {
  ms: number;
  /** Endless when left out. */
  times?: number;
  at: number[];
  turn: number[];
  y: number[];
  wide: number[];
  tall: number[];
};

const STILL = { at: [0, 1], turn: [0, 0], y: [0, 0], wide: [1, 1], tall: [1, 1] };

/** The desktop's moves, from its bot-character.css. */
const MOVES: Partial<Record<BotMood, Move>> = {
  working: {
    ms: 1_150,
    at: [0, 0.25, 0.5, 0.75, 1],
    turn: [0, 2.2, 0, -2.2, 0],
    y: [-0.017, -0.034, -0.017, 0, -0.017],
    wide: [1, 1, 1, 1, 1],
    tall: [1, 1, 1, 1, 1],
  },
  needs_you: {
    ms: 3_400,
    at: [0, 0.62, 0.7, 0.78, 0.86, 1],
    turn: [5, 5, 5, -3, 5, 5],
    y: [0, 0, 0, -0.106, 0, 0],
    wide: [1, 1, 1.05, 1, 1.04, 1],
    tall: [1, 1, 0.93, 1, 0.95, 1],
  },
  // Asleep can last for days, so it settles after a few breaths.
  asleep: {
    ms: 4_600,
    times: 3,
    at: [0, 0.5, 1],
    turn: [4, 4, 4],
    y: [0, 0, 0],
    wide: [1.03, 1.01, 1.03],
    tall: [0.94, 0.985, 0.94],
  },
};

const HOP: Move = {
  ms: 620,
  times: 2,
  at: [0, 0.16, 0.48, 0.8, 1],
  turn: [0, 0, 0, 0, 0],
  y: [0, 0, -0.169, 0, 0],
  wide: [1, 1.09, 0.95, 1.07, 1],
  tall: [1, 0.88, 1.06, 0.91, 1],
};

const STEPS = 4;

/** Eases every stretch between two poses. The native driver only draws straight lines, so each one is
 * cut into short ones. */
function eased(at: number[], values: number[]): number[] {
  return at.slice(1).reduce<number[]>(
    (all, _, i) => {
      for (let step = 1; step <= STEPS; step++) {
        const part = (1 - Math.cos((Math.PI * step) / STEPS)) / 2;
        all.push(values[i] + (values[i + 1] - values[i]) * part);
      }
      return all;
    },
    [values[0]],
  );
}

const times = (at: number[]): number[] =>
  at.slice(1).reduce<number[]>(
    (all, end, i) => {
      for (let step = 1; step <= STEPS; step++) all.push(at[i] + ((end - at[i]) * step) / STEPS);
      return all;
    },
    [at[0]],
  );

/** How a mood moves, ready to interpolate; the first pose is the one it holds when nothing may move. */
export function moveOf(mood: BotMood) {
  const move: Move | undefined = mood === 'done' ? HOP : MOVES[mood];
  const { at, turn, y, wide, tall } = move ?? STILL;
  return {
    ms: move?.ms ?? 0,
    times: move ? (move.times ?? -1) : 0,
    inputRange: times(at),
    turn: eased(at, turn).map((value) => `${value}deg`),
    y: eased(at, y),
    wide: eased(at, wide),
    tall: eased(at, tall),
  };
}
