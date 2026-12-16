export type McpImageMimeType = 'image/jpeg' | 'image/png';

// `text?: undefined` lets readers take `block.text` from any block without narrowing first.
export type McpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: McpImageMimeType; text?: undefined };

export type McpToolResult = {
  content: McpContentBlock[];
  structuredContent?: Record<string, unknown>;
  isError: boolean;
};

export function toolResult(text: string, isError = false): McpToolResult {
  return {
    content: [{ type: 'text' as const, text }],
    isError,
  };
}

/** JSON text block first, so a byte cap cuts the images, never the paths and ids the agent needs. */
export function artifactToolResult(
  payload: Record<string, unknown>,
  images: ReadonlyArray<{ bytes: Buffer; mimeType: McpImageMimeType }> = [],
): McpToolResult {
  const content: McpContentBlock[] = [{ type: 'text', text: JSON.stringify(payload) }];
  for (const image of images) {
    content.push({ type: 'image', data: image.bytes.toString('base64'), mimeType: image.mimeType });
  }
  // Codex replaces `content` with `structuredContent` when both are present, dropping the images.
  if (images.length > 0) return { content, isError: false };
  return { content, structuredContent: payload, isError: false };
}
