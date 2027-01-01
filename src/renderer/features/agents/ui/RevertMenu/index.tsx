/** Takes the chat back to one of your messages. Shown beside it on hover, focus or while open. */

import { Button } from '@benord-labs/frink-primitives';
import { Code2, MessageSquare, Undo2 } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../../components/ui/dropdown-menu';

type RevertMenuProps = {
  /** Offer to take the files back too. */
  withCode: boolean;
  onRevert: (what: 'chat' | 'chat-and-code') => void;
};

export function RevertMenu({ withCode, onRevert }: RevertMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Revert to this message"
          className="shrink-0 rounded-md p-1 opacity-0 transition-opacity duration-150 group-hover/question:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
        >
          <Undo2 className="size-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="bottom" className="min-w-[180px]">
        <DropdownMenuItem onClick={() => onRevert('chat')}>
          <MessageSquare className="size-3.5" />
          Revert chat
        </DropdownMenuItem>
        {withCode && (
          <DropdownMenuItem onClick={() => onRevert('chat-and-code')}>
            <Code2 className="size-3.5" />
            Revert chat & code
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
