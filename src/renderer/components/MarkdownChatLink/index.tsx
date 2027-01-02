import { type ReactNode, useContext } from 'react';
import { peekStateText } from '../../lib/chat-links/chat-peek-text';
import { ChatPeeksContext } from '../../lib/chat-links/chat-peeks-context';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '../ui/hover-card';

type MarkdownChatLinkProps = { children?: ReactNode; 'data-chat-id'?: string };

/** A link to another chat in rendered markdown. One whose chat is gone is its words. */
export function MarkdownChatLink({
  children,
  'data-chat-id': id = '',
}: MarkdownChatLinkProps): ReactNode {
  const linked = useContext(ChatPeeksContext);
  const peek = linked?.peeks.get(id);
  if (!linked || !peek) return children;
  return (
    <HoverCard openDelay={300} closeDelay={100}>
      {/* Not a button: that cannot break across lines, as words in a sentence do. */}
      <HoverCardTrigger asChild>
        <span
          role="link"
          tabIndex={0}
          onClick={() => linked.open(peek)}
          onKeyDown={(event) => event.key === 'Enter' && linked.open(peek)}
          className="cursor-pointer rounded-sm text-left font-medium text-foreground underline decoration-foreground/25 decoration-1 underline-offset-[3px] transition-colors duration-150 outline-hidden hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {children}
        </span>
      </HoverCardTrigger>
      <HoverCardContent align="start" className="w-80 rounded-xl p-4 text-sm whitespace-normal">
        <span className="block font-medium wrap-anywhere text-foreground">{peek.chat}</span>
        <span className="block text-xs leading-5 text-muted-foreground">
          {[peek.project, peekStateText(peek)].filter(Boolean).join(' · ')}
        </span>
        {(peek.row?.title ?? peek.says) && (
          <span className="mt-2 line-clamp-4 wrap-anywhere text-foreground">
            {peek.row?.title ?? peek.says}
          </span>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}
