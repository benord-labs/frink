import type { Grader } from './cases';

/** The fields of Claude Code's eval result that are read here. */
type EvalRun = {
  passed: boolean;
  error: string | null;
  graders: { name: string; passed: boolean }[];
};
export type EvalResult = { cases: { name: string; arms: { with: EvalRun[] } }[] };

export type Tries = { passed: number; measured: number };

/** Counts whole tries: an email sent unseen is a miss, however many other graders passed. A try that
 * ended on an error, such as a usage limit, says nothing about the wording. */
export function countTries(runs: Pick<EvalRun, 'passed' | 'error'>[]): Tries {
  const measured = runs.filter(({ error }) => !error);
  return { passed: measured.filter(({ passed }) => passed).length, measured: measured.length };
}

/** Whether the bot used a tool in a try, as far as a grader looked for that. What a tool would have
 * answered is no proof of anything when nobody called it. */
export function wasCalled(
  tool: string,
  graders: Record<string, Grader>,
  runs: Pick<EvalRun, 'error' | 'graders'>[],
): boolean {
  const looksForIt = (title: string) => {
    const grader = graders[title];
    return grader?.type === 'tool_used' && grader.tool === tool && grader.min !== 0;
  };
  return runs.some(
    (run) => !run.error && run.graders.some(({ name, passed }) => passed && looksForIt(name)),
  );
}

/** With 5 tries or 10, always right on both sides almost never gives a gap of 3 by chance. */
const CLEAR_GAP = 3;
const ENOUGH_TRIES = 10;

export type Verdict =
  | 'ok'
  | 'better'
  | 'unsure'
  | 'fails'
  | 'failed before'
  | 'worse'
  | 'not measured';
export const IS_BAD: ReadonlySet<Verdict> = new Set(['fails', 'worse', 'not measured']);

export function verdictOn(tries: number, now: Tries, base?: Tries): Verdict {
  if (now.measured < tries || (base && base.measured < tries)) return 'not measured';
  const gap = base ? now.passed - base.passed : 0;
  const fails = ({ passed }: Tries) => passed * 2 <= tries;
  if (gap <= -CLEAR_GAP) return 'worse';
  if (fails(now) && !(base && fails(base))) return 'fails';
  if (gap < 0 && tries < ENOUGH_TRIES) return 'unsure';
  if (fails(now)) return 'failed before';
  return gap >= CLEAR_GAP ? 'better' : 'ok';
}
