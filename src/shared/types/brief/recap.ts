import type { TrayTarget } from '../tray';

/** What came of one chat while the person was away. `text`: the outcome in one sentence. */
export type RecapLine = {
  key: string;
  kind: 'problem' | 'done';
  text: string;
  /** The chat's name. */
  chat: string;
  target: TrayTarget;
};

export type Recap = {
  id: string;
  /** Epoch ms the person left, when all of it finished after that; otherwise null. */
  awayFrom: number | null;
  lines: RecapLine[];
  /** The lines are the chats' own first words, and better ones are on their way. */
  writing: boolean;
};
