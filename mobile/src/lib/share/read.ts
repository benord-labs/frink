import { MOBILE_MAX_ATTACHMENTS } from '@frink/shared/types/remote/mobile';
import type { SharedPayload } from '@frink/shared/types/remote/mobile-share';

/** Longer words are cut, and the box shows that they were. */
export const SHARED_TEXT_MAX = 4_000;
const LINK_MAX = 4_000;
/** Far more than one share holds; the rest is ignored. */
const PAYLOADS_MAX = 40;

const WEB_LINK = /^https?:\/\/\S+$/i;
/** A photo is a file the share extension copied, never an address to load one from. */
const LOCAL_FILE = /^(file|data):/i;

const valuesOf = (payloads: SharedPayload[], type: string) =>
  payloads.flatMap(({ value, shareType }) => (shareType === type ? [value.trim()] : []));

function cut(text: string): string {
  if (text.length <= SHARED_TEXT_MAX) return text;
  // By code point, so an emoji is never halved.
  return `${[...text.slice(0, SHARED_TEXT_MAX)].slice(0, -1).join('')}…`;
}

/** What of a share may go into a message. It comes from any app, so nothing here is opened or loaded. */
export function readShare(all: SharedPayload[]) {
  const payloads = all.slice(0, PAYLOADS_MAX);
  const words = cut([...new Set(valuesOf(payloads, 'text'))].join('\n'));
  // Many apps put the link in their words as well.
  const links = [...new Set(valuesOf(payloads, 'url'))].filter(
    (link) => WEB_LINK.test(link) && link.length <= LINK_MAX && !words.includes(link),
  );
  return {
    text: [words, ...links].filter(Boolean).join('\n'),
    photos: valuesOf(payloads, 'image')
      .filter((uri) => LOCAL_FILE.test(uri))
      .slice(0, MOBILE_MAX_ATTACHMENTS),
  };
}
