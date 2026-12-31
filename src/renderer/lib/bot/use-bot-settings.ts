import { useAtom, useSetAtom } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  BOT_REPLY_TIMES,
  type BotReplyTimes,
  replyTimesSchema,
} from '../../../shared/lib/bot/replies';
import type { BotAlways, BotFact, BotProfile, BotTask } from '../../../shared/types/bot';
import { trpc } from '../trpc';
import { botChatAtom, botHomeAtom } from './bot-chat';

const SAVE_AFTER_MS = 600;
const onError = ({ message }: { message: string }): void => void toast.error(message);

/** What the person types, and the saved text they changed. */
type Edit = { text: string; shown: string; isSaved: boolean };

/** The standing instructions, saved as they are typed. The bot can write them too, so what is typed
 * counts only until it is saved. */
function useInstructions() {
  const [home, setHome] = useAtom(botHomeAtom);
  const [edit, setEdit] = useState<Edit | null>(null);
  const latest = useRef<Edit | null>(null);
  const timer = useRef(0);
  const isSaving = useRef(false);
  const save = useRef(() => {});
  const keep = (next: Edit): void => {
    latest.current = next;
    setEdit(next);
    window.clearTimeout(timer.current);
    if (!next.isSaved) timer.current = window.setTimeout(() => save.current(), SAVE_AFTER_MS);
  };
  const { mutate } = trpc.bot.setMemory.useMutation({
    onError,
    onSuccess: (kept, { memory }) => {
      setHome((now) => now && { ...now, instructions: kept });
      const now = latest.current;
      if (now) keep({ ...now, shown: memory, isSaved: now.text === memory });
    },
    onSettled: () => {
      isSaving.current = false;
    },
  });
  save.current = () => {
    window.clearTimeout(timer.current);
    const now = latest.current;
    if (!now || now.isSaved || isSaving.current) return;
    isSaving.current = true;
    mutate({ memory: now.text, shown: now.shown });
  };
  useEffect(() => () => save.current(), []);

  const saved = home?.instructions ?? null;
  const text = edit && (!edit.isSaved || edit.text === saved) ? edit.text : saved;
  return {
    instructions: text,
    changeInstructions: (next: string): void => {
      const shown = edit && !edit.isSaved ? edit.shown : (text ?? '');
      keep({ text: next, shown, isSaved: false });
    },
  };
}

/** What the bot knows about the person, as they change it. */
function useFacts() {
  const [home, setHome] = useAtom(botHomeAtom);
  const forget = trpc.bot.forgetFact.useMutation({ onError });
  const restore = trpc.bot.restoreFact.useMutation({ onError });
  const forgetAll = trpc.bot.forgetAllFacts.useMutation({ onError });
  const edit = trpc.bot.setFact.useMutation({ onError });
  const show = (fact: BotFact): void =>
    setHome(
      (now) =>
        now && { ...now, facts: now.facts.map((each) => (each.id === fact.id ? fact : each)) },
    );
  return {
    changeFact: (fact: BotFact): void => {
      const before = home?.facts.find(({ id }) => id === fact.id);
      show(fact);
      // A password, for one, is not kept.
      edit.mutate(fact, { onError: () => before && show(before) });
    },
    forgetFact: ({ id }: BotFact): void => forget.mutate({ id }),
    restoreFact: ({ id }: BotFact): void => restore.mutate({ id }),
    forgetAllFacts: (): void => forgetAll.mutate(),
  };
}

/** When it answers people; put back when it could not be saved. */
function useReplyTimes() {
  const [home, setHome] = useAtom(botHomeAtom);
  const saved = home?.replyTimes ?? BOT_REPLY_TIMES;
  const show = (replyTimes: BotReplyTimes): void => setHome((now) => now && { ...now, replyTimes });
  const { mutate } = trpc.bot.setReplyTimes.useMutation({ onError });
  return {
    replyTimes: saved,
    changeReplyTimes: (typed: BotReplyTimes): void => {
      const times = replyTimesSchema.parse(typed);
      show(times);
      mutate(times, { onError: () => show(saved) });
    },
  };
}

/** What the person changes in the bot's pane, saved as they go. */
export function useBotSettings() {
  const setChat = useSetAtom(botChatAtom);
  const setProfile = trpc.bot.setProfile.useMutation({ onError });
  const deleteTask = trpc.bot.deleteRoutine.useMutation({ onError });
  const askFirst = trpc.bot.askFirst.useMutation({ onError });
  const turnAppOff = trpc.bot.turnAppOff.useMutation({ onError });
  return {
    ...useInstructions(),
    ...useFacts(),
    ...useReplyTimes(),
    changeProfile: (profile: BotProfile): void => {
      setChat((chat) => chat && { ...chat, profile });
      setProfile.mutate(profile);
    },
    stopTask: ({ id }: BotTask): void => deleteTask.mutate({ id }),
    askFirst: ({ appId }: BotAlways): void => askFirst.mutate({ id: appId }),
    turnAppOff: ({ appId }: BotAlways): void => turnAppOff.mutate({ id: appId }),
  };
}
