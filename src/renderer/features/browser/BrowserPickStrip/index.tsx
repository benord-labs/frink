import { Button } from '@benord-labs/frink-primitives';
import { SquareMousePointer } from 'lucide-react';
import type { ElementPicker } from '@/lib/browser/use-element-picker';

function countLabel(count: number, max: number): string {
  if (count === 0) return 'Click a part of the page to pick it';
  if (count >= max) return `${count} picked, the most at once. Click one to unpick it.`;
  return `${count} picked`;
}

/** Under the toolbar while picking, outside the page so it never covers what you point at. */
export function BrowserPickStrip({ picker }: { picker: ElementPicker }) {
  const { pick } = picker;
  if (!pick || pick.edit) return null;
  return (
    <div
      role="status"
      className="@container flex h-8 shrink-0 items-center gap-2 border-b border-border/30 bg-primary/5 px-2.5 text-xs"
    >
      <SquareMousePointer className="size-4 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-foreground">
        {countLabel(pick.count, pick.max)}
      </span>
      <span className="hidden shrink-0 text-muted-foreground @md:inline">
        ↑ ↓ for a bigger or smaller part
      </span>
      <Button
        variant={pick.count > 0 ? 'secondary' : 'ghost'}
        size="xs"
        className="h-6 shrink-0 rounded-md px-2 text-xs"
        disabled={picker.busy}
        onClick={picker.done}
      >
        {pick.count > 0 ? 'Add to message' : 'Stop'}
      </Button>
    </div>
  );
}
