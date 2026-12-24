import { splitSentences } from '../../../../shared/lib/voice';
import type { BriefLine, BriefRow } from '../../../../shared/types/brief';
import type { RecapLine } from '../../../../shared/types/brief/recap';

/** `key`: the row to highlight while the line is heard; null for the headline. */
type SpokenLine = { key: string | null; text: string };

export type RecapScript = {
  text: string;
  keys: (string | null)[];
  /** The sentence each line starts at, counted the way the voice splits the text. */
  starts: number[];
};

type RecapParts = {
  headline: string;
  needs: Pick<BriefRow, 'key' | 'chat' | 'title'>[];
  lines: RecapLine[];
  working: BriefLine[];
};

/** Names the section before its first line, so its heading is heard too. Each stays on one line, so
 * code in it cannot silence everything after it. */
function section(label: string, lines: SpokenLine[]): SpokenLine[] {
  return lines.map(({ key, text }, index) => ({
    key,
    text: (index ? text : `${label}. ${text}`).replace(/\s+/g, ' '),
  }));
}

/** What to read aloud, in the order the panel shows it. */
export function recapScript({ headline, needs, lines, working }: RecapParts): RecapScript {
  const outcomes = (kind: RecapLine['kind']) =>
    lines
      .filter((line) => line.kind === kind)
      .map(({ key, chat, text }) => ({ key, text: `${chat}: ${text}` }));
  const spoken = [
    { key: null, text: headline },
    ...section(
      'Needs you',
      needs.map(({ key, chat, title }) => ({ key, text: `${chat}: ${title}` })),
    ),
    ...section('Hit a problem', outcomes('problem')),
    ...section('Done', outcomes('done')),
    ...section(
      'Still working',
      working.map(({ key, title }) => ({ key, text: `${title}.` })),
    ),
  ];
  let next = 0;
  const starts = spoken.map(({ text }) => {
    const start = next;
    next += splitSentences(text).length;
    return start;
  });
  return {
    text: spoken.map(({ text }) => text).join('\n'),
    keys: spoken.map(({ key }) => key),
    starts,
  };
}

/** The row being heard at a sentence: the last line to have started by then. */
export function keyAt({ keys, starts }: RecapScript, sentence: number): string | null {
  return keys[starts.findLastIndex((start) => start <= sentence)] ?? null;
}
