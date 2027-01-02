import type { BriefAnswer, BriefRow } from '../../../shared/types/brief';

/** Each row's answer while it still shows. An undone one is over, and so is a sent one once the
 * panel is shown again or its chat asks something new. Unfinished work keeps no refused words. */
export function currentAnswers(
  answers: BriefAnswer[],
  rows: BriefRow[],
  shownAt: number,
): Map<string, BriefAnswer> {
  const current = new Map<string, BriefAnswer>();
  for (const answer of answers) {
    const row = rows.find(({ key }) => key === answer.rowKey);
    const settled =
      answer.state === 'sent' || (answer.state === 'refused' && row?.kind === 'unfinished');
    const over =
      answer.state === 'undone' ||
      (settled && answer.sendsAt <= Math.max(shownAt, row?.since ?? 0));
    current.delete(answer.rowKey);
    if (!over) current.set(answer.rowKey, answer);
  }
  return current;
}

/** Typed words belong to one question: a chat asks its next one under the same row key. */
export const draftKey = ({ key, reply }: BriefRow): string =>
  `${key}:${reply?.messageId ?? ''}:${reply?.textHash ?? ''}`;

type InHand = {
  /** The person is still dealing with this row, so it stays after it leaves the brief. */
  isKept: (key: string) => boolean;
  /** Words are being typed for this row, so a newer question never replaces it unseen. */
  isTyping: (key: string) => boolean;
};

/** The fresh rows, minus any change that would pull one out from under the person. */
export function keepRows(
  previous: BriefRow[],
  fresh: BriefRow[],
  { isKept, isTyping }: InHand,
): BriefRow[] {
  const rows = fresh.map((row) => {
    const before = isTyping(row.key) && previous.find(({ key }) => key === row.key);
    return before && before.reply?.textHash !== row.reply?.textHash ? before : row;
  });
  previous.forEach((row, index) => {
    if (!isKept(row.key) || fresh.some(({ key }) => key === row.key)) return;
    rows.splice(index, 0, row);
  });
  return rows;
}
