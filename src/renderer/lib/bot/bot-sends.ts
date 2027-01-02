import { atom } from 'jotai';
import { BROWSER_GRANT_TOOLS } from '../../../shared/types/browser';
import type { ApprovalDecision, PermissionRequest } from '../../hooks/usePermissionPrompts';

/** A message in the owner's name that waits for a yes. Only the bot and what works for it ask that. */
export const isSend = ({ prompt }: PermissionRequest): boolean =>
  prompt?.tool === BROWSER_GRANT_TOOLS.send;

type BotSends = {
  waiting: PermissionRequest[];
  approve: (requestId: string, decision?: ApprovalDecision) => void;
  deny: (requestId: string) => void;
};

/** Kept up to date by `usePermissionPrompts`. */
export const botSendsAtom = atom<BotSends>({
  waiting: [],
  approve: () => undefined,
  deny: () => undefined,
});

/** How many times the bot's chat is on screen: its messages wait there, else in the window's corner. */
export const botChatsOpenAtom = atom(0);
