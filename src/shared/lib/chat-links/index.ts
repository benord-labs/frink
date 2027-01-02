/** A link to a chat is an ordinary markdown link, which every model writes and which an older phone
 * shows as its words. It names one tab and nothing else, so opening it is all it can do. */
const CHAT_LINK = /^frink:\/\/chat\/([\w-]{1,64})$/;
const CHAT_LINKS = /\]\(frink:\/\/chat\/([\w-]{1,64})\)/g;
const CODE = /(`{1,})(?!`)[\s\S]*?\1/g;

/** As many chats as one reply is looked up for. */
export const MAX_CHAT_LINKS = 12;

/** The tab a link opens, or null when it is any other link. */
export function chatLinkId(url: string): string | null {
  return CHAT_LINK.exec(url)?.[1] ?? null;
}

/** A chat's name as a link, for a model to copy. */
export function chatLink(name: string, subChatId: string): string {
  const words = name
    .replace(/[\\`*_[\]<>\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `[${words || 'Untitled chat'}](frink://chat/${subChatId})`;
}

/** The tabs a reply links to, each once, in order. Code shows a link rather than making one. */
export function chatLinksIn(text: string): string[] {
  const links = text.replace(CODE, '').matchAll(CHAT_LINKS);
  return [...new Set(Array.from(links, ([, id]) => id))].slice(0, MAX_CHAT_LINKS);
}
