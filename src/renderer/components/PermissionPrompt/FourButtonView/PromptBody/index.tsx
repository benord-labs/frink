import { memo } from 'react';
import { frinkToolPartName } from '../../../../../shared/lib/mcp-tool-name';
import { isPermissionPresentation } from '../../../../../shared/lib/permissions/presentation';
import {
  type PermissionKind,
  permissionKind,
} from '../../../../../shared/lib/permissions/question';
import type { PromptData } from '../../../../../shared/types/permissions';
import { cn } from '../../../../lib/utils';
import { CustomNodeRegistrationPreview } from './CustomNodeRegistrationPreview';
import { PromptContent } from './PromptContent';

type PromptBodyProps = {
  prompt: PromptData;
  isBash: boolean;
  isPathInCurrentProject: boolean;
  projectDisplayName: string;
  requestPath: string;
  paneLinkAccentClass?: string;
};

const PROMPT_HEADER_LABELS: Record<PermissionKind, string> = {
  bash: 'Bash',
  browser: 'Browser',
  file: 'File',
  flow: 'Flow',
  mcp: 'MCP',
  tool: 'Tool',
};

const CUSTOM_NODE_REGISTRATION_TOOL = frinkToolPartName('frink_register_node');

/**
 * Header label + body line for the 4-button permission prompt. Branches on
 * tool type:
 *   - File-op  → "Allow <tool> in <project>?"
 *   - MCP      → "Agent wants to use <FriendlyName> (<server>)"
 *   - Bash etc → the command in a bounded, scrollable `<pre>` (full command,
 *                wraps; no truncation)
 */
export const PromptBody = memo(function PromptBody({
  prompt,
  isBash,
  isPathInCurrentProject,
  projectDisplayName,
  requestPath,
  paneLinkAccentClass,
}: PromptBodyProps) {
  const registrationPresentation =
    prompt.tool === CUSTOM_NODE_REGISTRATION_TOOL && isPermissionPresentation(prompt.presentation)
      ? prompt.presentation
      : null;
  const kind = permissionKind(prompt.tool, isBash);
  const showHeader = kind !== 'flow';

  if (registrationPresentation) {
    return (
      <div className="flex items-start gap-2">
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium py-0.5 shrink-0">
          Custom node
        </span>
        <div className="min-w-0 flex-1">
          <CustomNodeRegistrationPreview presentation={registrationPresentation} />
        </div>
      </div>
    );
  }

  return (
    <div className={cn('flex items-start', showHeader && 'gap-2')}>
      {showHeader ? (
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium py-0.5 shrink-0">
          {PROMPT_HEADER_LABELS[kind]}
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        <PromptContent
          kind={kind}
          prompt={prompt}
          isPathInCurrentProject={isPathInCurrentProject}
          projectDisplayName={projectDisplayName}
          requestPath={requestPath}
          paneLinkAccentClass={paneLinkAccentClass}
        />
      </div>
    </div>
  );
});
