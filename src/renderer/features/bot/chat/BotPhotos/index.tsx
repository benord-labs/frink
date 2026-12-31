import { Button } from '@benord-labs/frink-primitives';
import { type ReactElement, useState } from 'react';
import { cn } from '@/lib/utils';

type Props = {
  photos: string[];
  onOpen: (index: number) => void;
};

/** The photos that came with news: the first large, and the rest as tiles under it. */
export function BotPhotos({ photos, onOpen }: Props): ReactElement | null {
  const [broken, setBroken] = useState<string[]>([]);
  const shown = photos.filter((photo) => !broken.includes(photo));
  if (shown.length === 0) return null;
  return (
    <div className="mt-0.5 mb-1.5 flex w-full max-w-[340px] flex-wrap gap-1.5">
      {shown.map((photo, place) => {
        const index = photos.indexOf(photo);
        return (
          <Button
            key={photo}
            variant="ghost"
            size="auto"
            aria-label={`Open photo ${index + 1} of ${photos.length}`}
            className={cn(
              'cursor-zoom-in overflow-hidden p-0 ring-1 ring-border',
              place === 0 ? 'w-full rounded-[19px]' : 'size-20 rounded-xl',
            )}
            onClick={() => onOpen(index)}
          >
            <img
              src={photo}
              alt=""
              draggable={false}
              className={cn('w-full object-cover', place === 0 ? 'max-h-[260px]' : 'h-full')}
              onError={() => setBroken((before) => [...before, photo])}
            />
          </Button>
        );
      })}
    </div>
  );
}
