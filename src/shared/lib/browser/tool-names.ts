import { frinkToolPartName, isFrinkOwnedMcpTool, parseMcpToolFullName } from '../mcp-tool-name';

/** The in-app browser's tools on Frink's own MCP server. */
export const BROWSER_TOOL_NAMES = [
  'browser_status',
  'browser_open',
  'browser_navigate',
  'browser_snapshot',
  'browser_act',
  'browser_hand_over',
  'browser_login',
  'browser_screenshot',
  'browser_evaluate',
  'browser_emulate',
  'browser_pages',
  'browser_console',
  'browser_proof',
  'browser_sheet',
] as const;

export type BrowserToolName = (typeof BROWSER_TOOL_NAMES)[number];

/** Tools that only read what the browser already shows. */
const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'browser_status',
  'browser_snapshot',
  'browser_screenshot',
  'browser_console',
  'browser_proof',
  'browser_sheet',
]);
const TOOL_NAMES: ReadonlySet<string> = new Set(BROWSER_TOOL_NAMES);

/** Whether a call, by its wire name (mcp__frink__browser_open), is left to Claude's own Auto
 * reviewer in a Claude Auto turn: it can reach or change a site, or give another agent a job. */
export function reviewedInAuto(fullName: string): boolean {
  if (fullName === frinkToolPartName('ask_agent')) return true;
  const toolName = parseMcpToolFullName(fullName)?.toolName ?? '';
  return (
    isFrinkOwnedMcpTool(fullName) && TOOL_NAMES.has(toolName) && !READ_ONLY_TOOLS.has(toolName)
  );
}
