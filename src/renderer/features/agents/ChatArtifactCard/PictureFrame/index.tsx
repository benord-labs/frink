import type { ReactNode } from 'react';
import type { ArtifactFile } from '../../../../../shared/types/chat-artifacts';
import type { ReadImageFile } from '../../../../lib/code-editor/files/use-read-image-file';

/** The tallest a large picture gets, so the answer under it stays in sight. */
const MAX_HEIGHT_REM = 26;

type Props = { file: ArtifactFile; useReadImage: ReadImageFile; children: ReactNode };

/** Holds a large picture's place before its file is read, so the chat doesn't jump. A file that is
 *  gone leaves only its line of words. */
export function PictureFrame({ file, useReadImage, children }: Props) {
  const { error } = useReadImage(file.path);
  if (error) return children;
  const ratio = file.width / Math.max(file.height, 1);
  return (
    <div
      className="max-w-full overflow-hidden rounded-md"
      style={{ aspectRatio: ratio, width: `min(${MAX_HEIGHT_REM * ratio}rem, ${file.width}px)` }}
    >
      {children}
    </div>
  );
}
