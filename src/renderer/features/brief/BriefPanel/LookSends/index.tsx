import type { ReactElement } from 'react';
import { answerText } from '@/lib/brief/brief-text';
import type { LookState } from '@/lib/brief/use-look';
import { SentRow } from '../BriefRowItem';

/** Pictures on their way to a chat, each with its Undo. */
export function LookSends({ look }: { look: LookState }): ReactElement {
  const last = look.sends.at(-1);
  return (
    <>
      <p role="status" className="sr-only">
        {last && answerText(last)}
      </p>
      <ul>
        {look.sends.map((answer) => (
          <SentRow
            key={answer.id}
            row={{ title: 'A picture of your screen', chat: answer.chat ?? '' }}
            answer={answer}
            onUndo={() => look.undo(answer)}
          />
        ))}
      </ul>
    </>
  );
}
