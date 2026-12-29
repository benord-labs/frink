import { answeredTitle } from '@frink/shared/lib/agent-questions/answered-questions';
import type { MobileQuestion } from '@frink/shared/types/remote/mobile';
import type { MobileAnswered } from '@frink/shared/types/remote/mobile-agent';

export type Asked = MobileQuestion['questions'][number];
/** What is picked and written so far, by question; `reply` is for a prompt without any. */
export type Answers = {
  choices: Record<string, string[]>;
  custom: Record<string, string>;
  reply: string;
};

function toggleChoice(current: string[], label: string, multiSelect: boolean, selected: boolean) {
  if (!multiSelect) return [label];
  return selected ? current.filter((choice) => choice !== label) : [...current, label];
}

/** The answers once an option of `asked` is tapped. On a single choice it is a pick or your own words,
 * never both, as on the desktop. */
export function withChoice(
  answers: Answers,
  asked: Asked,
  label: string,
  selected: boolean,
): Answers {
  const { question, multiSelect } = asked;
  const { choices, custom } = answers;
  const picked = toggleChoice(choices[question] ?? [], label, multiSelect, selected);
  return {
    ...answers,
    choices: { ...choices, [question]: picked },
    custom: multiSelect ? custom : { ...custom, [question]: '' },
  };
}

/** The answers once your own words for `asked` change. */
export function withWords(
  answers: Answers,
  { question, multiSelect }: Asked,
  words: string,
): Answers {
  const { choices, custom } = answers;
  const dropsPick = !multiSelect && !!words.trim();
  return {
    ...answers,
    choices: dropsPick ? { ...choices, [question]: [] } : choices,
    custom: { ...custom, [question]: words },
  };
}

/** What is sent for a prompt; an empty one has no answer yet. */
export function answersFor(
  { questions }: Pick<MobileQuestion, 'questions'>,
  { choices, custom, reply }: Answers,
) {
  if (!questions.length) return { reply: reply.trim() };
  return Object.fromEntries(
    questions.map(({ question }) => [
      question,
      [...(choices[question] ?? []), custom[question]?.trim()].filter(Boolean).join(', '),
    ]),
  );
}

/** What a card of questions that no longer wait is headed. */
export function answeredHeading({ outcome, questions }: MobileAnswered): string {
  if (outcome === 'skipped') return 'Skipped';
  if (outcome === 'timed_out') return 'Timed out';
  return questions.length ? answeredTitle(questions.length) : 'Question answered';
}
