import { EventEmitter } from 'node:events';

export type SessionCompletion = { chatId: string; subChatId: string };
/** A finalized turn linked a pull request the chat had not linked before. */
type PrLinked = { chatId: string; subChatId: string; prUrl: string };

const events = new EventEmitter();

function channel<T>(name: string) {
  return {
    subscribe(listener: (event: T) => void): () => void {
      events.on(name, listener);
      return () => {
        events.off(name, listener);
      };
    },
    publish(event: T): void {
      events.emit(name, event);
    },
  };
}

const completions = channel<SessionCompletion>('completed');
export const subscribeSessionCompletions = completions.subscribe;
export const publishSessionCompletion = completions.publish;

const prLinks = channel<PrLinked>('pr-linked');
export const subscribePrLinked = prLinks.subscribe;
export const publishPrLinked = prLinks.publish;
