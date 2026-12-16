import { atom } from 'jotai';
import { atomFamily } from 'jotai/utils';
import type { PickedElement } from '../../../shared/types/browser';
import { registerChatScopedFamily } from '../atoms/atom-family-factory';
import { appStore } from '../jotai-store';

/** Something the browser panel hands to the chat's composer: a picture or a block of page context. */
export type BrowserComposerItem =
  | { kind: 'image'; file: File }
  | { kind: 'context'; text: string; url: string };

/** Per chat: items waiting for that chat's composer to take them. */
export const browserComposerInboxAtomFamily = registerChatScopedFamily(
  atomFamily((_chatId: string) => atom<BrowserComposerItem[]>([])),
);

/** Queues items for the chat's composer; the composer drains them on its next render. */
export function sendToComposer(chatId: string, items: BrowserComposerItem[]): void {
  if (items.length === 0) return;
  appStore.set(browserComposerInboxAtomFamily(chatId), (queued) => [...queued, ...items]);
}

/** A `data:` URL as a File the composer can attach. */
export function dataUrlToFile(dataUrl: string, filename: string): File {
  const [header = '', base64 = ''] = dataUrl.split(',', 2);
  const mime = /^data:([^;]+);base64$/.exec(header)?.[1] ?? 'application/octet-stream';
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new File([bytes], filename, { type: mime });
}

function elementLocation(source: PickedElement['source']): string | null {
  if (!source) return null;
  if (!source.line) return source.file;
  return `${source.file}:${source.approximate ? '≈' : ''}${source.line}`;
}

/** Component, element and file first, since the composer chip previews the opening characters. */
function elementHeadline(element: PickedElement): string {
  const text = element.text ? ` "${element.text}"` : '';
  const owner = element.components[0];
  const what = owner ? `<${owner}> ${element.tag}${text}` : `<${element.tag}>${text}`;
  const where = elementLocation(element.source);
  return where ? `${what} · ${where}` : what;
}

/** The text the agent reads for a picked element: what it is, where it lives, how it looks. */
function pickedElementContext(element: PickedElement): string {
  const styles = Object.entries(element.styles)
    .map(([name, value]) => `${name}: ${value}`)
    .join('; ');
  return [
    elementHeadline(element),
    `Page: ${element.url}`,
    `Selector: ${element.selector}`,
    element.components.length > 0 ? `Components: ${element.components.join(' < ')}` : null,
    styles ? `Styles: ${styles}` : null,
    `HTML: ${element.outerHtml}`,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

/** A picked element becomes a context block plus, when the pick has one, its cropped picture. */
export function pickedElementItems(element: PickedElement): BrowserComposerItem[] {
  const items: BrowserComposerItem[] = [
    { kind: 'context', text: pickedElementContext(element), url: element.url },
  ];
  if (element.cropDataUrl) {
    items.push({ kind: 'image', file: dataUrlToFile(element.cropDataUrl, `${element.tag}.jpg`) });
  }
  return items;
}
