import type { UIMessage } from 'ai';
import type { ParsedMention } from '../../../../../shared/lib/mentions/parse-mention';

export { buildTurnHistory } from '../../../../../shared/lib/turn-history';

/**
 * Extract text content from a UIMessage
 */
export function extractText(message: UIMessage | undefined): string {
  if (!message) return '';

  const parts = message.parts || [];
  const textParts = parts
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text);

  return textParts.join('\n');
}

/** Image payload for building message parts (base64 + MIME type) */
export type ExtractedImage = {
  data: string;
  mimeType: string;
  filename?: string;
};

/** An image part ready for the userMessage — inline base64 */
export type ResolvedImagePart = {
  mimeType: string;
  data: string;
};

/**
 * Extract base64 images from a UIMessage.
 * Handles both SDK-style parts (type 'file' with mimeType + data) and UI-style
 * parts (type 'data-image' with data.base64Data + data.mediaType) so images
 * are sent to the agent and persisted to Neon.
 */
export function extractImages(message: UIMessage | undefined): ExtractedImage[] {
  if (!message) return [];

  const parts = message.parts || [];
  const images: ExtractedImage[] = [];

  for (const part of parts) {
    if (part.type === 'file' && 'mimeType' in part && 'data' in part) {
      const mimeType = part.mimeType as string;
      const data = part.data as string;
      if (mimeType?.startsWith('image/') && data) {
        images.push({ data, mimeType });
      }
    } else if (part.type === 'data-image' && part.data && typeof part.data === 'object') {
      const d = part.data as { base64Data?: string; mediaType?: string; filename?: string };
      const data = d.base64Data;
      const mimeType = d.mediaType || 'image/png';
      if (data && mimeType.startsWith('image/')) {
        images.push({ data, mimeType, filename: d.filename });
      }
    }
  }

  return images;
}

/** The part as the chat draws it: an image sent from the phone is saved as a `file` part. */
export function toDisplayPart(part: UIMessage['parts'][number]): UIMessage['parts'][number] {
  if (part.type !== 'file') return part;
  const [image] = extractImages({ id: '', role: 'user', parts: [part] });
  if (!image) return part;
  return { type: 'data-image', data: { base64Data: image.data, mediaType: image.mimeType } };
}

/** Display src for a persisted `data-image` part: its `url` is a session-scoped `blob:` URL (dead
 * after reload, empty for task dispatches), so the always-persisted inline base64 wins. */
export function dataImageSrc(
  data: { url?: string; base64Data?: string; mediaType?: string } | undefined,
): string {
  if (data?.base64Data) return `data:${data.mediaType || 'image/png'};base64,${data.base64Data}`;
  return data?.url || '';
}

type ImagePartData = { filename?: string; url?: string; base64Data?: string; mediaType?: string };

/** A message's images apart from the pictures of its picked page parts, which their chips show,
 * keyed by file name. */
export function splitPagePictures<T extends { data?: ImagePartData }>(
  imageParts: T[],
  mentions: ParsedMention[],
) {
  const names = new Set(mentions.flatMap((mention) => (mention.picture ? [mention.picture] : [])));
  const pictures = new Map<string, string>();
  const images = imageParts.filter(({ data }) => {
    if (!data?.filename || !names.has(data.filename)) return true;
    pictures.set(data.filename, dataImageSrc(data));
    return false;
  });
  return { images, pictures };
}
