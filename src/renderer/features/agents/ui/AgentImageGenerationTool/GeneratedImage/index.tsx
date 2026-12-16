import { Image as ImageIcon } from 'lucide-react';
import { useState } from 'react';
import type { ReadImageFile } from '../../../../../lib/code-editor/files/use-read-image-file';
import { cn } from '../../../../../lib/utils';
import { AgentToolCall } from '../../agent-tool-call';
import { ImageFullscreen } from '../../ImageFullscreen';
import { ImagePlaceholder } from '../ImagePlaceholder';

type GeneratedImageProps = {
  path: string;
  alt: string;
  useReadImage: ReadImageFile;
  /** A larger copy, read only once the image is zoomed. */
  fullPath?: string;
  /** Replace the read error's own wording. */
  errorTitle?: string;
  errorSubtitle?: string;
  className?: string;
};

type ZoomedImageProps = {
  path: string;
  alt: string;
  fallbackUrl: string;
  useReadImage: ReadImageFile;
  onClose: () => void;
};

/** Opens on the copy already shown and swaps in the larger file once it has loaded. */
function ZoomedImage({ path, alt, fallbackUrl, useReadImage, onClose }: ZoomedImageProps) {
  const { dataUrl } = useReadImage(path);
  return (
    <ImageFullscreen
      images={[{ id: path, filename: alt, url: dataUrl ?? fallbackUrl }]}
      onClose={onClose}
    />
  );
}

/** The saved file, read back as a data URL; the transcript never carries the bitmap itself. */
export function GeneratedImage({
  path,
  alt,
  useReadImage,
  fullPath,
  errorTitle,
  errorSubtitle,
  className,
}: GeneratedImageProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const { dataUrl, error } = useReadImage(path);
  if (error) {
    return (
      <AgentToolCall
        icon={ImageIcon}
        title={errorTitle ?? 'Generated image'}
        subtitle={errorSubtitle ?? error.message}
        isPending={false}
        isError
        isNested
      />
    );
  }
  if (!dataUrl) return <ImagePlaceholder />;
  return (
    <>
      <img
        src={dataUrl}
        alt={alt}
        className={cn('h-72 w-auto max-w-full rounded-md object-contain cursor-zoom-in', className)}
        tabIndex={0}
        onClick={() => setIsFullscreen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setIsFullscreen(true);
          }
        }}
      />
      {isFullscreen && (
        <ZoomedImage
          path={fullPath ?? path}
          alt={alt}
          fallbackUrl={dataUrl}
          useReadImage={useReadImage}
          onClose={() => setIsFullscreen(false)}
        />
      )}
    </>
  );
}
