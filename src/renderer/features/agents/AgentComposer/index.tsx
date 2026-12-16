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
    <div className="shrink-0 border-t border-border/30 px-3 py-2">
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
      <div className="flex items-end gap-2">
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          maxLength={4_000}
          placeholder={`Message ${title}`}
          aria-label={`Message ${title}`}
          className="max-h-40 min-h-10 resize-none text-sm"
        />
        <Button
          size="md"
          iconOnly
          onClick={submit}
          disabled={!text || send.isPending}
          aria-label="Send to this agent"
        >
          <ArrowUp className="size-4" aria-hidden />
        </Button>
      </div>
    </div>
  );
}
