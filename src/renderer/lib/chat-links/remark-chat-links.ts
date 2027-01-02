import { chatLinkId } from '../../../shared/lib/chat-links';

/** The element a link to a chat becomes; its children are the link's words. */
export const CHAT_LINK_ELEMENT = 'frink-chat';

// Structural slice of an mdast node: only the fields read or written here.
type MarkdownNode = { type: string; url?: string; children?: MarkdownNode[]; data?: object };

// Runs before sanitising, which drops an address it does not know.
function wrapChatLinks(node: MarkdownNode): void {
  node.children?.forEach((child, index, siblings) => {
    const dataChatId = child.type === 'link' ? chatLinkId(child.url ?? '') : null;
    if (!dataChatId) return wrapChatLinks(child);
    const data = { hName: CHAT_LINK_ELEMENT, hProperties: { dataChatId } };
    siblings[index] = { type: 'frinkChat', children: child.children, data };
  });
}

/** Remark plugin that marks links to Frink's own chats. */
export function remarkChatLinks(): (tree: MarkdownNode) => void {
  return wrapChatLinks;
}
