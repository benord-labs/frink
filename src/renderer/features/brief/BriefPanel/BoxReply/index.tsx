import { Button } from '@benord-labs/frink-primitives';
import type { ReactElement } from 'react';
import type { BriefPanelState } from '@/lib/brief/use-brief-panel';
import type { BriefRow } from '../../../../../shared/types/brief';
import { BriefLines } from '../BriefLines';

type BoxReplyProps = { panel: BriefPanelState };

/** What the panel says back about typed words: where they will go, or what is running. */
export function BoxReply({ panel }: BoxReplyProps): ReactElement {
  return (
    <div role="status" className="max-h-48 overflow-y-auto px-2 text-sm">
      {panel.reply && <ReplyText panel={panel} />}
    </div>
  );
}

function ReplyText({ panel }: BoxReplyProps): ReactElement | null {
  const { reply } = panel;
  switch (reply?.kind) {
    case 'running':
      return <Running panel={panel} />;
    case 'sorting':
      return <p className="px-3 pt-3 text-muted-foreground">Working out which chats you mean.</p>;
    case 'unsure':
      return <Unsure panel={panel} />;
    case 'left':
      return <p className="px-3 pt-3">Could not place “{reply.unmatched}”. It is still below.</p>;
    case 'plan':
      return <Plan panel={panel} answers={reply.answers} unmatched={reply.unmatched} />;
    default:
      return null;
  }
}

function Running({ panel }: BoxReplyProps): ReactElement {
  const working = panel.query.data?.working ?? [];
  if (working.length === 0) return <p className="px-3 pt-3">Nothing else is running.</p>;
  return <BriefLines label="Working" lines={working} onOpen={panel.open} />;
}

/** The open row, when words can be sent to it. */
const answerable = ({ selected }: BriefPanelState) =>
  selected?.kind === 'review' ? null : selected;

function Unsure({ panel }: BoxReplyProps): ReactElement {
  const row = answerable(panel);
  return (
    <p className="px-3 pt-3">
      Could not tell which chat you meant. Nothing was sent.{' '}
      {row && `Press Enter again to send all of it to ${row.chat}.`}
    </p>
  );
}

type PlanProps = BoxReplyProps & {
  answers: Array<{ row: BriefRow; text: string }>;
  unmatched: string;
};

function Plan({ panel, answers, unmatched }: PlanProps): ReactElement {
  const row = answerable(panel);
  return (
    <div className="px-3 pt-3">
      <ul>
        {answers.map((answer) => (
          <li key={answer.row.key} className="line-clamp-2">
            <span className="text-muted-foreground">{answer.row.chat}:</span> {answer.text}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted-foreground">
        {unmatched && `Could not place “${unmatched}”, so it will stay below. `}
        Press Enter to send.
      </p>
      {row && (
        <Button
          variant="ghost"
          className="-ml-2 px-2"
          onClick={() => panel.sendAnswer(row, panel.draft.trim())}
        >
          Send all of it to {row.chat}
        </Button>
      )}
    </div>
  );
}
