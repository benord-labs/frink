/** Send one running agent a message from its own view. It reads it after its current step, as a note
 * from the person it works for; until then the message waits above the box. */

import { Button, Textarea } from '@benord-labs/frink-primitives';
import { ArrowUp } from 'lucide-react';
import { type KeyboardEvent, useState } from 'react';
import { trpc } from '../../../lib/trpc';

type AgentComposerProps = { subChatId: string; agentId: string; title: string };

export function AgentComposer({ subChatId, agentId, title }: AgentComposerProps) {
  const [draft, setDraft] = useState('');
  const [refused, setRefused] = useState(false);
  const send = trpc.socket.sendAgentMessage.useMutation({
    onSuccess: ({ queued }) => {
      setRefused(!queued);
      if (queued) setDraft('');
    },
  });
  const text = draft.trim();
  const submit = () => {
    if (text && !send.isPending) send.mutate({ subChatId, agentId, text });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
    // A first Esc keeps the draft and leaves the box; the next goes back to the list.
    if (event.key === 'Escape' && draft) {
      event.stopPropagation();
      event.currentTarget.blur();
    }
  };
  return (
    <div className="shrink-0 px-3 pt-1 pb-3">
      {refused ? (
        <p className="pb-1 text-xs text-muted-foreground">
          It finished before your message could reach it.
        </p>
      ) : null}
      {send.isError ? (
        <p className="pb-1 text-xs text-destructive">
          Frink couldn’t send that. Try again in a moment.
        </p>
      ) : null}
      <div className="relative">
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          maxLength={4_000}
          placeholder="Message this agent"
          aria-label={`Message ${title}`}
          className="block max-h-40 min-h-10 resize-none pr-11 text-sm caret-foreground field-sizing-content focus:border-foreground/30 focus:ring-0"
        />
        {/* Placed by a wrapper: the button's own rim style keeps it position: relative. */}
        <div className="absolute right-1.5 bottom-1.5 flex">
          <Button
            variant="secondary"
            size="sm"
            iconOnly
            onClick={submit}
            disabled={!text || send.isPending}
            aria-label="Send to this agent"
          >
            <ArrowUp className="size-4" aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  );
}
