/** The in-app browser's tools on Frink's own MCP server. */
export const BROWSER_TOOL_NAMES = [
  'browser_status',
  'browser_open',
  'browser_navigate',
  'browser_snapshot',
  'browser_act',
  'browser_screenshot',
  'browser_evaluate',
  'browser_emulate',
  'browser_pages',
  'browser_console',
  'browser_proof',
  'browser_sheet',
] as const;

export type BrowserToolName = (typeof BROWSER_TOOL_NAMES)[number];
