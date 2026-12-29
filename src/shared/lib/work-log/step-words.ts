import { connectedName, frinkToolWords } from '../frink-tool-words';
import { formatMcpToolName, parseMcpToolFullName } from '../mcp-tool-name';
import words from './step-words.json';

/** A step's words while it runs and once it is over. `what` stands after them where the file or page
 * it works on is not named. */
type StepWords = { running: string; done: string; what?: string };

/** The words of the steps the chat knows, by tool name. */
export const STEP_WORDS = words satisfies Record<string, StepWords>;

const BY_NAME = new Map<string, StepWords>(Object.entries(STEP_WORDS));

/** Bookkeeping steps with nothing to show, which therefore never break a run either. */
export const HIDDEN_STEPS: ReadonlySet<string> = new Set(['TaskOutput', 'ExitPlanMode']);

/** What a step does or did, from its tool's name alone: known steps in the chat's own words, any
 * other connected tool as "server · tool". */
export function stepWords(toolName: string, isOver: boolean): string {
  const frink = frinkToolWords(toolName);
  if (frink) return frink;
  const mcp = parseMcpToolFullName(toolName);
  const known = BY_NAME.get(mcp?.toolName ?? toolName);
  if (known) return [isOver ? known.done : known.running, known.what].filter(Boolean).join(' ');
  if (mcp) return `${connectedName(mcp.serverName)} · ${formatMcpToolName(mcp.toolName)}`;
  return toolName;
}
