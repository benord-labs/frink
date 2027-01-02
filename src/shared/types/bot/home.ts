import type { BotReplyTimes } from '../../lib/bot/replies';
import type { AppBotRequest, BotAskKind, BotJobState, BotRoutineWhen, BotSites } from './index';

export const BOT_BODIES = [
  'pebble',
  'round',
  'egg',
  'ghost',
  'drop',
  'star',
  'block',
  'flower',
  'cloud',
  'frink',
] as const;
export const BOT_COLOURS = [
  'violet',
  'coral',
  'orange',
  'sun',
  'mint',
  'teal',
  'sky',
  'pink',
  'clay',
  'white',
] as const;
export const BOT_HATS = [
  'none',
  'crown',
  'beanie',
  'party',
  'sprout',
  'cap',
  'topper',
  'bow',
  'halo',
  'chef',
] as const;
export const BOT_NAME_MAX = 24;

/** How the bot looks, and what it goes by. */
export type BotProfile = {
  name: string;
  body: (typeof BOT_BODIES)[number];
  colour: (typeof BOT_COLOURS)[number];
  hat: (typeof BOT_HATS)[number];
};

export const BOT_PROFILE: BotProfile = {
  name: 'Pip',
  body: 'pebble',
  colour: 'violet',
  hat: 'none',
};

const known = <T>(options: readonly T[], value: T, fallback: T): T =>
  options.includes(value) ? value : fallback;

/** A saved look, with what Frink no longer draws replaced by the default. */
export function knownBotProfile({ name, body, colour, hat }: BotProfile): BotProfile {
  return {
    name,
    body: known(BOT_BODIES, body, BOT_PROFILE.body),
    colour: known(BOT_COLOURS, colour, BOT_PROFILE.colour),
    hat: known(BOT_HATS, hat, BOT_PROFILE.hat),
  };
}

/** `asleep`: paused, so no background work starts. */
export type BotStatus = 'idle' | 'working' | 'needs_you' | 'asleep';

/** The bot's row in the sidebar. */
export type BotSummary = {
  profile: BotProfile;
  status: BotStatus;
  /** Something waits for the owner, also while it sleeps. */
  needsYou: boolean;
  /** The newest thing it said, did or asks, in one plain line; null while there is nothing. */
  lastLine: string | null;
  unread: boolean;
};

/** A picture's address, for an `<img>`. */
type PictureUrl = string;

/** What it does right now, in a few words, and the page it is on. */
export type BotLive = { doing: string; picture: PictureUrl | null };

/** An answer to an app that asks. */
export type BotSay = 'yes' | 'always' | 'no';

/** An app that may start work or read pages by itself, and what the owner was shown. */
export type BotAlways = AppBotRequest & {
  appId: string;
  name: string;
  /** With `reads`: when it last read a page, in epoch ms; null if not since Frink opened. */
  lastReadAt?: number | null;
  /** With `reads`: it may read pages, but asks before each job if it has any. */
  onlyReads?: boolean;
};

/** Background work, shown in the chat at its time. */
export type BotItem = {
  id: string;
  /** Epoch ms: when it was asked for, or last started. */
  at: number;
  /** The app that asked; null for the bot's own task. */
  app: { id: string; name: string; icon: string | null } | null;
  title: string;
  /** News the app told, word for word in `summary`; nothing is to be done about it. */
  isNews?: boolean;
  /** Set for news of something the bot worked on before: what it last found, in its own words. */
  found?: string | null;
  /** What happened, in the app's words, to follow its name: "you bought an iPhone 13". */
  says: string | null;
  /** The exact words or listing the job will send, as the app gives them. A task of the owner's own
   * has them with a `question`, when it waits to send a message. */
  preview: string | null;
  state: BotJobState;
  summary: string | null;
  /** Epoch ms: when it begins on an answer that waits for its time; null for anything else. */
  beginsAt: number | null;
  /** Epoch ms: when it is tried next, while Claude's usage limit holds it. */
  heldUntil?: number;
  /** The page that shows the job was done, when it is on a site of the job. */
  proofLink: string | null;
  picture: PictureUrl | null;
  /** All the photos that came with news; `picture` is the first. */
  photos?: PictureUrl[];
  /** `permission`: a yes, always or no. Any other kind comes with `question`. */
  ask: 'permission' | BotAskKind | null;
  question: string | null;
  /** The bot is at work on what the owner wrote since this was asked. */
  isReading?: boolean;
  /** What "always" is a yes to, with `permission` or a message on a page that waits to be sent. Show
   * it, and send it back. */
  always: AppBotRequest | null;
  /** The owner's last answer to the request, by a button or in the chat. */
  said: BotSay | null;
  /** Set while it works. */
  live: BotLive | null;
  /** The chat it runs in, whose page the owner can be shown. */
  subChatId: string | null;
};

/** Something the bot will do by itself. */
export type BotTask = {
  id: string;
  title: string;
  instructions: string;
  when: BotRoutineWhen;
  sites: BotSites;
  acts?: boolean;
  appIds: string[];
  isReminder: boolean;
  /** The bot set it for itself. */
  isOwn: boolean;
  /** For one that starts on an app's news, what it waits for: "When Stockroom says: You bought a phone".
   * Also for one that waits for its owner. */
  whenSays?: string;
  /** Null while the bot is asleep, and for one that does not wait for a time. */
  nextAt: number | null;
  lastRunAt: number | null;
};

export type BotHome = BotSummary & {
  chatId: string;
  subChatId: string;
  /** There is no Claude login for it to work on. */
  needsLogin: boolean;
  /** Its reply in the chat while it uses a page; null otherwise. */
  live: BotLive | null;
  /** The owner's standing instructions, one on a line. */
  instructions: string;
  /** The sites they keep it off in its tasks and jobs; none until they were read for one. */
  staysOff: string[];
  /** When it answers people for the owner's apps. */
  replyTimes: BotReplyTimes;
  /** Whether the owner sees each message before it goes. */
  asksToSend: boolean;
  /** Apps that need no yes, for their jobs or the pages they read. */
  always: BotAlways[];
  /** Oldest first: everything open, then the newest 50 that ended. */
  items: BotItem[];
  /** Soonest first. */
  tasks: BotTask[];
};

/** The owner's answer to what waits for them; `always` needs what they were shown. */
export type BotDecision =
  | { id: string; say: 'yes' | 'no' }
  /** `words` is the message above the button, where one waits to be sent. */
  | { id: string; say: 'always'; shown: AppBotRequest; words?: string };

/** Where a job's browser went, in order. */
export type BotTrail = {
  /** The job's. */
  id: string;
  title: string;
  /** The app that asked for it; null for the owner's own task. */
  app: string | null;
  at: number;
  /** `url` is the site and path alone; `ms` is null while it is there, or when that is not known. */
  pages: Array<{ url: string; ms: number | null }>;
};

export type BotFile = {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'file';
  /** For an `<img>` or `<video>`; null for any other file. */
  url: PictureUrl | null;
  /** Where it is on this computer; null for a picture that is only in the chat. */
  path: string | null;
  at: number;
};

export type BotConnection = {
  id: string;
  kind: 'app' | 'connector';
  name: string;
  /** An image address or, for a connector, an icon name as the plugin list gives it. */
  icon: string | null;
  connected: boolean;
};

/** What the bot has to work with. */
export type BotCustomize = {
  /** Sites its browser looks signed in to, judged by their cookies; null when that is unknown. */
  signedInSites: number | null;
  /** The owner's own, then a few worth adding. */
  connections: BotConnection[];
  /** Every other connector they can add. */
  more: BotConnection[];
  phonePaired: boolean;
  voiceReady: boolean;
};
