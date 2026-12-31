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
