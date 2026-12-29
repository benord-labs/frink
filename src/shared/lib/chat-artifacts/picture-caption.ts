import type { ChatArtifact } from '../../types/chat-artifacts';

/** The words under a picture: its own, else who made it; undefined when there are none. */
export function pictureCaption({
  caption,
  madeBy,
}: Pick<Extract<ChatArtifact, { kind: 'picture' }>, 'caption' | 'madeBy'>): string | undefined {
  return caption ?? (madeBy && `Made by ${madeBy}`);
}
