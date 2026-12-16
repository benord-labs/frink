import { describe, expect, it } from 'vitest';
import { artifactToolResult } from './tool-result';

describe('artifactToolResult', () => {
  const payload = { artifactId: 'a1', path: '/tmp/a1.view.jpg', width: 1280 };

  it('returns the payload as the first text block and as structuredContent', () => {
    expect(artifactToolResult(payload)).toEqual({
      content: [{ type: 'text', text: JSON.stringify(payload) }],
      structuredContent: payload,
      isError: false,
    });
  });

  it('puts images after the text and leaves structuredContent off so they reach the model', () => {
    const result = artifactToolResult(payload, [
      { bytes: Buffer.from('jpeg-bytes'), mimeType: 'image/jpeg' },
      { bytes: Buffer.from('png-bytes'), mimeType: 'image/png' },
    ]);
    expect(result.content).toEqual([
      { type: 'text', text: JSON.stringify(payload) },
      { type: 'image', data: Buffer.from('jpeg-bytes').toString('base64'), mimeType: 'image/jpeg' },
      { type: 'image', data: Buffer.from('png-bytes').toString('base64'), mimeType: 'image/png' },
    ]);
    expect(result).not.toHaveProperty('structuredContent');
    expect(result.isError).toBe(false);
  });
});
