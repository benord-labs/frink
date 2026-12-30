/** What Frink shows in its own card when the system refuses a notification. */
export type Notice = {
  id: string;
  title: string;
  body: string;
  /** False when whoever sent it has already played a sound. */
  sound: 'turnComplete' | 'needsYou' | 'failed' | false;
  /** Why Frink shows it itself and what to do about it. Only on the newest card. */
  help?: string;
};

/** Main to the cards' page: every card, newest first. */
export const NOTICES = 'notice:list';

/** The cards' page to main. */
export const NOTICE_MESSAGE = 'notice:message';

export type NoticeMessage =
  /** The page is listening. */
  | { kind: 'ready' }
  /** The cards' height in CSS pixels. */
  | { kind: 'size'; height: number }
  | { kind: 'open' | 'close'; id: string };
