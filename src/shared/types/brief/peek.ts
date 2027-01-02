import type { TrayTarget } from '../tray';
import type { BriefRow } from '.';

/** `paused`: Frink takes it up again by itself. `stopped`: its last turn ended before it was done. */
export type ChatPeekState = 'needs_you' | 'working' | 'paused' | 'done' | 'stopped';

/** A chat as it stands now, for a link to it. */
export type ChatPeek = {
  /** The tab's id, as the link names it. */
  id: string;
  /** The chat's name. */
  chat: string;
  project: string | null;
  state: ChatPeekState;
  /** What it said last, in one line. */
  says: string | null;
  /** Epoch ms of its last change. */
  at: number;
  /** Where it opens: at the message that asks, or the last thing it said. */
  target: TrayTarget;
  /** What it waits for, to be answered in place. Null too when the person put that aside. */
  row: BriefRow | null;
};
