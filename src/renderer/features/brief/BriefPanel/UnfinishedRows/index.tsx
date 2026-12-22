import { Button } from '@benord-labs/frink-primitives';
import type { ReactElement } from 'react';
import type { BriefPanelState } from '@/lib/brief/use-brief-panel';
import type { BriefRow } from '../../../../../shared/types/brief';
import { AnsweredRow } from '../BriefRowItem';

type UnfinishedRowsProps = { panel: BriefPanelState };

/** Work that quiet chats left behind. Never counted as waiting, and never opened by itself. */
export function UnfinishedRows({ panel }: UnfinishedRowsProps): ReactElement | null {
  if (panel.unfinished.length === 0) return null;
  return (
    <section aria-label="Not finished">
      <h2 className="px-3 pt-3 pb-1 text-xs text-muted-foreground">Not finished</h2>
      <ul>
        {panel.unfinished.map((row) => (
          <AnsweredRow key={row.key} row={row} panel={panel}>
            {(reason) => <UnfinishedRow row={row} panel={panel} reason={reason} />}
          </AnsweredRow>
        ))}
      </ul>
    </section>
  );
}

type UnfinishedRowProps = UnfinishedRowsProps & { row: BriefRow; reason: string | null };

function UnfinishedRow({ row, panel, reason }: UnfinishedRowProps): ReactElement {
  return (
    <li className="text-sm">
      <div className="flex items-center">
        <button
          type="button"
          aria-label={`Open chat: ${row.chat}, ${row.title}`}
          onClick={() => panel.open(row.target)}
          className="min-w-0 flex-1 rounded-[10px] px-3 py-1.5 text-left outline-hidden hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="block truncate">{row.chat}</span>
          <span className="block truncate text-xs text-muted-foreground">{row.title}</span>
        </button>
        <Button
          variant="ghost"
          className="px-2"
          aria-label={`Ask it to finish: ${row.chat}`}
          onClick={() => panel.askToFinish(row)}
        >
          Ask it to finish
        </Button>
        <Button
          variant="ghost"
          className="px-2"
          aria-label={`Not needed: ${row.chat}`}
          onClick={() => panel.dismissRow(row)}
        >
          Not needed
        </Button>
      </div>
      {reason && <p className="px-3 pb-1">Not sent. {reason}</p>}
    </li>
  );
}
