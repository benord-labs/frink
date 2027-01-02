import type { ReactElement } from 'react';
import type { ReadImageFile } from '../../../../lib/code-editor/files/use-read-image-file';
import { steerInputSchema } from '../../../../lib/agent-chat/steer/steer-input';
import type { MessagePart } from '../../stores/message-store';
import { MissingArtifact } from '../../ChatArtifactCard/MissingArtifact';
import { AgentImageItem } from '../agent-image-item';
import { AgentUserMessageBubble } from '../agent-user-message-bubble';

type Props = { part: MessagePart; useReadImage: ReadImageFile };

function SteeredPicture({ path, useReadImage }: { path: string; useReadImage: ReadImageFile }) {
  const { dataUrl, error } = useReadImage(path);
  if (error) return <MissingArtifact />;
  return dataUrl ? <AgentImageItem id={path} filename="image" url={dataUrl} large /> : null;
}

/** A message sent while the agent worked, drawn like any other of the user's. It stands where it was
 * sent: no provider says when the agent read it. */
export function SteeredMessage({ part, useReadImage }: Props): ReactElement | null {
  const input = steerInputSchema.safeParse(part.input).data;
  if (!input) return null;
  return (
    <div className="my-3 flex flex-col items-end gap-1.5">
      <span className="px-1 text-xs text-muted-foreground">Steered</span>
      {input.pictures.length > 0 && (
        <div className="flex flex-wrap justify-end gap-1.5">
          {input.pictures.map((path, i) => (
            <SteeredPicture key={`${i}-${path}`} path={path} useReadImage={useReadImage} />
          ))}
        </div>
      )}
      <div className="w-full">
        {/* Its own id, which search finds it by: the reply's id is for the reply's words. */}
        <AgentUserMessageBubble messageId={part.toolCallId ?? ''} textContent={input.text} />
      </div>
    </div>
  );
}
