import type { AnsweredQuestion } from '../../lib/agent-questions/answered-questions';
import type { SubAgentState } from '../sub-agents';

/** A sub-agent this chat started: a chat of its own, which the phone opens by these ids. */
export type MobileAgent = {
  chatId: string;
  subChatId: string;
  title: string;
  /** Its provider's name, as people know it. */
  provider: string;
  /** That provider's id, which picks its mark. Older computers omit it. */
  agent?: string;
  /** How it stands now; in news, how it stood then. */
  state: SubAgentState;
  /** This step is Frink's word that it ended, not the step that started it. */
  isNews?: boolean;
  /** Why it did not get to the end, when that is known. */
  problem?: string;
};

/** Questions the agent asked at once, which no longer wait. */
export type MobileAnswered = {
  outcome: 'answered' | 'skipped' | 'timed_out';
  /** Each question's short heading, with what was picked: empty text unless it was answered. */
  questions: AnsweredQuestion[];
};

/** One step of a reply. */
export type MobileToolPart = {
  type: 'tool';
  id: string;
  name: string;
  state: 'running' | 'completed' | 'failed' | 'interrupted' | 'unknown';
  /** The sub-agent this step is about. Older computers omit it. */
  agent?: MobileAgent;
  /** Set on the step that asked, once its questions closed. Older computers omit it. */
  answered?: MobileAnswered;
};

/** Something attached to a message, or a picture Frink shows in a reply. */
export type MobileAttachmentPart = {
  type: 'attachment';
  /** `text` is selected prose (a quote); `detail` is a code or diff selection's line range. */
  kind: 'image' | 'file' | 'text';
  name: string;
  detail?: string;
  /** What `chatPicture` takes to answer the picture itself. Older computers omit it. */
  picture?: string;
  /** The words under a picture Frink shows, such as its page's address; absent when it has none. */
  caption?: string;
};
