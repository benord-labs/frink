import { keepPreviousData } from '@tanstack/react-query';
import { useEffect } from 'react';
import {
  BRIEF_CHANGED,
  BRIEF_SHOWN,
  BRIEF_UNDO_MS,
  type BriefAnswer,
  type BriefRow,
} from '../../../shared/types/brief';
import { trpc } from '../trpc';
import { extractErrorMessage } from '../utils/error-message/extract-error-message';

const NO_ANSWERS: BriefAnswer[] = [];
/** An answer on its way to the main process has no id yet, so it cannot be undone yet. */
const UNSENT_ID = '';

function withAnswer(answers: BriefAnswer[] = [], answer: BriefAnswer): BriefAnswer[] {
  const others = answers.filter(
    ({ id, rowKey }) => id !== answer.id && !(id === UNSENT_ID && rowKey === answer.rowKey),
  );
  return [...others, answer];
}

/** The brief and its answers, kept fresh while the panel lives. */
export function useBrief(includeOlder: boolean) {
  const utils = trpc.useUtils();
  const asked = { includeOlder };
  const brief = trpc.brief.get.useQuery(asked, { placeholderData: keepPreviousData });
  const answers = trpc.brief.answers.useQuery();

  useEffect(() => {
    const refresh = () => void utils.brief.invalidate();
    const stopChanged = window.desktopApi.on(BRIEF_CHANGED, refresh);
    const stopShown = window.desktopApi.on(BRIEF_SHOWN, refresh);
    return () => {
      stopChanged();
      stopShown();
    };
  }, [utils]);

  const put = (answer: BriefAnswer) =>
    utils.brief.answers.setData(undefined, (current) => withAnswer(current, answer));

  const send = trpc.brief.answer.useMutation({
    onMutate: ({ rowKey, text }) => {
      void utils.brief.answers.cancel();
      const sendsAt = Date.now() + BRIEF_UNDO_MS;
      put({ id: UNSENT_ID, rowKey, text, state: 'held', sendsAt, reason: null });
    },
    onSuccess: put,
    onError: (error, { rowKey, text }) => {
      const reason = extractErrorMessage(error) ?? 'Something went wrong. Try again.';
      const now = Date.now();
      put({ id: `failed-${now}`, rowKey, text, state: 'refused', sendsAt: now, reason });
    },
  });
  const undo = trpc.brief.undo.useMutation({
    onMutate: ({ id }) => {
      void utils.brief.answers.cancel();
      const answer = utils.brief.answers.getData()?.find((held) => held.id === id);
      if (answer) put({ ...answer, state: 'undone' });
    },
    onSettled: () => void utils.brief.invalidate(),
  });
  const dismiss = trpc.brief.dismiss.useMutation({
    onMutate: ({ rowKey }) => {
      void utils.brief.get.cancel();
      const without = (rows: BriefRow[]) => rows.filter(({ key }) => key !== rowKey);
      utils.brief.get.setData(
        asked,
        (brief) =>
          brief && {
            ...brief,
            needs: without(brief.needs),
            older: without(brief.older),
            unfinished: without(brief.unfinished),
          },
      );
    },
    onSettled: () => void utils.brief.invalidate(),
  });
  const openTarget = trpc.brief.openTarget.useMutation();

  return { brief, answers: answers.data ?? NO_ANSWERS, send, undo, dismiss, openTarget };
}
