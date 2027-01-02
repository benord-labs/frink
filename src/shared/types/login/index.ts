/** What the login popup shows. Every word of it is Frink's own, never the page's or the model's. */
export type LoginRequest = {
  id: string;
  /** Who will use it: the bot by its name, or the chat's agent. */
  askedBy: string;
  /** The site as the browser knows it, with foreign letters written out (xn--). */
  host: string;
  /** A site with a saved login whose address looks much like this one. */
  resembles: string | null;
  /** Another site the page's form sends to. */
  sendsTo: string | null;
  /** A page on this computer, which an agent may have written itself. */
  isLocal: boolean;
  /** The page makes a password, for a new account or in place of an old one. */
  isNew: boolean;
  /** Saving would take the place of a login that is saved for this site. */
  replaces: boolean;
  asksUsername: boolean;
  /** The login used before did not sign in. */
  hasFailed: boolean;
  /** False when this computer has no safe place to keep it. */
  canSave: boolean;
};

export type SavedLogin = {
  origin: string;
  host: string;
  /** Null when this computer can no longer read it. */
  username: string | null;
  savedAt: number;
};
