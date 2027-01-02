import { Globe } from 'lucide-react';
import { z } from 'zod';
import type { BrowserToolName } from '../../../../../shared/lib/browser/tool-names';
import { TERMINAL_TOOL_PART_STATES } from '../../../../../shared/types/assistant-message';
import { pageCaption } from '../../../../../shared/lib/chat-artifacts/page-caption';
import type { MessagePart } from '../../stores/message-store';
import { getStringValue, type ToolMeta } from '../tool-registry-shared';

/** One verb in three tenses: about to run (input still arriving), running, done. */
type Tense = { base: string; doing: string; done: string };
type ToolInput = NonNullable<MessagePart['input']>;
type ToolOutput = MessagePart['output'];

const tense = (base: string, doing: string, done: string): Tense => ({ base, doing, done });

const MAX_DETAIL = 48;
const LIST_PAGES = tense('List pages', 'Listing pages', 'Listed pages');
const GO_TO = tense('Go to', 'Going to', 'Went to');
const devServerInput = z.union([z.string(), z.number()]);
const presetInput = z.string();
const customViewportInput = z.object({ width: z.number(), height: z.number() });
const textBlocks = z.array(z.object({ text: z.string().optional() }));
// Claude hands over the result's content blocks; Codex the whole MCP result.
const toolResultText = z.union([textBlocks, z.object({ content: textBlocks })]);
const ELEMENT_REF = /^e\d+$/;

const ACT_TENSES: ReadonlyMap<string, Tense> = new Map([
  ['click', tense('Click', 'Clicking', 'Clicked')],
  ['dblclick', tense('Double-click', 'Double-clicking', 'Double-clicked')],
  ['hover', tense('Hover', 'Hovering', 'Hovered')],
  ['type', tense('Type', 'Typing', 'Typed')],
  ['press', tense('Press', 'Pressing', 'Pressed')],
  ['select', tense('Choose', 'Choosing', 'Chose')],
  ['scroll', tense('Scroll', 'Scrolling', 'Scrolled')],
  ['drag', tense('Drag', 'Dragging', 'Dragged')],
  ['upload', tense('Upload', 'Uploading', 'Uploaded')],
  ['dialog', tense('Answer dialog', 'Answering dialog', 'Answered dialog')],
  ['wait_for', tense('Wait for page', 'Waiting for page', 'Waited for page')],
]);

const PAGES_TENSES: ReadonlyMap<string, Tense> = new Map([
  ['list', LIST_PAGES],
  ['new', tense('Open page', 'Opening page', 'Opened page')],
  ['select', tense('Switch page', 'Switching page', 'Switched page')],
  ['close', tense('Close page', 'Closing page', 'Closed page')],
]);

const NAVIGATE_TENSES: ReadonlyMap<string, Tense> = new Map([
  ['back', tense('Go back', 'Going back', 'Went back')],
  ['forward', tense('Go forward', 'Going forward', 'Went forward')],
  ['reload', tense('Reload', 'Reloading', 'Reloaded')],
  ['url', GO_TO],
]);

function truncate(text: string): string {
  return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL - 1)}…` : text;
}

function phrase(part: MessagePart, verb: Tense): string {
  if (part.state === 'input-streaming') return verb.base;
  if (part.state === 'output-error') return `Couldn't ${verb.base.toLowerCase()}`;
  return TERMINAL_TOOL_PART_STATES.has(part.state ?? '') ? verb.done : verb.doing;
}

/** The detail after the verb; a failure shows its reason instead, since the row has no error style. */
function detail(part: MessagePart, read: NonNullable<EntrySpec['detail']>): string {
  if (part.state === 'output-error') return part.errorText ?? '';
  if (part.state === 'input-streaming' || !part.input) return '';
  return truncate(read(part.input, part.output));
}

function urlDetail(input: ToolInput): string {
  const url = getStringValue(input, 'url');
  if (url) return pageCaption(url);
  const devServer = devServerInput.safeParse(input.devServer);
  return devServer.success ? `dev server ${devServer.data}` : '';
}

/** The role and name the result gives a ref'd element (`✓ clicked e2 button "Add"`); a bare ref
 * means nothing to the user, so nothing until the result is in. */
function refDetail(ref: string, output: ToolOutput): string {
  const result = toolResultText.safeParse(output);
  if (!ELEMENT_REF.test(ref) || !result.success) return '';
  const blocks = Array.isArray(result.data) ? result.data : result.data.content;
  const line = new RegExp(`^✓ .*?\\b${ref} ([A-Za-z]+)(?: ("(?:[^"\\\\]|\\\\.)*"))?`, 'm');
  for (const { text } of blocks) {
    const match = line.exec(text ?? '');
    if (match) return match[2] ? `${match[1]} ${match[2]}` : (match[1] ?? '');
  }
  return '';
}

function actDetail(input: ToolInput, output: ToolOutput): string {
  switch (input.action) {
    case 'type':
      return `"${getStringValue(input, 'text')}"`;
    case 'press':
      return getStringValue(input, 'key');
    case 'select':
      return Array.isArray(input.values) ? input.values.join(', ') : '';
    case 'wait_for':
      return getStringValue(input, 'text') || getStringValue(input, 'urlIncludes');
    default:
      return getStringValue(input, 'selector') || refDetail(getStringValue(input, 'ref'), output);
  }
}

function viewportDetail(viewport: ToolInput['viewport']): string {
  const preset = presetInput.safeParse(viewport);
  if (preset.success) return preset.data;
  const custom = customViewportInput.safeParse(viewport);
  return custom.success ? `${custom.data.width}×${custom.data.height}` : '';
}

function emulateDetail(input: ToolInput): string {
  const size = viewportDetail(input.viewport);
  return [size, getStringValue(input, 'colorScheme')].filter(Boolean).join(' · ');
}

type EntrySpec = {
  verb: (input: ToolInput) => Tense;
  detail?: (input: ToolInput, output: ToolOutput) => string;
};

const fixed = (verb: Tense) => () => verb;
const byKey =
  (table: ReadonlyMap<string, Tense>, key: string, fallback: Tense) => (input: ToolInput) =>
    table.get(getStringValue(input, key)) ?? fallback;

const BROWSER_TOOL_SPECS: Record<BrowserToolName, EntrySpec> = {
  browser_status: { verb: fixed(tense('Check browser', 'Checking browser', 'Checked browser')) },
  browser_open: { verb: fixed(tense('Open', 'Opening', 'Opened')), detail: urlDetail },
  browser_navigate: {
    verb: (input) => NAVIGATE_TENSES.get(getStringValue(input, 'action') || 'url') ?? GO_TO,
    detail: urlDetail,
  },
  browser_snapshot: { verb: fixed(tense('Read page', 'Reading page', 'Read page')) },
  browser_act: {
    verb: byKey(ACT_TENSES, 'action', tense('Use page', 'Using page', 'Used page')),
    detail: actDetail,
  },
  browser_login: { verb: fixed(tense('Sign in', 'Signing in', 'Tried to sign in')) },
  browser_hand_over: {
    verb: fixed(tense('Hand you the page', 'Waiting for you', 'Handed you the page')),
  },
  browser_screenshot: {
    verb: fixed(tense('Take screenshot', 'Taking screenshot', 'Took screenshot')),
    detail: (input) => (input.fullPage === true ? 'full page' : ''),
  },
  browser_evaluate: {
    verb: fixed(tense('Run script', 'Running script', 'Ran script')),
    detail: (input) => getStringValue(input, 'expression'),
  },
  browser_emulate: {
    verb: fixed(tense('Change screen', 'Changing screen', 'Changed screen')),
    detail: emulateDetail,
  },
  browser_pages: { verb: byKey(PAGES_TENSES, 'action', LIST_PAGES), detail: urlDetail },
  browser_console: { verb: fixed(tense('Read console', 'Reading console', 'Read console')) },
  browser_proof: {
    verb: (input) =>
      getStringValue(input, 'step') === 'baseline'
        ? tense('Take before shot', 'Taking before shot', 'Took before shot')
        : tense('Compare', 'Comparing', 'Compared before and after'),
  },
  browser_sheet: {
    verb: fixed(tense('Capture screen sizes', 'Capturing screen sizes', 'Captured screen sizes')),
  },
};

function toEntry(spec: EntrySpec): ToolMeta {
  return {
    icon: Globe,
    title: (part) => phrase(part, spec.verb(part.input ?? {})),
    subtitle: (part) => detail(part, spec.detail ?? (() => '')),
    variant: 'simple',
  };
}

/** Compact rows for the in-app browser tools, keyed by the short form the registry resolves. */
export const BROWSER_TOOL_ENTRIES: Record<string, ToolMeta> = Object.fromEntries(
  Object.entries(BROWSER_TOOL_SPECS).map(([name, spec]) => [`tool-${name}`, toEntry(spec)]),
);
