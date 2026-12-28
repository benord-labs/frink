import type { ReactNode } from 'react';
import type { ShortcutActionId } from '../hotkeys';
import { fuzzyFilter } from '../utils/fuzzy-match';

export type GoToRow = {
  id: string;
  label: string;
  /** Said after the label: a chat's project, what it needs, or why an app isn't up. */
  detail?: string;
  /** Other words that find this row; `detail` does not. */
  keywords?: string;
  /** What it is also called, as good as its label. */
  alias?: string;
  icon: ReactNode;
  shortcutId?: ShortcutActionId;
  /** Shows in front of a flow being edited, so it never closes one. */
  keepsFlow?: boolean;
  go: () => void;
};

/** A heading and the rows under it. */
export type GoToGroup = { heading: string; rows: GoToRow[] };

export const MAX_GROUP_ROWS = 5;

/** How well a name matches: its start, then the start of a word in it, then anywhere, then not at
 * all (a typo, or found by its other words). */
function matchRank({ label, alias }: GoToRow, needle: string): number {
  const name = label.toLowerCase();
  if (name.startsWith(needle) || alias === needle) return 0;
  if (name.includes(` ${needle}`)) return 1;
  return name.includes(needle) ? 2 : 3;
}

const searchText = ({ label, keywords = '', alias = '' }: GoToRow): string =>
  `${label} ${keywords} ${alias}`;

/** One or two letters are inside so many words that they only find another word by its start. */
const isLooseMatch = (row: GoToRow, needle: string): boolean =>
  needle.length < 3 && !searchText(row).toLowerCase().includes(` ${needle}`);

/** A few matches from each group, best first. The group with the best match leads; groups that
 * match equally well keep the given order, and so do rows. */
export function findRows(groups: GoToGroup[], query: string): GoToGroup[] {
  const needle = query.trim().toLowerCase();
  return groups
    .flatMap(({ heading, rows }) => {
      const matches = fuzzyFilter(rows, needle, searchText)
        .map((row) => ({ row, rank: matchRank(row, needle) }))
        .filter(({ row, rank }) => rank < 3 || !isLooseMatch(row, needle))
        .sort((a, b) => a.rank - b.rank);
      if (!matches[0]) return [];
      const best = matches.slice(0, MAX_GROUP_ROWS).map(({ row }) => row);
      return [{ heading, rows: best, rank: matches[0].rank }];
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ heading, rows }) => ({ heading, rows }));
}
