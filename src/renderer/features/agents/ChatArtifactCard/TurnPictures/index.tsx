import { useState } from 'react';
import { leadPicture } from '../../../../../shared/lib/chat-artifacts/turn-pictures';
import {
  type ArtifactFile,
  type ChatArtifact,
  chatArtifactLabel,
} from '../../../../../shared/types/chat-artifacts';
import type { ReadImageFile } from '../../../../lib/code-editor/files/use-read-image-file';
import { cn } from '../../../../lib/utils';
import { ChatArtifactCard } from '../index';

type Props = { pictures: ChatArtifact[]; useReadImage: ReadImageFile };

/** The one file that stands for a picture in the small row. */
function smallFile(picture: ChatArtifact): ArtifactFile | null {
  switch (picture.kind) {
    case 'proof':
      return picture.after;
    case 'contact-sheet':
      return picture.cells[0]?.view ?? null;
    case 'recording':
      return null;
    default:
      return picture.view;
  }
}

function SmallPicture({
  picture,
  file,
  isShown,
  onPress,
  useReadImage,
}: {
  picture: ChatArtifact;
  file: ArtifactFile;
  isShown: boolean;
  onPress: () => void;
  useReadImage: ReadImageFile;
}) {
  const { dataUrl, error } = useReadImage(file.path);
  const label = chatArtifactLabel(picture);
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={isShown}
      title={error ? `${label} (no longer on this computer)` : label}
      onClick={onPress}
      className={cn(
        'h-14 w-20 shrink-0 cursor-pointer overflow-hidden rounded-md bg-foreground/[0.06] ring-1 ring-border/60',
        isShown ? 'ring-2 ring-muted-foreground/60' : 'opacity-80 hover:opacity-100',
      )}
    >
      {dataUrl && (
        <img src={dataUrl} alt="" className="h-full w-full object-cover object-left-top" />
      )}
    </button>
  );
}

/** A finished turn's pictures: what it made shown large, the others small below, one press away.
 *  Websites it only looked at stay small until pressed. */
export function TurnPictures({ pictures, useReadImage }: Props) {
  const [pressed, setPressed] = useState<string | null>(null);
  const [only] = pictures;
  const lead = leadPicture(pictures);
  if (only && pictures.length === 1) {
    return <ChatArtifactCard artifact={only} useReadImage={useReadImage} isLarge={lead !== null} />;
  }
  const shown = pictures.find(({ id }) => id === pressed) ?? lead;
  return (
    <div>
      {shown && (
        <ChatArtifactCard key={shown.id} artifact={shown} useReadImage={useReadImage} isLarge />
      )}
      <div className="my-2 flex flex-wrap gap-1.5">
        {pictures.map((picture) => {
          const file = smallFile(picture);
          if (!file) return null;
          const isShown = picture === shown;
          return (
            <SmallPicture
              key={picture.id}
              picture={picture}
              file={file}
              isShown={isShown}
              // Pressing the one on show puts a looked-at website away again.
              onPress={() => setPressed(isShown ? null : picture.id)}
              useReadImage={useReadImage}
            />
          );
        })}
      </div>
    </div>
  );
}
