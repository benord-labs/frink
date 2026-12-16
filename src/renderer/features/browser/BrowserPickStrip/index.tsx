import { Button } from '@benord-labs/frink-primitives';
import { SquareMousePointer } from 'lucide-react';
import type { ElementPicker } from '@/lib/browser/use-element-picker';

const STRIP_BUTTON = 'h-6 shrink-0 rounded-md px-2 text-xs';

function countLabel(count: number, max: number): string {
  if (count === 0) return 'Click parts of the page to pick them';
  if (count >= max) return `${count} selected, the most at once`;
  return `${count} selected`;
}

/** Under the toolbar while picking, outside the page so it never covers what you point at. */
export function BrowserPickStrip({ picker }: { picker: ElementPicker }) {
  const { pick } = picker;
  if (!pick) return null;
  return (
    <div
      role="status"
      className="flex h-8 shrink-0 items-center gap-2 border-b border-border/30 bg-primary/5 px-2.5 text-xs"
    >
      <SquareMousePointer className="size-4 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-foreground">
        {countLabel(pick.count, pick.max)}
      </span>
      <Button
        variant="secondary"
        size="xs"
        className={STRIP_BUTTON}
        disabled={picker.busy || pick.count === 0}
        onClick={picker.done}
      >
        Done
      </Button>
      <Button
        variant="ghost"
        size="xs"
        className={STRIP_BUTTON}
        disabled={picker.busy}
        onClick={picker.cancel}
      >
        Cancel
      </Button>
    </div>
  );
}
