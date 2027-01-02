import type { TrayTarget } from '../tray';
import type { Recap } from './recap';

/** Which last reply a row answers, so an answer never lands on a newer one. */
export type BriefReplyKey = { messageId: string; textHash: string };

/** `ask`: an idle chat whose last reply asked for something. `review`: opens Frink to be answered.
 * `unfinished`: a quiet chat with work that never landed; its one option asks the chat to finish. */
type BriefRowKind = 'ask' | 'question' | 'plan' | 'review' | 'unfinished';

export type BriefRow = {
  key: string;
  kind: BriefRowKind;
  chatId: string | null;
  subChatId: string | null;
  /** The chat's name. */
  chat: string;
  project: string | null;
  /** What it needs, in one line. */
  title: string;
  /** What the chat said right before and after it, when `title` is the chat's own words. */
  before?: string;
  after?: string;
  /** The chat's own words, when a model wrote `title`, so nobody answers a paraphrase unseen. */
  asked?: string;
  why: string | null;
  /** Suggested answers; clicking one sends it as written. */
  options: string[];
  /** Epoch ms since when it has been waiting. */
  since: number;
  reply: BriefReplyKey | null;
  target: TrayTarget;
};

export type BriefLine = { key: string; title: string; detail: string; target: TrayTarget | null };

export type Brief = {
  needs: BriefRow[];
  /** Questions quiet for over a week, listed only when asked for. */
  older: BriefRow[];
  working: BriefLine[];
  /** Finished since the brief was last closed. */
  finished: BriefLine[];
  /** Work left behind by chats that have been quiet for a day or more, a few at most. */
  unfinished: BriefRow[];
  /** Repeated runs of one scheduled chat that asked for nothing, folded into one line each. */
  quiet: BriefLine[];
  /** How the chats the person had not read turned out, until they have seen it for a while. */
  recap: Recap | null;
  /** Plain-words lines are still being written and will arrive as `brief:changed`. */
  writing: boolean;
};

/** `held`: sends at `sendsAt` unless undone. `refused`: not sent; `reason` says why in plain words. */
export type BriefAnswer = {
  id: string;
  rowKey: string;
  /** The chat it is for, by name. */
  chat?: string;
  text: string;
  state: 'held' | 'sent' | 'refused' | 'undone';
  sendsAt: number;
  reason: string | null;
};

/** Which chat each part of one typed message is for. Every `text` is typed words or an option. */
export type BriefRoute = {
  answers: Array<{ rowKey: string; text: string }>;
  /** The typed words that fit no chat. */
  unmatched: string;
  /** Nothing had to be guessed, so it can be sent without asking first. */
  sure: boolean;
};

/** Where a picture of the screen can go: a chat, or a new one in a project. */
export type LookTo = { chatId: string; subChatId: string } | { projectId: string };
export type LookTarget = {
  to: LookTo;
  name: string;
  /** The AI provider that would read the picture. */
  provider: string | null;
};

/** Part of a picture, each side as a share of the whole from 0 to 1. */
export type LookArea = { x: number; y: number; width: number; height: number };

/** The picture of the screen being asked about, which lives in the main process's memory. */
export type BriefLook = {
  picture: {
    id: string;
    url: string;
    /** Why sending it was refused, in plain words. */
    reason: string | null;
    /** The default first. */
    targets: LookTarget[];
  } | null;
  /** Why the last try gave no picture. `permission`: macOS has not allowed Frink to see the screen. */
  problem: 'permission' | 'failed' | null;
  /** Pictures on their way or gone; each `rowKey` is a picture's id. */
  sends: BriefAnswer[];
};

export type BriefSettings = {
  /** An Electron accelerator; null when the shortcut is off. */
  shortcut: string | null;
  /** The system or another app already uses the shortcut, so it does not work. */
  shortcutTaken: boolean;
  /** The shortcut that opens the brief with a picture of the screen. */
  lookShortcut: string | null;
  lookShortcutTaken: boolean;
  /** The shortcut that starts and ends Talk. */
  talkShortcut: string | null;
  talkShortcutTaken: boolean;
  /** Write each question in plain words with one short model call. */
  plainWords: boolean;
  /** Tell the person what finished when they come back after half an hour away. */
  catchUp: boolean;
};

export const BRIEF_CHANGED = 'brief:changed';
/** Sent to the panel each time it is shown, so it reads fresh data and takes focus. */
export const BRIEF_SHOWN = 'brief:shown';
/** Sent to the panel each time it hides, so nothing keeps talking unseen. */
export const BRIEF_HIDDEN = 'brief:hidden';
/** What the one panel is showing: the list of what needs the person, or a spoken conversation. */
export type BriefView = 'brief' | 'talk';
export type BriefShown = { view: BriefView };
export const BRIEF_UNDO_MS = 5_000;

/** IPC the brief's panel and its shortcut setting send to the main process. */
export const BRIEF_PANEL_CHANNELS = {
  setPending: 'brief:set-pending',
  show: 'brief:show',
  hide: 'brief:hide',
  resize: 'brief:resize',
  recordShortcut: 'brief:record-shortcut',
} as const;
