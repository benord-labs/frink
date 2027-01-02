import { FRINK_OWNED_MCP_SERVERS, formatMcpToolName, parseMcpToolFullName } from '../mcp-tool-name';

const READING = 'Reading the page';
const OPENING = 'Opening the page';
const NOTING = 'Making a note';

/** Tools of Frink's browser, which goes by its action for `browser_act`, of sub-agents and of the bot. */
const TOOLS = new Map<string, string>([
  ['browser_open', OPENING],
  ['browser_navigate', OPENING],
  ['browser_status', 'Opening the browser'],
  ['browser_pages', 'Looking through its pages'],
  ['browser_snapshot', READING],
  ['browser_screenshot', 'Taking a picture'],
  ['browser_act', 'Using the page'],
  ['browser_login', 'Signing in'],
  ['browser_hand_over', 'Waiting for you'],
  ['list_agents', 'Seeing who can help'],
  ['ask_agent', 'Getting some help'],
  ['check_agent', 'Checking on the helper'],
  ['stop_agent', 'Stopping the helper'],
  ['show_pictures', 'Getting the picture'],
  ['list_chats', 'Looking at your other chats'],
  ['change_look', 'Getting changed'],
  ['sleep', 'Getting sleepy'],
  ['remember', NOTING],
  ['forget', NOTING],
  ['set_app', NOTING],
  ['schedule', 'Planning it'],
  ['unschedule', 'Changing the plan'],
  ['skip', 'Changing the plan'],
  ['tasks', 'Checking the plan'],
  ['stop', 'Stopping it'],
  ['answer', 'Passing it on'],
  ['bot_ask', 'Asking you'],
  ['bot_finish', 'Finishing up'],
]);

const BROWSER_ACTIONS = new Map<string, string>([
  ['click', 'Pressing a button'],
  ['dblclick', 'Pressing a button'],
  ['press', 'Pressing a key'],
  ['type', 'Filling in the form'],
  ['select', 'Filling in the form'],
  ['upload', 'Adding the photo'],
  ['drag', 'Moving things around'],
  ['hover', READING],
  ['scroll', READING],
  ['wait_for', 'Waiting for the page'],
]);

/** What one of Frink's own tools is doing, in plain words; null for any other tool. */
export function frinkToolWords(fullName: string, action = ''): string | null {
  const parsed = parseMcpToolFullName(fullName);
  if (!parsed || !FRINK_OWNED_MCP_SERVERS.has(parsed.serverName)) return null;
  const isAct = parsed.toolName === 'browser_act';
  return (isAct && BROWSER_ACTIONS.get(action)) || (TOOLS.get(parsed.toolName) ?? null);
}

/** A plugin's server is `plugin_<plugin>_<server>`, and the plugin is the name people know. */
const PLUGIN_SERVER = /^plugin_([^_]+)_/;

/** The app or service behind a connected server, as people know it. */
export function connectedName(serverName: string): string {
  const name = PLUGIN_SERVER.exec(serverName)?.[1] ?? serverName;
  return formatMcpToolName(name.replace(/^(app|claude_ai)_/, ''));
}

/** The same for any connected tool, which goes by the name of its app or service. */
export function connectedToolWords(fullName: string, action = ''): string | null {
  const parsed = parseMcpToolFullName(fullName);
  if (!parsed) return null;
  if (FRINK_OWNED_MCP_SERVERS.has(parsed.serverName)) {
    return frinkToolWords(fullName, action) ?? 'Working on it';
  }
  return `Checking ${connectedName(parsed.serverName)}`;
}
