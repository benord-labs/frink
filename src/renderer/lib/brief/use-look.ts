import { useState } from 'react';
import type {
  BriefAnswer,
  BriefLook,
  BriefRow,
  LookArea,
  LookTarget,
} from '../../../shared/types/brief';
import { trpc } from '../trpc';

export type LookState = ReturnType<typeof useLook>;

const NO_LOOK: BriefLook = { picture: null, problem: null, sends: [] };

export const lookTargetKey = ({ to }: LookTarget) => ('chatId' in to ? to.subChatId : to.projectId);

/** The picture of the screen being asked about: its words, its chat, and what was sent. */
export function useLook(picked: BriefRow | null, shownAt: number) {
  const utils = trpc.useUtils();
  // Returned, so a change counts as pending until the panel shows what came of it.
  const changed = { onSettled: () => utils.brief.look.invalidate() };
  const { picture, problem, sends } = trpc.brief.look.useQuery().data ?? NO_LOOK;
  const showScreen = trpc.brief.showScreen.useMutation(changed);
  const crop = trpc.brief.cropPicture.useMutation(changed);
  const remove = trpc.brief.removePicture.useMutation(changed);
  const send = trpc.brief.sendPicture.useMutation(changed);
  const undo = trpc.brief.undoPicture.useMutation(changed);
  const openSettings = trpc.brief.openScreenSettings.useMutation();
  // Kept by picture, so Undo and a refusal give back the words and the chat with it.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [largeUrl, setLargeUrl] = useState<string | null>(null);

  const id = picture?.id ?? '';
  const targets = picture?.targets ?? [];
  const target = targets.find((each) => lookTargetKey(each) === chosen[id]) ?? targets[0] ?? null;
  const draft = drafts[id] ?? '';
  const canSend = Boolean(draft.trim()) && target !== null && !send.isPending && !crop.isPending;
  const held = sends.filter(({ state }) => state === 'held');

  return {
    picture,
    problem,
    /** Sent ones stay until the panel is shown again. */
    sends: sends.filter(({ state, sendsAt }) => state === 'held' || sendsAt > shownAt),
    lastHeld: held.at(-1) ?? null,
    isPending: held.length > 0 || send.isPending,
    targets,
    target,
    choose: (key: string) => setChosen((current) => ({ ...current, [id]: key })),
    draft,
    setDraft: (text: string) => setDrafts((current) => ({ ...current, [id]: text })),
    canSend,
    submit() {
      if (canSend && target) send.mutate({ id, text: draft, to: target.to });
    },
    isLarge: picture !== null && largeUrl === picture.url,
    setLarge: (large: boolean) => setLargeUrl(large ? (picture?.url ?? null) : null),
    capture: () => showScreen.mutate({ subChatId: picked?.subChatId ?? null }),
    crop: (area: LookArea) => crop.mutate({ id, ...area }),
    remove: () => remove.mutate({ id }),
    undo: (answer: BriefAnswer) => undo.mutate({ id: answer.id }),
    openSettings: () => openSettings.mutate(),
  };
}
