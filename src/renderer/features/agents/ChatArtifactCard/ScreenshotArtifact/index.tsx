import type { ChatArtifact } from '../../../../../shared/types/chat-artifacts';
import type { ReadImageFile } from '../../../../lib/code-editor/files/use-read-image-file';
import { GeneratedImage } from '../../ui/AgentImageGenerationTool/GeneratedImage';
import { MISSING_ARTIFACT_TITLE } from '../MissingArtifact';

type Props = {
  artifact: Extract<ChatArtifact, { kind: 'screenshot' }>;
  caption: string;
  useReadImage: ReadImageFile;
};

/** The model-sized copy in chat; zoom reads the full-resolution file. */
export function ScreenshotArtifact({ artifact, caption, useReadImage }: Props) {
  return (
    <GeneratedImage
      path={artifact.view.path}
      fullPath={artifact.full.path}
      alt={`Screenshot of ${artifact.page.title || caption}`}
      useReadImage={useReadImage}
      errorTitle={MISSING_ARTIFACT_TITLE}
      errorSubtitle=""
      className="h-auto max-h-96 w-full border border-border/60 object-cover object-top"
    />
  );
}
