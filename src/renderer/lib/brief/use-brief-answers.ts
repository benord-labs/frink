import { useEffect } from 'react';
import { BRIEF_CHANGED, BRIEF_UNDO_MS, type BriefAnswer } from '../../../shared/types/brief';
import { trpc } from '../trpc';
import { extractErrorMessage } from '../utils/error-message/extract-error-message';

const NO_ANSWERS: BriefAnswer[] = [];
/** An answer on its way to the main process has no id yet, so it cannot be undone yet. */
const UNSENT_ID = '';

function withAnswer(answers: BriefAnswer[] = [], answer: BriefAnswer): BriefAnswer[] {
  const others = answers.filter(({ id, rowKey }) =>
    id === UNSENT_ID ? rowKey !== answer.rowKey : id !== answer.id,
  );
  return [...others, answer];
}

/** The answers given to waiting chats, each held for a moment so it can be taken back. */
export function useBriefAnswers() {
  const utils = trpc.useUtils();
  const answers = trpc.brief.answers.useQuery();

  // A held answer turns into a sent or a refused one in the main process.
  useEffect(
    () => window.desktopApi?.on(BRIEF_CHANGED, () => void utils.brief.answers.invalidate()),
    [utils],
  );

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

  return { answers: answers.data ?? NO_ANSWERS, send, undo };
}
