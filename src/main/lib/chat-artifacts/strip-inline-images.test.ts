import { describe, expect, it } from 'vitest';
import type { UIMessageChunk } from '../claude/types';
import {
  MAX_CHECKED_DEPTH,
  MAX_CHECKED_NODES,
  stripInlineImageData,
  UNCHECKED_PART,
} from './strip-inline-images';

type ToolOutput = Extract<UIMessageChunk, { type: 'tool-output-available' }>['output'];

const IMAGE = { type: 'image', data: 'BASE64', mimeType: 'image/png' };

/** `value` wrapped in `levels` nested objects. */
function nested(levels: number, value: ToolOutput): ToolOutput {
  let out = value;
  for (let level = 0; level < levels; level += 1) out = { next: out };
  return out;
}

function savedText(chunk: UIMessageChunk): string {
  return JSON.stringify(stripInlineImageData(chunk));
}

const output = (value: ToolOutput): UIMessageChunk => ({
  type: 'tool-output-available',
  toolCallId: 't1',
  output: value,
});

describe('stripInlineImageData', () => {
  it('replaces an MCP image block and keeps the text beside it', () => {
    const chunk = output({
      content: [
        { type: 'text', text: '{"path":"/a.jpg"}' },
        { type: 'image', data: 'BASE64', mimeType: 'image/jpeg' },
      ],
      isError: false,
    });
    expect(stripInlineImageData(chunk)).toEqual(
      output({
        content: [
          { type: 'text', text: '{"path":"/a.jpg"}' },
          { type: 'image', mimeType: 'image/jpeg', omitted: true },
        ],
        isError: false,
      }),
    );
  });

  it('replaces an Anthropic image block carried as a bare tool_result array', () => {
    const chunk = output([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'BASE64' } },
    ]);
    expect(stripInlineImageData(chunk)).toEqual(
      output([{ type: 'image', mimeType: 'image/png', omitted: true }]),
    );
  });

  it('replaces an image file that Claude read', () => {
    const chunk = output({
      type: 'image',
      file: { base64: 'BASE64', type: 'image/png', originalSize: 9 },
    });
    expect(stripInlineImageData(chunk)).toEqual(
      output({ type: 'image', mimeType: 'image/png', omitted: true }),
    );
  });

  it('returns the very same chunk when there is no image to strip', () => {
    const textOnly = output({ content: [{ type: 'text', text: 'done' }] });
    expect(stripInlineImageData(textOnly)).toBe(textOnly);
    const notOutput: UIMessageChunk = { type: 'text-delta', id: 'x', delta: 'hi' };
    expect(stripInlineImageData(notOutput)).toBe(notOutput);
  });

  it('strips an image however many blocks come before it and however deep it sits', () => {
    const text = Array.from({ length: 200 }, (_, index) => ({ type: 'text', text: `${index}` }));
    expect(savedText(output({ content: [...text, IMAGE] }))).not.toContain('BASE64');
    expect(savedText(output(nested(12, { content: [IMAGE] })))).not.toContain('BASE64');
  });

  it('drops, and says so, what lies past the walk limits instead of saving it unchecked', () => {
    const many = Array.from({ length: MAX_CHECKED_NODES }, () => ({ type: 'text', text: '' }));
    const wide = savedText(output({ content: [...many, IMAGE] }));
    expect(wide).not.toContain('BASE64');
    expect(wide).toContain(UNCHECKED_PART);
    const deep = savedText(output(nested(MAX_CHECKED_DEPTH + 5, [IMAGE])));
    expect(deep).not.toContain('BASE64');
    expect(deep).toContain(UNCHECKED_PART);
  });

  it('never mutates the chunk it was given', () => {
    const block = { type: 'image', data: 'BASE64', mimeType: 'image/png' };
    const chunk = output({ content: [block] });
    stripInlineImageData(chunk);
    expect(block.data).toBe('BASE64');
  });
});
