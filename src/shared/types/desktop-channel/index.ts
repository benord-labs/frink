import type { EXPLAIN_TEXT } from '../explain';
import type { NOTICES } from '../notice';
import type { SUB_AGENTS_CHANGED } from '../sub-agents';
import type { VoiceChannel } from '../voice';
import type { ListeningChannel } from '../voice/listening';

/** Main-to-window channels the generic `desktopApi.on` bridge accepts. */
export type DesktopBroadcastChannel =
  | 'socket:error'
  | 'git:status-changed'
  | 'chats:name-updated'
  | 'chats:deleted'
  | 'chats:linked-projects-changed'
  | 'pr-watch:changed'
  | 'projects:name-updated'
  | 'socket:wake-hold-changed'
  | 'limit-waits:changed'
  | 'socket:stream-settled'
  | 'socket:turn-ended'
  | 'socket:agent-activity-changed'
  | 'composer:changed'
  | typeof EXPLAIN_TEXT
  | typeof SUB_AGENTS_CHANGED
  | typeof NOTICES
  | VoiceChannel
  | ListeningChannel;
