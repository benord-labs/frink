import type { ReactElement } from 'react';
import { pictureCaption } from '../../../../../shared/lib/chat-artifacts/picture-caption';
import { type ChatArtifact, chatArtifactLabel } from '../../../../../shared/types/chat-artifacts';
import type { ReadImageFile } from '../../../../lib/code-editor/files/use-read-image-file';
import { GeneratedImage } from '../../ui/AgentImageGenerationTool/GeneratedImage';
import { MISSING_ARTIFACT_TITLE } from '../MissingArtifact';

type Props = {
  artifact: Extract<ChatArtifact, { kind: 'picture' }>;
  useReadImage: ReadImageFile;
};

/** A picture a helper made, and who made it, or one of the user's own files. */
export function PictureArtifact({ artifact, useReadImage }: Props): ReactElement {
  const { madeBy } = artifact;
  const caption = pictureCaption(artifact);
  return (
    <figure className="my-2 w-full max-w-90" aria-label={chatArtifactLabel(artifact)}>
      <GeneratedImage
        path={artifact.view.path}
        alt={madeBy ? `Picture made by ${madeBy}` : (caption ?? 'Picture')}
        useReadImage={useReadImage}
        errorTitle={MISSING_ARTIFACT_TITLE}
        errorSubtitle=""
        className="h-auto max-h-96 w-auto max-w-full border border-border/60"
      />
      {caption && (
        <figcaption className="mt-1.5 truncate text-xs text-muted-foreground">{caption}</figcaption>
      )}
    </figure>
  );
}
