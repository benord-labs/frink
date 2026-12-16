import { describe, expect, it } from 'vitest';
import { BROWSER_TOOL_NAMES } from '../../../../../shared/lib/browser/tool-names';
import type { MessagePart } from '../../stores/message-store';
import { BROWSER_TOOL_ENTRIES } from './index';

function row(
  tool: string,
  state: string,
  input: MessagePart['input'],
  errorText?: string,
  output?: MessagePart['output'],
) {
  const entry = BROWSER_TOOL_ENTRIES[`tool-${tool}`];
  const part: MessagePart = { type: `tool-${tool}`, state, input, errorText, output };
  return { title: entry?.title(part), subtitle: entry?.subtitle?.(part) };
}

const result = (text: string) => [{ type: 'text', text }];

describe('BROWSER_TOOL_ENTRIES', () => {
  it('has a row for every browser tool the server lists', () => {
    expect(Object.keys(BROWSER_TOOL_ENTRIES).sort()).toEqual(
      BROWSER_TOOL_NAMES.map((name) => `tool-${name}`).sort(),
    );
  });

  it('reads as one verb in three tenses as the call streams in, runs and finishes', () => {
    const input = { action: 'click', selector: 'button.save' };
    expect(row('browser_act', 'input-streaming', input)).toEqual({ title: 'Click', subtitle: '' });
    expect(row('browser_act', 'input-available', input)).toEqual({
      title: 'Clicking',
      subtitle: 'button.save',
    });
    expect(row('browser_act', 'output-available', input).title).toBe('Clicked');
  });

  it('names the page by host and path, and what was typed', () => {
    const url = { url: 'http://localhost:5173/settings?tab=1' };
    expect(row('browser_navigate', 'output-available', url)).toEqual({
      title: 'Went to',
      subtitle: 'localhost:5173/settings',
    });
    expect(row('browser_navigate', 'output-available', { action: 'back' }).title).toBe('Went back');
    expect(row('browser_open', 'input-available', { devServer: 3000 }).subtitle).toBe(
      'dev server 3000',
    );
    expect(row('browser_act', 'output-available', { action: 'type', text: 'hello' })).toEqual({
      title: 'Typed',
      subtitle: '"hello"',
    });
  });

  it("names a ref'd element by the role and name its result gives, never by the bare ref", () => {
    const input = { action: 'click', ref: 'e2' };
    const wrapped = `<page-content origin="http://localhost:3000">\n✓ clicked e2 button "Add"\n+ - text "Added"`;
    expect(row('browser_act', 'input-available', input)).toEqual({
      title: 'Clicking',
      subtitle: '',
    });
    // Claude's result reaches the store as serialized content blocks, kept as the part's output.
    const claude: MessagePart['output'] = JSON.parse(JSON.stringify(result(wrapped)));
    for (const output of [claude, { content: result(wrapped) }]) {
      expect(row('browser_act', 'output-available', input, undefined, output).subtitle).toBe(
        'button "Add"',
      );
    }
    const unnamed = { content: result('✓ typed "hi" into e12 textbox') };
    expect(
      row('browser_act', 'output-available', { action: 'type', ref: 'e12', text: 'hi' }).subtitle,
    ).toBe('"hi"');
    expect(
      row('browser_act', 'output-available', { ...input, ref: 'e12' }, undefined, unnamed),
    ).toEqual({ title: 'Clicked', subtitle: 'textbox' });
    const long = { content: result(`✓ clicked e2 link "${'x'.repeat(80)}"`) };
    expect(row('browser_act', 'output-available', input, undefined, long).subtitle).toHaveLength(
      48,
    );
    const other = { content: result('✓ clicked e21 button "Add"') };
    expect(row('browser_act', 'output-available', input, undefined, other).subtitle).toBe('');
  });

  it('shows why a call failed, since the row has no error colour of its own', () => {
    expect(
      row('browser_open', 'output-error', { url: 'https://github.com' }, 'This site needs your OK'),
    ).toEqual({ title: "Couldn't open", subtitle: 'This site needs your OK' });
  });
});
