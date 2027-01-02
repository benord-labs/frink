import { Globe } from 'lucide-react';
import type { ReactElement } from 'react';
import {
  type ChatArtifact,
  chatArtifactLabel,
  type PageRef,
} from '../../../../shared/types/chat-artifacts';
import { pageCaption } from '../../../../shared/lib/chat-artifacts/page-caption';
import type { ReadImageFile } from '../../../lib/code-editor/files/use-read-image-file';
import { cn } from '../../../lib/utils';
import { ArtifactIssues } from './ArtifactIssues';
import { ContactSheetArtifact } from './ContactSheetArtifact';
import { PictureArtifact } from './PictureArtifact';
import { ProofArtifact } from './ProofArtifact';
import { ScreenshotArtifact } from './ScreenshotArtifact';

type Props = {
  artifact: ChatArtifact;
  useReadImage: ReadImageFile;
  /** As wide as the reply, for the one picture a finished turn leads with. */
  isLarge?: boolean;
};
type PageArtifact = Extract<ChatArtifact, { page: PageRef }>;
type BodyProps = Omit<Props, 'artifact'> & { artifact: PageArtifact; caption: string };

function ArtifactBody({ artifact, caption, useReadImage, isLarge }: BodyProps) {
  switch (artifact.kind) {
    case 'screenshot':
      return (
        <ScreenshotArtifact
          artifact={artifact}
          caption={caption}
          useReadImage={useReadImage}
          isLarge={isLarge}
        />
      );
    case 'proof':
      return <ProofArtifact artifact={artifact} useReadImage={useReadImage} />;
    case 'contact-sheet':
      return <ContactSheetArtifact artifact={artifact} useReadImage={useReadImage} />;
    case 'recording':
      return null;
  }
}

/** A picture for this chat: one a Frink tool took of a page, with any page trouble, or one a helper made. */
export function ChatArtifactCard({
  artifact,
  useReadImage,
  isLarge = false,
}: Props): ReactElement | null {
  if (artifact.kind === 'recording') return null;
  if (artifact.kind === 'picture') {
    return <PictureArtifact artifact={artifact} useReadImage={useReadImage} isLarge={isLarge} />;
  }
  const caption = pageCaption(artifact.page.url);
  return (
    <figure
      className={cn('my-2 w-full', !isLarge && 'max-w-90')}
      aria-label={chatArtifactLabel(artifact)}
    >
      <ArtifactBody
        artifact={artifact}
        caption={caption}
        useReadImage={useReadImage}
        isLarge={isLarge}
      />
      <figcaption className="mt-1.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <Globe className="size-3 shrink-0" aria-hidden="true" />
        <span className="truncate" title={artifact.page.title || artifact.page.url}>
          {caption}
        </span>
      </figcaption>
      {'issues' in artifact && artifact.issues && <ArtifactIssues issues={artifact.issues} />}
    </figure>
  );
}
