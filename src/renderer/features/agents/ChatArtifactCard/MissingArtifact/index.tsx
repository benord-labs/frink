import { Image as ImageIcon } from 'lucide-react';
import { AgentToolCall } from '../../ui/agent-tool-call';

/** Wording for an artifact whose files were cleaned up or never reached this machine. */
export const MISSING_ARTIFACT_TITLE = 'No longer on this computer';

/** A quiet row in place of pictures that can no longer be read. */
export function MissingArtifact() {
  return (
    <AgentToolCall
      icon={ImageIcon}
      title={MISSING_ARTIFACT_TITLE}
      isPending={false}
      isError={false}
      isNested
    />
  );
}
