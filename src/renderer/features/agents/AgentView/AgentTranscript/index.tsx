/** An agent's transcript drawn with the main chat's own message components: the messages it was
 * sent as user bubbles, and each stretch of its work as one assistant turn with its Response. */

import { Fragment } from 'react';
import type { AgentTranscriptMessage } from '../../../../../shared/types/wake-hold/agent-transcript';
import { AssistantMessageItem } from '../../main/assistant-message-item';
import type { Message } from '../../stores/message-store';
import { AgentUserMessageBubble } from '../../ui/agent-user-message-bubble';

type AgentTranscriptProps = {
  agentId: string;
  subChatId: string;
  messages: readonly AgentTranscriptMessage[];
  live: boolean;
};

export function AgentTranscript({ agentId, subChatId, messages, live }: AgentTranscriptProps) {
  const lastAssistant = messages.findLastIndex((message) => message.role === 'assistant');
  return messages.map((message, index) => {
    if (message.role === 'user') {
      const words = message.parts.map((part) => part.text ?? '').join('\n');
      return (
        <AgentUserMessageBubble flat key={message.id} messageId={message.id} textContent={words} />
      );
    }
    const omitted = message.metadata?.omittedSteps ?? 0;
    // Only its newest stretch of work can still be running.
    const streaming = live && index === messages.length - 1;
    return (
      <Fragment key={message.id}>
        {omitted > 0 ? (
          <p className="text-xs text-muted-foreground">
            {omitted === 1 ? '1 earlier step left out' : `${omitted} earlier steps left out`}
          </p>
        ) : null}
        {message.parts.length > 0 ? (
          <AssistantMessageItem
            // SAFETY: main builds these parts with the same reducer the chat's own messages come from.
            message={message as Message}
            isLastMessage={streaming}
            isLastAssistantMessage={index === lastAssistant}
            isStreaming={streaming}
            status={streaming ? 'streaming' : 'ready'}
            isMobile={false}
            subChatId={subChatId}
            chatId=""
            todoScopeId={`agent:${agentId}`}
          />
        ) : null}
      </Fragment>
    );
  });
}
