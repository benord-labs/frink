import type { PickedElement } from '../../../shared/types/browser';
import { type BrowserComposerItem, dataUrlToFile } from './composer-inbox';

// A picked page part rides the composer as a text context with this source, plus a picture
// among the composer's images named for it, so drafts, queues and sends carry both unchanged.
const PAGE_PART_SOURCE = 'page-part:';

/** The pick id of a page part's text context; null for any other context. */
export function pagePartId(source: string | undefined): string | null {
  return source?.startsWith(PAGE_PART_SOURCE) ? source.slice(PAGE_PART_SOURCE.length) : null;
}

/** The file name of a page part's cropped picture among the composer's images. */
export function pagePictureName(id: string): string {
  return `page-part-${id}.jpg`;
}

function cut(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function sourceLine({ components, source }: PickedElement): string | null {
  const [owner] = components;
  if (source) {
    const line = source.line ? `:${source.approximate ? '≈' : ''}${source.line}` : '';
    return `Source: ${owner ? `${owner} in ` : ''}${cut(source.file, 120)}${line}`;
  }
  return owner ? `Components: ${components.join(' < ')}` : null;
}

/** The part's label, then what the agent reads about it; its number and picture are added at send. */
export function pagePartText(element: PickedElement): string {
  const styles = Object.entries(element.styles)
    .map(([name, value]) => `${name}: ${value}`)
    .join('; ');
  const { width, height } = element.rect;
  return [
    element.label,
    `Page: ${cut(element.url, 150)}`,
    `Element: <${element.tag}>, ${Math.round(width)} × ${Math.round(height)} px`,
    sourceLine(element),
    `Selector: ${cut(element.selector, 150)}`,
    styles ? `Styles: ${cut(styles, 200)}` : null,
    `HTML: ${element.outerHtml}`,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

/** A picked part becomes one composer chip: its details, and its picture when it has one. */
export function pickedElementItems(element: PickedElement): BrowserComposerItem[] {
  const items: BrowserComposerItem[] = [
    { kind: 'context', text: pagePartText(element), source: `${PAGE_PART_SOURCE}${element.id}` },
  ];
  if (element.cropDataUrl) {
    const file = dataUrlToFile(element.cropDataUrl, pagePictureName(element.id));
    items.push({ kind: 'image', file });
  }
  return items;
}

type Context = { id: string; text: string; sourceMessageId: string };
type Image = { id: string; filename: string };

export type PagePart<C extends Context, I extends Image> = {
  context: C;
  /** 1-based, among the composer's page parts: the handle the user and the agent share. */
  number: number;
  picture: I | null;
};

/** The composer's page parts with their pictures, apart from its other contexts and images. */
export function splitPageParts<C extends Context, I extends Image>(contexts: C[], images: I[]) {
  const parts: Array<PagePart<C, I>> = [];
  const others: C[] = [];
  const byName = new Map(images.map((image) => [image.filename, image]));
  for (const context of contexts) {
    const id = pagePartId(context.sourceMessageId);
    if (!id) others.push(context);
    else
      parts.push({
        context,
        number: parts.length + 1,
        picture: byName.get(pagePictureName(id)) ?? null,
      });
  }
  const pictures = new Set(parts.map((part) => part.picture));
  return { parts, others, images: images.filter((image) => !pictures.has(image)) };
}
