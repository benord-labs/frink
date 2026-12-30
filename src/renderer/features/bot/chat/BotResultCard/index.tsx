import { Button } from '@benord-labs/frink-primitives';
import { ArrowUpRight, Check } from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { cn } from '@/lib/utils';
import { BOT_LINK_CLASS } from '../constants';

type Props = {
  /** The job, as it was asked for: only for the picture's name, as shown here it reads as an order. */
  title: string;
  picture?: string | null;
  onOpenPicture?: () => void;
  /** Where to see it for yourself. */
  link?: { label: string; onOpen: () => void } | null;
};

/** What a job left behind. */
export function BotResultCard({ title, picture, onOpenPicture, link }: Props): ReactElement {
  /** The address that would not load, so a broken picture never shows. */
  const [broken, setBroken] = useState<string | null>(null);
  const image = picture && picture !== broken && (
    <img
      src={picture}
      alt=""
      draggable={false}
      className="block max-h-[260px] w-full object-cover object-top"
      onError={() => setBroken(picture)}
    />
  );
  return (
    <div className="mt-0.5 mb-1.5 w-full max-w-[340px] shrink-0 overflow-hidden rounded-[19px] bg-accent text-foreground">
      {image && onOpenPicture ? (
        <Button
          variant="ghost"
          size="auto"
          aria-label={`Open the picture: ${title}`}
          className="block w-full cursor-zoom-in rounded-t-[19px] rounded-b-none p-0 focus-visible:-outline-offset-2"
          onClick={onOpenPicture}
        >
          {image}
        </Button>
      ) : (
        image
      )}
      <div className="flex items-center gap-3 px-4 pt-[11px] pb-3">
        <p className="flex min-w-0 flex-1 items-center gap-1.5 text-[14.5px] leading-5 text-muted-foreground">
          <Check className="size-4" strokeWidth={2} aria-hidden />
          Done
        </p>
        {link && (
          <Button
            variant="ghost"
            size="auto"
            className={cn(
              '-mx-1.5 gap-0.5 px-1.5 py-1 text-[13px] tracking-normal hover:bg-transparent',
              BOT_LINK_CLASS,
              'hover:text-blue-600 dark:hover:text-blue-400',
            )}
            onClick={link.onOpen}
          >
            {link.label}
            <ArrowUpRight className="size-3.5" aria-hidden />
          </Button>
        )}
      </div>
    </div>
  );
}
