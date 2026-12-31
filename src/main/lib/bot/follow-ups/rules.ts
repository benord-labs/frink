/** Looks in a row at one thing: then the bot says how it stands, rather than watch for ever. */
export const MAX_LOOKS = 3;

/** How the id of the bot's own look begins; after it comes what the look is about. */
export const LOOK = 'look:';

/** The id of the look the bot has every day over all there is, which counts as one of its looks. */
export const DAILY_LOOK = `${LOOK}daily`;

/** The key of the words that say it has begun. */
export const LOOKS_NOW = 'looks-now';
