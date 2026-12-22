import { useState } from 'react';
import type { Brief, BriefAnswer, BriefRow } from '../../../shared/types/brief';
import { currentAnswers, keepRows } from './brief-rows';

type SeenRows = { brief: Brief | undefined; needs: BriefRow[]; older: BriefRow[] };

type BriefRowsInput = {
  brief: Brief | undefined;
  answers: BriefAnswer[];
  /** The words typed for each row, by row key. */
  drafts: Record<string, string>;
  shownAt: number;
  showOlder: boolean;
};

/** The rows on show, with the ones being answered held steady while the brief changes. */
export function useBriefRows({ brief, answers, drafts, shownAt, showOlder }: BriefRowsInput) {
  const [seen, setSeen] = useState<SeenRows>({ brief: undefined, needs: [], older: [] });

  const fresh = { needs: brief?.needs ?? [], older: brief?.older ?? [] };
  const answerOf = currentAnswers(answers, [...fresh.needs, ...fresh.older], shownAt);
  const isTyping = (key: string) => !answerOf.has(key) && Boolean(drafts[key]?.trim());
  const isKept = (key: string) => answerOf.has(key) || isTyping(key);
  const needs = keepRows(seen.needs, fresh.needs, { isKept, isTyping });
  const older = keepRows(seen.older, fresh.older, { isKept, isTyping });
  if (brief !== seen.brief) setSeen({ brief, needs, older });

  const olderOpen = showOlder || older.some(({ key }) => isKept(key));
  const rows = olderOpen ? [...needs, ...older] : needs;
  const isWaiting = ({ key }: BriefRow) =>
    !answerOf.has(key) || answerOf.get(key)?.state === 'refused';

  function forget(row: BriefRow) {
    const without = (list: BriefRow[]) => list.filter(({ key }) => key !== row.key);
    setSeen({ brief, needs: without(needs), older: without(older) });
  }

  return {
    needs,
    older,
    olderOpen,
    rows,
    waiting: rows.filter(isWaiting),
    waitingCount: needs.filter(isWaiting).length,
    answerOf,
    forget,
  };
}
