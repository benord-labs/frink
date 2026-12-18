import { isAttachedFilePath } from '../../../shared/lib/mentions/parse-mention';

/**
 * Builds the "Using X, Y" summary string for attachment-only messages
 * (no typed text, but has images and/or text mentions).
 * Shared by isolated-message-group and agent-user-message-bubble.
 */
type Mention = { type: string; path?: string };

/** One kind of attachment: how many, and its name for one and for several. */
type Kind = [count: number, one: string, several: string];

function isFile(mention: Mention): boolean {
  return mention.type === 'pasted' && isAttachedFilePath(mention.path ?? '');
}

export function formatAttachmentSummaryLabel(
  imageCount: number,
  textMentions: ReadonlyArray<Mention>,
): string {
  const count = (test: (mention: Mention) => boolean) => textMentions.filter(test).length;
  const kinds: Kind[] = [
    [imageCount, 'image', 'images'],
    [count(isFile), 'file', 'files'],
    [
      count((m) => m.type === 'quote' || (m.type === 'pasted' && !isFile(m))),
      'selected text',
      'text selections',
    ],
    // 'diff' (diff-viewer gesture) and 'code' (editor-selection gesture) are both a code
    // selection to the user, so they share one counter and pluralise together.
    [count((m) => m.type === 'diff' || m.type === 'code'), 'code selection', 'code selections'],
    [count((m) => m.type === 'element'), 'a part of a page', 'parts of a page'],
  ];
  const parts = kinds.flatMap(([n, one, several]) => {
    if (n === 0) return [];
    return [n === 1 ? one : `${n} ${several}`];
  });
  return parts.length > 0 ? `Using ${parts.join(', ')}` : '';
}
