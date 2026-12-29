import type { Nodes } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';

/** Everything but emphasis and code reads as it was written, so no sign or address goes missing. */
const ONLY_INLINE = {
  disable: {
    null: [
      'autolink',
      'blockQuote',
      'codeFenced',
      'codeIndented',
      'definition',
      'headingAtx',
      'htmlFlow',
      'htmlText',
      'labelStartImage',
      'labelStartLink',
      'list',
      'setextUnderline',
      'thematicBreak',
    ],
  },
};

type Look = { bold?: boolean; italic?: boolean; code?: boolean };
/** Words in one look. */
export type InlineRun = Look & { text: string };

function runsOf(node: Nodes, look: Look): InlineRun[] {
  if (node.type === 'break') return [{ ...look, text: '\n' }];
  if (node.type === 'inlineCode') return [{ ...look, text: node.value, code: true }];
  if ('value' in node) return [{ ...look, text: node.value }];
  if (!('children' in node)) return [];
  const inner = { ...look };
  if (node.type === 'strong') inner.bold = true;
  if (node.type === 'emphasis') inner.italic = true;
  return node.children.flatMap((child) => runsOf(child, inner));
}

/** A few words of Markdown with only bold, italics and code read, each paragraph on its own line. */
export function inlineRuns(markdown: string): InlineRun[] {
  const paragraphs = fromMarkdown(markdown, { extensions: [ONLY_INLINE] }).children;
  return paragraphs.flatMap((paragraph, index) => [
    ...(index > 0 ? [{ text: '\n' }] : []),
    ...runsOf(paragraph, {}),
  ]);
}

/** The first line of a text without the signs of a heading, as it stands for the whole of it. */
export const headline = (markdown: string): string =>
  (markdown.split('\n').find((line) => line.trim()) ?? '').replace(/^\s*#+\s*/, '');
