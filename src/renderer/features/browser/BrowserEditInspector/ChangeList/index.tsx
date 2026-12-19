import { Button } from '@benord-labs/frink-primitives';
import { Undo2 } from 'lucide-react';
import { type EditProperty, sharedValue } from '../../../../../shared/lib/browser/edit-properties';
import type { BrowserEditChange } from '../../../../../shared/types/browser';

type ChangeListProps = {
  changes: BrowserEditChange[];
  labels: Record<EditProperty, string>;
  onUndo: (changeId: string) => void;
};

function valueText({ property, before, after }: BrowserEditChange): string {
  if (property === 'words') return `“${before[0] ?? ''}” → “${after}”`;
  return `${sharedValue(before) ?? 'Mixed'} → ${after}`;
}

/** Every pending change, grouped under its part's number, each with its own undo. */
export function ChangeList({ changes, labels, onUndo }: ChangeListProps) {
  if (changes.length === 0) return <p className="text-muted-foreground">No changes yet.</p>;
  const parts = [...new Set(changes.map((change) => change.part))];
  return (
    <div className="flex flex-col gap-2">
      {parts.map((number) => {
        const own = changes.filter((change) => change.part === number);
        const [first] = own;
        return (
          <div key={number} className="flex min-w-0 flex-col">
            <p className="truncate text-xs text-muted-foreground">{`Part ${number} · ${first?.label ?? ''}`}</p>
            {first?.gone && (
              <p className="text-xs text-muted-foreground">
                This part left the page. It’s still sent when you apply.
              </p>
            )}
            {own.map((change) => (
              <div key={change.id} className="flex min-w-0 items-start gap-2 py-0.5">
                <span className="w-24 shrink-0 truncate text-muted-foreground">
                  {labels[change.property]}
                </span>
                <span className="min-w-0 flex-1 break-words tabular-nums text-foreground">
                  {valueText(change)}
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  iconOnly
                  aria-label={`Undo ${labels[change.property]} on part ${number}`}
                  className="h-6 w-6 shrink-0 rounded-md p-0"
                  onClick={() => onUndo(change.id)}
                >
                  <Undo2 className="size-3.5" aria-hidden />
                </Button>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
