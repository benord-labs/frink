import { friendlyMcpName } from '../mcp-tool-name';

const ASKS = 'Agent wants to use ';

/** One stretch of a question. `as` says how the desktop draws it, and `title` is its tooltip. */
export type QuestionPart = {
  text: string;
  as?: 'strong' | 'project' | 'server';
  title?: string;
};

/** What a connected tool is asked for with, such as "Agent wants to use Create Issue (Linear)". */
export function mcpQuestion(
  fullName: string,
  titleOf: (server: string) => string | null,
): QuestionPart[] {
  const { tool, server } = friendlyMcpName(fullName);
  const asked: QuestionPart[] = [{ text: ASKS }, { text: tool, as: 'strong' }];
  if (!server) return asked;
  return [...asked, { text: ` (${titleOf(server) ?? server})`, as: 'server', title: server }];
}

/** The tool a question from `mcpQuestion` names, e.g. "Create Issue"; null for any other question. */
export function toolOfMcpQuestion(question: string): string | null {
  if (!question.startsWith(ASKS)) return null;
  return question.slice(ASKS.length).replace(/ \([^()]*\)$/, '');
}
