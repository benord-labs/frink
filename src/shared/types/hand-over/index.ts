export const HAND_OVER_KINDS = ['payment', 'details', 'sign_in'] as const;
export type HandOverKind = (typeof HAND_OVER_KINDS)[number];

/** The owner's turn on a page, which no agent can see meanwhile. */
export type HandOver = {
  id: string;
  chatId: string;
  kind: HandOverKind;
  /** Who asked: the bot by its name, or the chat's agent. */
  askedBy: string;
  host: string;
  /** A page on this computer, which an agent may have written itself. */
  isLocal: boolean;
  /** The owner went to the page. Until then a popup asks them to. */
  isOpened: boolean;
};
