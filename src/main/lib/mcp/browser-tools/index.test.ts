import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BROWSER_TOOL_NAMES } from '../../../../shared/lib/browser/tool-names';
import {
  BROWSER_TOOLS,
  type BrowserToolContext,
  browserActInputSchema,
  dispatchBrowserToolCall,
} from '.';

const ctx: BrowserToolContext = { executionId: 'x1', chatId: 'c1', subChatId: 's1', mode: 'agent' };

function textOf(result: Awaited<ReturnType<typeof dispatchBrowserToolCall>>): string {
  const block = result?.content[0];
  return block?.type === 'text' ? block.text : '';
}

describe('BROWSER_TOOLS', () => {
  it('lists every browser tool once, in order, with a plain JSON object schema', () => {
    expect(BROWSER_TOOLS.map((tool) => tool.name)).toEqual([...BROWSER_TOOL_NAMES]);
    for (const tool of BROWSER_TOOLS) {
      expect(tool.inputSchema, tool.name).toMatchObject({ type: 'object' });
      expect(tool.inputSchema, tool.name).not.toHaveProperty('$schema');
    }
  });

  it('shows models one flat browser_act object, not a union', () => {
    const act = BROWSER_TOOLS.find((tool) => tool.name === 'browser_act');
    expect(act?.inputSchema).not.toHaveProperty('anyOf');
    expect(act?.inputSchema).toMatchObject({ required: ['action'] });
  });
});

/** The actions a flat browser_act field's description offers it to. */
function advertisedFor(description: string, actions: string[]): string[] {
  const only = /Only for ([^.]+)\./.exec(description)?.[1];
  if (only) return only.split(', ');
  const not = /Not for ([^.]+)\./.exec(description)?.[1]?.split(', ');
  if (not) return actions.filter((action) => !not.includes(action));
  const named = actions.filter((action) => new RegExp(`(?:^|\\s)${action}:`).test(description));
  return named.length ? named : actions;
}

describe('the flat browser_act schema', () => {
  it('describes each field as taken by exactly the actions the validated union accepts it on', () => {
    const act = BROWSER_TOOLS.find((tool) => tool.name === 'browser_act');
    const fields = z.record(z.string(), z.object({ description: z.string().optional() }));
    const properties = fields.parse(act?.inputSchema.properties);
    const options = browserActInputSchema.options;
    const actions = options.map((option) => option.shape.action.value);
    for (const [name, { description = '' }] of Object.entries(properties)) {
      if (name === 'action') continue;
      const takers = options
        .filter((option) => name in option.shape)
        .map((option) => option.shape.action.value);
      expect(advertisedFor(description, actions), name).toEqual(takers);
    }
  });
});

describe('browserActInputSchema', () => {
  it('accepts each action with its own fields', () => {
    const valid = [
      { action: 'click', ref: 'e5' },
      { action: 'hover', x: 10, y: 20 },
      { action: 'type', ref: 'e3', text: 'hi', clear: true },
      { action: 'press', key: 'Enter' },
      { action: 'select', selector: '#fruit', values: ['b'] },
      { action: 'scroll', deltaY: 400 },
      { action: 'drag', ref: 'e1', to: { x: 5, y: 5 } },
      { action: 'upload', ref: 'e9', paths: ['/tmp/a.png'] },
      { action: 'dialog', accept: true },
      { action: 'wait_for', text: 'Saved' },
    ];
    for (const input of valid)
      expect(browserActInputSchema.safeParse(input).success, input.action).toBe(true);
  });

  it('refuses missing, doubled or foreign targets and fields', () => {
    const invalid = [
      { action: 'click' },
      { action: 'click', ref: 'e1', selector: '#a' },
      { action: 'click', x: 10 },
      { action: 'select', x: 1, y: 2, values: ['a'] },
      { action: 'type', ref: 'e1', text: 'a', key: 'Enter' },
      { action: 'drag', ref: 'e1', to: {} },
      { action: 'wait_for' },
      { action: 'click', ref: 'button.save' },
    ];
    for (const input of invalid)
      expect(browserActInputSchema.safeParse(input).success, JSON.stringify(input)).toBe(false);
  });
});

describe('dispatchBrowserToolCall', () => {
  it('leaves tools it does not own to the rest of the server', () => {
    expect(dispatchBrowserToolCall('frink_flows_list', {}, ctx)).toBeNull();
  });

  it('validates arguments before anything runs', async () => {
    const result = await dispatchBrowserToolCall(
      'browser_navigate',
      { url: 'a.com', action: 'back' },
      ctx,
    );
    expect(result?.isError).toBe(true);
    expect(textOf(result)).toMatch(/^Invalid arguments:/);
  });

  it('refuses without a live chat turn', async () => {
    const result = await dispatchBrowserToolCall('browser_status', {}, null);
    expect(result?.isError).toBe(true);
    expect(textOf(result)).toMatch(/live chat turn/);
  });
});
