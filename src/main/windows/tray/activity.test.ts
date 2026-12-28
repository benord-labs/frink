import { beforeEach, describe, expect, it } from 'vitest';
import { TestHost } from '../../lib/bot/test-host';
import { describeActivity, streamPartSchema } from './activity';

describe('describeActivity', () => {
  beforeEach(() => new TestHost().addApp());

  it.each([
    [{ type: 'tool-Bash', input: { command: 'bun test' } }, 'Running a command'],
    [{ type: 'tool-Edit', input: { file_path: '/repo/src/checkout.ts' } }, 'Editing checkout.ts'],
    [{ type: 'tool-Edit', input: {} }, 'Editing files'],
    [{ type: 'tool-Edit', input: 'not an object' }, 'Editing files'],
    [{ type: 'tool-Read', input: { file_path: 'README.md' } }, 'Reading README.md'],
    [{ type: 'tool-NotebookEdit', input: { notebook_path: '/a/b.ipynb' } }, 'Editing b.ipynb'],
    [{ type: 'tool-Grep', input: { pattern: 'x' } }, 'Searching the code'],
    [{ type: 'tool-WebSearch' }, 'Searching the web'],
    [{ type: 'tool-Task' }, 'Running a helper agent'],
    [{ type: 'tool-mcp__linear__create_issue' }, 'Using a connected tool'],
    [{ type: 'tool-mcp__frink__browser_open' }, 'Opening the page'],
    [{ type: 'tool-mcp__frink__browser_act', input: { action: 'type' } }, 'Filling in the form'],
    [{ type: 'tool-mcp__frink__browser_act', input: { action: 'upload' } }, 'Adding the photo'],
    [{ type: 'tool-mcp__frink__browser_act' }, 'Using the page'],
    [{ type: 'tool-mcp__other__browser_open' }, 'Using a connected tool'],
    [{ type: 'tool-mcp__app_stockroom__get_phone' }, 'Checking Stockroom'],
    [{ type: 'tool-mcp__app_gone__get_phone' }, 'Using a connected tool'],
    [{ type: 'tool-codex_unknown_item' }, 'Working'],
    [{ type: 'reasoning' }, 'Thinking'],
    [{ type: 'text', text: 'Done' }, 'Writing a reply'],
    [undefined, 'Working'],
    ['not a part', 'Working'],
  ])('describes %j as %s', (part, expected) => {
    expect(describeActivity(streamPartSchema.safeParse(part).data)).toBe(expected);
  });
});
