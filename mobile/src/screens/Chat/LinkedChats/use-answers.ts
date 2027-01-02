import { useEffect, useState } from 'react';
import { BRIEF_UNDO_MS, type BriefAnswer, type BriefRow } from '@frink/shared/types/brief';
import { useConnection } from '../../../lib/connection';

/** An answer on its way to the computer has no id yet, so it cannot be undone yet. */
const UNSENT_ID = '';

/** The answers given to waiting chats: the computer's, and those it has not listed yet. */
export function useAnswers(listed: BriefAnswer[], refresh: () => void) {
  const { request } = useConnection();
  const [own, setOwn] = useState<BriefAnswer[]>([]);
  const put = (answer: BriefAnswer) =>
    setOwn((all) => [...all.filter(({ rowKey }) => rowKey !== answer.rowKey), answer]);

  // Once the computer lists one, only the computer says how it goes on.
  useEffect(() => {
    const known = new Set(listed.map(({ id }) => id));
    setOwn((all) =>
      all.some(({ id }) => known.has(id)) ? all.filter(({ id }) => !known.has(id)) : all,
    );
  }, [listed]);

  async function send({ key, reply }: BriefRow, text: string) {
    const answer = { rowKey: key, text, reason: null };
    put({ ...answer, id: UNSENT_ID, state: 'held', sendsAt: Date.now() + BRIEF_UNDO_MS });
    try {
      put(await request({ type: 'answerPeek', rowKey: key, reply, text }));
      refresh();
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Something went wrong. Try again.';
      const at = Date.now();
      put({ ...answer, id: `failed-${at}`, state: 'refused', sendsAt: at, reason });
    }
  }

  async function undo({ id }: BriefAnswer) {
    try {
      const { undone } = await request({ type: 'undoPeek', id });
      if (undone) setOwn((all) => all.filter((answer) => answer.id !== id));
    } catch {
      // It stays listed as the computer has it.
    } finally {
      refresh();
    }
  }

  const ids = new Set(listed.map(({ id }) => id));
  const unlisted = own.filter(({ id }) => !ids.has(id));
  const rows = new Set(unlisted.map(({ rowKey }) => rowKey));
  return {
    answers: [...listed.filter(({ rowKey }) => !rows.has(rowKey)), ...unlisted],
    send,
    undo,
  };
}
