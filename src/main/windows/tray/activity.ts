import { basename } from 'node:path';
import { z } from 'zod';
import { isFrinkOwnedMcpTool, parseMcpToolFullName } from '../../../shared/lib/mcp-tool-name';
import { findApp } from '../../lib/apps/installed';

/** The newest part of a reply, as far as the status line reads it; anything else is "Working". */
export const streamPartSchema = z.object({
  type: z.string(),
  input: z
    .object({
      file_path: z.string(),
      notebook_path: z.string(),
      path: z.string(),
      action: z.string(),
    })
    .partial()
    .optional()
    .catch(undefined),
});

type StreamPart = z.infer<typeof streamPartSchema>;

const FILE_TOOLS = new Map<string, [withFile: string, withoutFile: string]>([
  ['Edit', ['Editing', 'Editing files']],
  ['MultiEdit', ['Editing', 'Editing files']],
  ['Write', ['Writing', 'Writing files']],
  ['NotebookEdit', ['Editing', 'Editing a notebook']],
  ['Read', ['Reading', 'Reading files']],
]);

const TOOLS = new Map<string, string>([
  ['Bash', 'Running a command'],
  ['Grep', 'Searching the code'],
  ['Glob', 'Searching the code'],
  ['LS', 'Looking through folders'],
  ['WebFetch', 'Reading a web page'],
  ['WebSearch', 'Searching the web'],
  ['Task', 'Running a helper agent'],
  ['Agent', 'Running a helper agent'],
  ['TodoWrite', 'Planning the work'],
]);

const READING = 'Reading the page';
const OPENING = 'Opening the page';

/** Tools of Frink's browser; `browser_act` goes by its action. */
const BROWSER_TOOLS = new Map<string, string>([
  ['browser_open', OPENING],
  ['browser_navigate', OPENING],
  ['browser_status', 'Opening the browser'],
  ['browser_pages', 'Looking through its pages'],
  ['browser_snapshot', READING],
  ['browser_screenshot', 'Taking a picture'],
  ['browser_act', 'Using the page'],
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

/** The server name of an added app's tools holds the app's id. */
const APP_SERVER = /^app_(.+)$/;

/** A tool of Frink's browser or of an added app; null for any other server's. */
function describeMcpTool(tool: string, action = ''): string | null {
  const parsed = parseMcpToolFullName(tool);
  if (!parsed) return null;
  const appId = APP_SERVER.exec(parsed.serverName)?.[1];
  const app = appId && findApp(appId);
  if (app) return `Checking ${app.name}`;
  if (!isFrinkOwnedMcpTool(tool)) return null;
  const isAct = parsed.toolName === 'browser_act';
  return (isAct && BROWSER_ACTIONS.get(action)) || (BROWSER_TOOLS.get(parsed.toolName) ?? null);
}

/** What an agent is doing right now, in plain words, from the newest part of its reply; null when
 * the part has no plain words for it. */
export function knownActivity(part: StreamPart | undefined): string | null {
  if (part?.type === 'reasoning') return 'Thinking';
  if (part?.type === 'text') return 'Writing a reply';
  if (!part?.type.startsWith('tool-')) return null;
  const tool = part.type.slice('tool-'.length);
  const fileTool = FILE_TOOLS.get(tool);
  if (fileTool) {
    const path = part.input?.file_path ?? part.input?.notebook_path ?? part.input?.path;
    return path ? `${fileTool[0]} ${basename(path)}` : fileTool[1];
  }
  return describeMcpTool(tool, part.input?.action) ?? TOOLS.get(tool) ?? null;
}

/** The same, with something to say for any part. */
export function describeActivity(part: StreamPart | undefined): string {
  const isOther = part?.type.startsWith('tool-mcp__');
  return knownActivity(part) ?? (isOther ? 'Using a connected tool' : 'Working');
}
