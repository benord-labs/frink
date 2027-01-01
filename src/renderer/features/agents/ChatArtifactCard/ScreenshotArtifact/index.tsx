import type { ChatArtifact } from '../../../../../shared/types/chat-artifacts';
import type { ReadImageFile } from '../../../../lib/code-editor/files/use-read-image-file';
import { GeneratedImage } from '../../ui/AgentImageGenerationTool/GeneratedImage';
import { cn } from '../../../../lib/utils';
import { MISSING_ARTIFACT_TITLE } from '../MissingArtifact';
import { PictureFrame } from '../PictureFrame';

type Props = {
  artifact: Extract<ChatArtifact, { kind: 'screenshot' }>;
  caption: string;
  useReadImage: ReadImageFile;
  isLarge?: boolean;
};

/** The model-sized copy in chat; zoom reads the full-resolution file. */
export function ScreenshotArtifact({ artifact, caption, useReadImage, isLarge }: Props) {
  const image = (
    <GeneratedImage
      path={artifact.view.path}
      fullPath={artifact.full.path}
      alt={`Screenshot of ${artifact.page.title || caption}`}
      useReadImage={useReadImage}
      errorTitle={MISSING_ARTIFACT_TITLE}
      errorSubtitle=""
      className={cn(
        'w-full border border-border/60 object-cover object-top',
        isLarge ? 'h-full' : 'h-auto max-h-96',
      )}
    />
  );
  return isLarge ? (
    <PictureFrame file={artifact.view} useReadImage={useReadImage}>
      {image}
    </PictureFrame>
  ) : (
    image
  );
}
