import type { BriefAnswer } from '../brief';
import type { TrayTarget } from '../tray';
import type { DownloadState } from '../voice';

/** `paused`: Frink holds its sentence because someone began to speak. */
export type TalkPhase = 'starting' | 'listening' | 'thinking' | 'speaking' | 'paused' | 'ended';

/** One line of the conversation: the person's words so far, or the sentence Frink is saying. */
export type TalkCaption = { who: 'you' | 'frink'; text: string };

/** Something Frink did for the person. `done`: done at once, so there is nothing to undo. */
export type TalkLine = {
  id: string;
  /** The chat it was for, by name. */
  chat: string;
  text: string;
  state: BriefAnswer['state'] | 'done';
  /** Why it was refused, in plain words. */
  reason: string | null;
  target: TrayTarget | null;
};

/** The exact thing Frink will do once the person says yes. */
export type TalkAsk = {
  id: string;
  kind: 'send' | 'start' | 'stop';
  chat: string;
  text: string;
};

/** Why Talk stopped working, and the one thing that puts it right. */
export type TalkProblem = {
  text: string;
  fix: 'retry' | 'accounts' | 'microphone' | 'brief';
};

/** Everything the panel shows. Sent whole on every change; nothing of it is saved. */
export type TalkState = {
  phase: TalkPhase;
  caption: TalkCaption | null;
  /** What Frink is busy with: getting ready to listen, or an answer that takes a while. */
  doing: string | null;
  ask: TalkAsk | null;
  /** The newest few. */
  lines: TalkLine[];
  notice: string | null;
  problem: TalkProblem | null;
  /** The listening session the panel's microphone feeds, once it may open. */
  microphone: string | null;
  /** The voice request the panel plays, while Frink has something to say. */
  speech: string | null;
};

/** What Talk still needs before it can start. */
export type TalkSetup = {
  /** The person has read what goes to Claude, and agreed to it. */
  accepted: boolean;
  hearing: DownloadState;
  /** Talk works without it: every answer is also shown. */
  voice: DownloadState | { kind: 'elevenlabs' };
  hasLogin: boolean;
};

/** Whether a conversation can start. The voice may still be missing. */
export const isTalkReady = ({ accepted, hearing, hasLogin }: TalkSetup): boolean =>
  accepted && hasLogin && hearing.kind === 'ready';

export const TALK_STATE = 'talk:state';
/** Sent to every window as a conversation begins, so nothing else speaks into the microphone. */
export const TALK_STARTED = 'talk:started';
