import { Button } from '@benord-labs/frink-primitives';
import { type ReactElement, useState } from 'react';

type Props = {
  /** Word for word. */
  text: string | null;
  picture: string | null;
  onOpenPicture: () => void;
};

/** What a job will send, so a yes is to exactly that. */
export function BotPreview({ text, picture, onOpenPicture }: Props): ReactElement | null {
  const [broken, setBroken] = useState<string | null>(null);
  const image = picture === broken ? null : picture;
  if (!text && !image) return null;
  return (
    <div className="my-1 flex w-fit max-w-[min(100%,520px)] items-start gap-3 rounded-[19px] p-2 ring-1 ring-border">
      {image && (
        <Button
          variant="ghost"
          size="auto"
          aria-label="Open the picture"
          className="size-20 shrink-0 cursor-zoom-in overflow-hidden rounded-xl p-0"
          onClick={onOpenPicture}
        >
          <img
            src={image}
            alt=""
            draggable={false}
            className="size-full object-cover"
            onError={() => setBroken(image)}
          />
        </Button>
      )}
      {text && (
        <blockquote className="max-h-60 min-w-0 overflow-y-auto px-2 py-1 text-sm leading-[21px] whitespace-pre-wrap text-foreground wrap-anywhere">
          {text}
        </blockquote>
      )}
    </div>
  );
}
