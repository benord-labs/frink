import { Button } from '@benord-labs/frink-primitives';
import { useRef } from 'react';
import { type BrowserSurfaceBridge, useBrowserSurface } from '@/lib/browser/use-browser-surface';

type BrowserSurfaceSlotProps = {
  chatId: string;
  /** A change refreshes the still another pane's slot shows, e.g. the page URL. */
  refreshKey: string;
  bridge?: BrowserSurfaceBridge;
};

/** Where the native page is drawn. Anything rendered here shows only while the page is not. */
export function BrowserSurfaceSlot({ chatId, refreshKey, bridge }: BrowserSurfaceSlotProps) {
  const slotRef = useRef<HTMLDivElement>(null);
  const surface = useBrowserSurface(chatId, slotRef, { enabled: true, refreshKey, bridge });
  return (
    <div
      ref={slotRef}
      data-browser-slot=""
      data-surface={surface.mode}
      className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-background"
    >
      {surface.still && (
        <img
          src={surface.still}
          alt=""
          aria-hidden
          draggable={false}
          className="absolute inset-0 size-full object-contain object-left-top"
        />
      )}
      {surface.mode === 'passive' && (
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 bg-background/90 p-2 text-xs text-muted-foreground">
          This page is showing in another pane.
          <Button variant="secondary" size="xs" className="text-xs" onClick={surface.claim}>
            Show here
          </Button>
        </div>
      )}
      {surface.block === 'too-small' && (
        <p className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-muted-foreground">
          Make this panel bigger to see the page.
        </p>
      )}
    </div>
  );
}
