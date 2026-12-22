import { type PointerEvent, type ReactElement, useState } from 'react';
import { areaBetween } from '@/lib/brief/look-area';
import type { LookState } from '@/lib/brief/use-look';

type LookPictureProps = { look: LookState; url: string };

const ALT = 'Your screen';
const pointOf = ({ clientX, clientY }: PointerEvent) => ({ x: clientX, y: clientY });
const percent = (value: number) => `${value * 100}%`;

/** The picture: small, or large enough to drag a box around the part that matters. */
export function LookPicture({ look, url }: LookPictureProps): ReactElement {
  const [from, setFrom] = useState<{ x: number; y: number } | null>(null);
  const [area, setArea] = useState<ReturnType<typeof areaBetween>>(null);

  if (!look.isLarge) {
    return (
      <button
        type="button"
        aria-label="Make the picture larger"
        onClick={() => look.setLarge(true)}
        className="shrink-0 overflow-hidden rounded-[10px] border border-border outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        <img src={url} alt={ALT} className="max-h-24 max-w-40" />
      </button>
    );
  }

  function stop() {
    setFrom(null);
    setArea(null);
  }

  return (
    <div className="w-full">
      <div
        data-testid="look-picture"
        className="relative w-fit cursor-crosshair touch-none overflow-hidden rounded-[10px] border border-border select-none"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setFrom(pointOf(event));
        }}
        onPointerMove={(event) => {
          if (from)
            setArea(areaBetween(event.currentTarget.getBoundingClientRect(), from, pointOf(event)));
        }}
        onPointerUp={() => {
          if (area) look.crop(area);
          stop();
        }}
        onPointerCancel={stop}
      >
        <img src={url} alt={ALT} draggable={false} className="max-h-96 max-w-full" />
        {area && (
          <div
            // The part left out is dimmed.
            className="absolute border border-white shadow-[0_0_0_9999px_rgb(0_0_0/0.5)]"
            style={{
              left: percent(area.x),
              top: percent(area.y),
              width: percent(area.width),
              height: percent(area.height),
            }}
          />
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Drag a box to keep only that part.</p>
    </div>
  );
}
