import { atom, useAtomValue } from 'jotai';
import { type ReactNode, useMemo } from 'react';
import { messageAtomFamily } from '../../stores/message-store';

const DOT_CLASS = 'size-1.5 rounded-full bg-muted-foreground motion-safe:animate-bounce';

/** Three dots until the bot's reply has something to show. */
export function BotTyping({ messageId = '' }: { messageId?: string }): ReactNode {
  const hasBegun = useAtomValue(
    useMemo(
      () =>
        atom((get) =>
          get(messageAtomFamily(messageId))?.parts?.some(
            ({ type, text }) => type.startsWith('tool-') || (type === 'text' && !!text?.trim()),
          ),
        ),
      [messageId],
    ),
  );
  if (hasBegun) return null;
  return (
    <div className="mx-2 flex h-[38px] w-fit items-center gap-1 rounded-[19px] bg-accent px-[15px]">
      <span className="sr-only">Typing</span>
      <span aria-hidden className={DOT_CLASS} />
      <span aria-hidden className={`${DOT_CLASS} [animation-delay:150ms]`} />
      <span aria-hidden className={`${DOT_CLASS} [animation-delay:300ms]`} />
    </div>
  );
}
