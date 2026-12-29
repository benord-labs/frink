import { z } from 'zod';
import {
  answeredEntries,
  QUESTION_TIMED_OUT_RESULT,
  QUESTIONS_SKIPPED_MESSAGE,
  readAnsweredQuestions,
} from '../../../../../shared/lib/agent-questions/answered-questions';
import type { MobileAnswered } from '../../../../../shared/types/remote/mobile-agent';
import { text } from '../context';

const Asked = z.object({
  questions: z.array(z.object({ question: z.string(), header: z.string() })),
});
const Given = z.object({ answers: z.record(z.string(), z.string()) });
const AnswerMetadata = z.object({ answeredQuestions: z.unknown() });

const UNANSWERED = new Map<string, MobileAnswered['outcome']>([
  [QUESTIONS_SKIPPED_MESSAGE, 'skipped'],
  [QUESTION_TIMED_OUT_RESULT, 'timed_out'],
]);

/** What is read of a saved question step; each field is checked where it is read. */
type QuestionStep = {
  state?: unknown;
  input?: unknown;
  output?: unknown;
  result?: unknown;
  error?: unknown;
  errorText?: unknown;
};

/** What a step asked and how that ended. None while it waits, once it closed any other way, and for
 * a step that is no question. */
export function answeredOfStep(toolName: string, part: QuestionStep): MobileAnswered | undefined {
  if (toolName !== 'AskUserQuestion') return undefined;
  const questions = Asked.safeParse(part.input).data?.questions ?? [];
  const closed = part.output ?? part.result;
  const reason = text(part.errorText) || text(part.error) || text(closed);
  const unanswered = UNANSWERED.get(reason);
  if (unanswered)
    return {
      outcome: unanswered,
      questions: questions.map(({ header }) => ({ label: header, answer: '' })),
    };
  const answers = part.state === 'output-error' ? null : Given.safeParse(closed).data?.answers;
  return answers
    ? { outcome: 'answered', questions: answeredEntries(questions, answers) }
    : undefined;
}

/** The questions a user's message answers, when it is the reply to parked ones. */
export function answeredByMessage(message: { metadata?: unknown }): MobileAnswered | undefined {
  const saved = AnswerMetadata.safeParse(message.metadata).data?.answeredQuestions;
  const questions = readAnsweredQuestions(saved);
  return questions ? { outcome: 'answered', questions } : undefined;
}
