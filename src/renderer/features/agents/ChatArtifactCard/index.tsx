import { Globe } from 'lucide-react';
import type { ReactElement } from 'react';
import { type ChatArtifact, chatArtifactLabel } from '../../../../shared/types/chat-artifacts';
import { pageCaption } from '../../../lib/chat-artifacts/page-caption';
import type { ReadImageFile } from '../../../lib/code-editor/files/use-read-image-file';
import { ArtifactIssues } from './ArtifactIssues';
import { ContactSheetArtifact } from './ContactSheetArtifact';
import { ProofArtifact } from './ProofArtifact';
import { ScreenshotArtifact } from './ScreenshotArtifact';

type Props = { artifact: ChatArtifact; useReadImage: ReadImageFile };

function ArtifactBody({ artifact, caption, useReadImage }: Props & { caption: string }) {
  switch (artifact.kind) {
    case 'screenshot':
      return (
        <ScreenshotArtifact artifact={artifact} caption={caption} useReadImage={useReadImage} />
      );
    case 'proof':
      return <ProofArtifact artifact={artifact} useReadImage={useReadImage} />;
    case 'contact-sheet':
      return <ContactSheetArtifact artifact={artifact} useReadImage={useReadImage} />;
    case 'recording':
      return null;
  }
}

/** A picture a Frink tool took for this chat: the image, the page it shows, and any page trouble. */
export function ChatArtifactCard({ artifact, useReadImage }: Props): ReactElement | null {
  if (artifact.kind === 'recording') return null;
  const caption = pageCaption(artifact.page.url);
  return (
    <figure className="my-2 w-full max-w-90" aria-label={chatArtifactLabel(artifact)}>
      <ArtifactBody artifact={artifact} caption={caption} useReadImage={useReadImage} />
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
