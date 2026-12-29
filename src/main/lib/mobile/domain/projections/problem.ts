import {
  isLimitNotice,
  MAX_LIMIT_TEXT_LENGTH,
  normalizeLimitText,
} from '../../../../../shared/lib/limit-wait/notice';
import { CUT_OFF, NO_ANSWER, TOO_LONG } from '../../../sub-agents/problems';

/** Stands for an error in a provider's own words, which may name files or quote what a command said. */
export const RESPONSE_FAILED = 'The response failed. Open Frink on your computer to see why.';

const FRINKS_OWN: ReadonlySet<string> = new Set([NO_ANSWER, TOO_LONG, CUT_OFF]);
/** How a limit that ends a turn with an error starts, beside the notices a reply itself holds. */
const LIMIT_LINE = /^(you've hit your usage limit|claude usage limit reached)/;

const isLimitLine = (problem: string): boolean =>
  !problem.includes('\n') &&
  (isLimitNotice(problem) ||
    (problem.length <= MAX_LIMIT_TEXT_LENGTH && LIMIT_LINE.test(normalizeLimitText(problem))));

/** Why a sub-agent did not get to the end, as far as the phone is told. */
export const problemForPhone = (problem: string): string =>
  FRINKS_OWN.has(problem) || isLimitLine(problem) ? problem : RESPONSE_FAILED;
