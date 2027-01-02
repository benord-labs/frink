import { createContext } from 'react';
import type { ChatPeek } from '../../../shared/types/brief/peek';

type ChatPeeks = {
  /** The chats this reply links to that are still there, by tab. */
  peeks: ReadonlyMap<string, ChatPeek>;
  open: (peek: ChatPeek) => void;
};

/** What a reply's links to chats lead to. Without it, such a link is its words. */
export const ChatPeeksContext = createContext<ChatPeeks | null>(null);
