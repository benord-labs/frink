import { atom } from 'jotai';
import { atomFamily } from 'jotai/utils';
import { registerChatScopedFamily } from '../atoms/atom-family-factory';
import { appStore } from '../jotai-store';

/** A whole message the browser panel queues as the user's own turn, never touching the draft. */
export type BrowserComposerMessage = {
  kind: 'message';
  text: string;
  contexts: Array<{ text: string; source: string }>;
  images: Array<{ dataUrl: string; filename: string }>;
};

/** Something the browser panel hands to the chat's composer: a picture, a block of page context
 * whose `source` says where it came from, or a message to queue. */
export type BrowserComposerItem =
  | { kind: 'image'; file: File }
  | { kind: 'context'; text: string; source: string }
  | BrowserComposerMessage;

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
