import type { SubAgentState } from '../sub-agents';

/** A sub-agent this chat started: a chat of its own, which the phone opens by these ids. */
export type MobileAgent = {
  chatId: string;
  subChatId: string;
  title: string;
  /** Its provider's name, as people know it. */
  provider: string;
  /** How it stands now; in news, how it stood then. */
  state: SubAgentState;
  /** This step is Frink's word that it ended, not the step that started it. */
  isNews?: boolean;
};

/** One step of a reply. */
export type MobileToolPart = {
  type: 'tool';
  id: string;
  name: string;
  state: 'running' | 'completed' | 'failed' | 'interrupted' | 'unknown';
  /** The sub-agent this step is about. Older computers omit it. */
  agent?: MobileAgent;
};
