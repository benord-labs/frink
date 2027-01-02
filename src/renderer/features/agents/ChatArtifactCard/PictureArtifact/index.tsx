import type { ReactElement } from 'react';
import { pictureCaption } from '../../../../../shared/lib/chat-artifacts/picture-caption';
import { type ChatArtifact, chatArtifactLabel } from '../../../../../shared/types/chat-artifacts';
import type { ReadImageFile } from '../../../../lib/code-editor/files/use-read-image-file';
import { GeneratedImage } from '../../ui/AgentImageGenerationTool/GeneratedImage';
import { cn } from '../../../../lib/utils';
import { MISSING_ARTIFACT_TITLE } from '../MissingArtifact';
import { PictureFrame } from '../PictureFrame';

type Props = {
  artifact: Extract<ChatArtifact, { kind: 'picture' }>;
  useReadImage: ReadImageFile;
  isLarge?: boolean;
};

/** A picture a helper made, and who made it, or one of the user's own files. */
export function PictureArtifact({ artifact, useReadImage, isLarge }: Props): ReactElement {
  const { madeBy } = artifact;
  const caption = pictureCaption(artifact);
  const image = (
    <GeneratedImage
      path={artifact.view.path}
      alt={madeBy ? `Picture made by ${madeBy}` : (caption ?? 'Picture')}
      useReadImage={useReadImage}
      errorTitle={MISSING_ARTIFACT_TITLE}
      errorSubtitle=""
      className={cn(
        'border border-border/60',
        isLarge ? 'h-full w-full' : 'h-auto max-h-96 w-auto max-w-full',
      )}
    />
  );
  return (
    <figure
      className={cn('my-2 w-full', !isLarge && 'max-w-90')}
      aria-label={chatArtifactLabel(artifact)}
    >
      {isLarge ? (
        <PictureFrame file={artifact.view} useReadImage={useReadImage}>
          {image}
        </PictureFrame>
      ) : (
        image
      )}
      {caption && (
        <figcaption className="mt-1.5 truncate text-xs text-muted-foreground">{caption}</figcaption>
      )}
    </figure>
  );
}
