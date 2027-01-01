/** Looks in a row at one thing: then the bot says how it stands, rather than watch for ever. */
export const MAX_LOOKS = 3;

/** How the id of the bot's own look begins; after it comes what the look is about. */
export const LOOK = 'look:';

/** The owner did not pick the bot's own times, so none is in the night. */
const DAY_BEGINS = 8;
const DAY_ENDS = 22;
export const DAYTIME = `${DAY_BEGINS}:00 and ${DAY_ENDS}:00`;

export function isNight(at: number): boolean {
  const hour = new Date(at).getHours();
  return hour < DAY_BEGINS || hour >= DAY_ENDS;
}

/** The id of the look the bot has every day over all there is, which counts as one of its looks. */
export const DAILY_LOOK = `${LOOK}daily`;

/** The key of the words that say it has begun. */
export const LOOKS_NOW = 'looks-now';
