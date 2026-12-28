import { Button } from '@benord-labs/frink-primitives';
import { Globe, Square } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { cn } from '@/lib/utils';

type Props = {
  /** Two to four words: "Adding photos". */
  doing: string;
  /** The page it is on. */
  picture: string | null;
  onStop: () => void;
};

/** The one line a job has while it works. Pressing the picture makes it bigger. */
export function BotLiveLine({ doing, picture, onStop }: Props): ReactElement {
  const [isLarge, setIsLarge] = useState(false);
  const frame = cn(
    'aspect-208/130 shrink-0 overflow-hidden rounded-xl ring-1 ring-foreground/8',
    isLarge ? 'w-full' : 'w-[104px] sm:w-[118px]',
  );
  return (
    <div className="my-1.5 flex w-full max-w-[460px] shrink-0 flex-wrap items-center gap-3.5 rounded-[19px] bg-accent p-2">
      {picture ? (
        <Button
          variant="ghost"
          size="auto"
          aria-label={isLarge ? 'Smaller picture' : 'Look closer'}
          aria-pressed={isLarge}
          className={cn(
            frame,
            'bg-white p-0 hover:bg-white',
            isLarge ? 'cursor-zoom-out' : 'cursor-zoom-in',
          )}
          onClick={() => setIsLarge(!isLarge)}
        >
          <img
            src={picture}
            alt=""
            draggable={false}
            className="size-full object-cover object-top"
          />
        </Button>
      ) : (
        <span className={cn(frame, 'grid place-items-center bg-foreground/5')}>
          <Globe
            className="size-5 text-muted-foreground motion-safe:animate-pulse"
            strokeWidth={1.5}
            aria-hidden
          />
        </span>
      )}
      <span
        key={doing}
        className={cn(
          'min-w-0 flex-1 truncate text-sm text-foreground motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1.5 motion-safe:duration-300',
          isLarge && 'pl-2',
        )}
      >
        {doing}
      </span>
      <Button
        variant="ghost"
        size="auto"
        className="h-8 gap-2 rounded-full py-0 pr-3 pl-2.5 text-[13px] tracking-normal hover:bg-foreground/10"
        onClick={onStop}
      >
        <Square className="size-2.5 fill-current" strokeWidth={3} aria-hidden />
        Stop
      </Button>
    </div>
  );
}
