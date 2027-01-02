import { Button } from '@benord-labs/frink-primitives';
import { ImageOff, X } from 'lucide-react';
import { useCallback, useState } from 'react';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '../../../components/ui/hover-card';
import { type FullscreenImage, ImageFullscreen } from './ImageFullscreen';
import { Spinner } from '../../../components/ui/spinner';
import { cn } from '../../../lib/utils';

type AgentImageItemProps = {
  id: string;
  filename: string;
  url: string;
  isLoading?: boolean;
  onRemove?: () => void;
  /** All images in the group for gallery navigation */
  allImages?: FullscreenImage[];
  /** Index of this image in the group */
  imageIndex?: number;
  /** Drawn to be looked at, as in a sent message, and not as a small square beside other chips. */
  large?: boolean;
};

type PictureProps = {
  filename: string;
  url: string;
  onOpen: () => void;
  onError: () => void;
};

function LargePicture({
  filename,
  url,
  onOpen,
  onError,
  className,
}: PictureProps & { className: string }) {
  return (
    <button
      type="button"
      aria-label={`Open ${filename}`}
      onClick={onOpen}
      className="block cursor-pointer overflow-hidden rounded-xl border border-foreground/10 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {/* The height is fixed, so a picture that loads late moves nothing in the chat. */}
      <img
        src={url}
        alt={filename}
        className={cn('w-auto max-w-72 object-cover object-top', className)}
        onError={onError}
      />
    </button>
  );
}

/** A small square, with the whole picture shown while it is pointed at. */
function SmallPicture({ filename, url, onOpen, onError }: PictureProps) {
  return (
    <HoverCard openDelay={200}>
      <HoverCardTrigger asChild>
        <img
          src={url}
          alt={filename}
          className="size-8 object-cover rounded cursor-pointer"
          onClick={onOpen}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpen();
            }
          }}
          onError={onError}
        />
      </HoverCardTrigger>
      <HoverCardContent className="w-auto max-w-72 p-0" side="top">
        <img
          src={url}
          alt={filename}
          className="max-w-72 max-h-72 w-auto h-auto object-contain rounded-[10px]"
          onError={onError}
        />
      </HoverCardContent>
    </HoverCard>
  );
}

function Picture({
  isLoading,
  hasError,
  largeClassName,
  ...picture
}: PictureProps & { isLoading: boolean; hasError: boolean; largeClassName: string | null }) {
  if (isLoading) {
    return (
      <div className="size-8 flex items-center justify-center bg-muted rounded">
        <Spinner className="size-4 text-muted-foreground" />
      </div>
    );
  }
  if (hasError) {
    return (
      <div
        className="size-8 flex items-center justify-center bg-muted/50 rounded border border-destructive/20"
        title="Failed to load image"
      >
        <ImageOff className="size-4 text-destructive/50" />
      </div>
    );
  }
  if (largeClassName) return <LargePicture {...picture} className={largeClassName} />;
  return <SmallPicture {...picture} />;
}

export function AgentImageItem({
  id,
  filename,
  url,
  isLoading = false,
  onRemove,
  allImages,
  imageIndex = 0,
  large = false,
}: AgentImageItemProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Use allImages if provided, otherwise create single-image array
  const images = allImages || [{ id, filename, url }];

  const handleImageError = () => {
    setHasError(true);
  };

  const openFullscreen = () => {
    setIsFullscreen(true);
  };

  const closeFullscreen = useCallback(() => {
    setIsFullscreen(false);
  }, []);

  const picture = { filename, url, onOpen: openFullscreen, onError: handleImageError };

  return (
    <>
      <div
        className="relative"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        role="none"
      >
        <Picture
          {...picture}
          isLoading={isLoading || !url}
          hasError={hasError}
          largeClassName={large ? (images.length > 1 ? 'h-24' : 'h-40') : null}
        />

        {onRemove && (
          <Button
            variant="ghost"
            size="icon"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            className={`absolute -top-1.5 -right-1.5 size-4 rounded-full bg-background border border-border
                       flex items-center justify-center transition-[opacity,transform] duration-150 ease-out active:scale-[0.97] z-10
                       ${isHovered ? 'opacity-100' : 'opacity-0'}`}
          >
            <X className="size-3" />
          </Button>
        )}
      </div>

      {isFullscreen && (
        <ImageFullscreen images={images} initialIndex={imageIndex} onClose={closeFullscreen} />
      )}
    </>
  );
}
