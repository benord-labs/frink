const SENTENCES = /(?<=[.!?])\s+|\n+/;

/** A long question, cut before the sentence that asks: that one mostly comes near the end, and has to
 * be readable before an answer is pressed. Null when the question is shown whole. */
export function foldQuestion(
  question: string,
  longChars: number,
): { start: string; end: string } | null {
  if (question.trim().length <= longChars) return null;
  const sentences = question.trim().split(SENTENCES);
  const asks = sentences.map((sentence) => sentence.endsWith('?')).lastIndexOf(true);
  const from = asks === -1 ? sentences.length - 1 : asks;
  if (from === 0) return null;
  return { start: sentences.slice(0, from).join(' '), end: sentences.slice(from).join(' ') };
}
