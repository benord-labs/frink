import { atom, useAtomValue } from 'jotai';
import { atomWithStorage, selectAtom } from 'jotai/utils';
import { createContext, useContext, useMemo } from 'react';
import {
  type BotHome,
  type BotProfile,
  type BotStatus,
  knownBotProfile,
} from '../../../shared/types/bot';

/** Which chat is the bot's, and how the bot looks. Kept, so its chat opens right after a restart. */
type BotChat = { chatId: string; profile: BotProfile };

export const botChatAtom = atomWithStorage<BotChat | null>('bot:chat', null, undefined, {
  getOnInit: true,
});

/** The bot as it is now; null until its chat has been on screen. */
export const botHomeAtom = atom<BotHome | null>(null);

/** It has just finished something. */
export const isBotPleasedAtom = atom(false);

/** The face it makes. */
export const botMoodAtom = atom((get): BotStatus | 'done' => {
  const status = get(botHomeAtom)?.status ?? 'idle';
  return status === 'idle' && get(isBotPleasedAtom) ? 'done' : status;
});

/** Takes in what main says of the bot. The look is written only when it changed: every bubble reads it. */
export const noteBotHomeAtom = atom(null, (get, set, home: BotHome) => {
  const next = { chatId: home.chatId, profile: knownBotProfile(home.profile) };
  set(botHomeAtom, { ...home, profile: next.profile });
  if (JSON.stringify(get(botChatAtom)) !== JSON.stringify(next)) set(botChatAtom, next);
});

/** The bot's look when `chatId` is its chat; null for every other chat. */
export function useBotLook(chatId: string | null): BotProfile | null {
  return useAtomValue(
    useMemo(
      () => selectAtom(botChatAtom, (bot) => (bot && bot.chatId === chatId ? bot.profile : null)),
      [chatId],
    ),
  );
}

/** The bot's colour, given to everything inside its chat's messages; null in any other chat. */
export const BotColourContext = createContext<BotProfile['colour'] | null>(null);
export const useBotColour = (): BotProfile['colour'] | null => useContext(BotColourContext);

/** The page shown in place of the side pane: a chat's browser, with the job that waits there. */
export type BotPage = { chatId: string; itemId: string | null };
export const botPageAtom = atom<BotPage | null>(null);

/** Work the person asked to see from the pane, drawn even while the messages around it are not loaded. */
export const botShownItemAtom = atom<string | null>(null);

export type BotSlide =
  | 'history'
  | 'character'
  | 'instructions'
  | 'memory'
  | 'replies'
  | 'voice'
  | 'phone'
  | 'more';
/** Where the person is in the pane, so they come back to it. */
export type BotPaneView = {
  tab: 'activity' | 'files' | 'customize';
  slide: BotSlide | null;
  /** The row they pressed last. */
  row: string | null;
};
export const BOT_PANE_START: BotPaneView = { tab: 'activity', slide: null, row: null };
export const botPaneViewAtom = atom(BOT_PANE_START);

/** Puts the keyboard back in the bot's message box, for example after an answer given with a button. */
export function focusMessageBox(chatId: string): void {
  document
    .querySelector<HTMLElement>(
      `[data-chat-composer-root="${CSS.escape(chatId)}"] [contenteditable="true"]`,
    )
    ?.focus();
}
