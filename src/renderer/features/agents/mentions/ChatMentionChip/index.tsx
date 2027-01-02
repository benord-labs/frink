import { MessageSquare } from 'lucide-react';
import type { ReactElement } from 'react';
import type { ParsedMention } from '../../../../../shared/lib/mentions/parse-mention';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../../components/ui/tooltip';
import { peekStateText } from '../../../../lib/chat-links/chat-peek-text';
import { useChatPeeks } from '../../../../lib/chat-links/use-chat-peeks';
import { mentionChipClass } from '../../../../lib/mentions/mention-chip-class';
import { trpc } from '../../../../lib/trpc';

type ChatMentionChipProps = {
  mention: ParsedMention;
  /** Off inside a control that takes the press itself. */
  focusable: boolean;
};

/** Another chat the person linked to in their message: a press opens it. One that is gone, or that
 * Frink has not found yet, is its name. */
export function ChatMentionChip({ mention, focusable }: ChatMentionChipProps): ReactElement {
  const peek = useChatPeeks([mention.path], false).get(mention.path);
  const { mutate: open } = trpc.brief.openTarget.useMutation();
  const inside = (
    <>
      <MessageSquare />
      <span>{mention.label}</span>
    </>
  );
  if (!peek || !focusable) return <span className={mentionChipClass()}>{inside}</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className={mentionChipClass()} onClick={() => open(peek.target)}>
          {inside}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-80 wrap-anywhere">
        <span className="block font-medium">{peek.chat}</span>
        <span className="block text-muted-foreground">
          {[peek.project, peekStateText(peek)].filter(Boolean).join(' · ')}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}
