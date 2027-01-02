import { memo } from 'react';
import { frinkToolPartName } from '../../../../../shared/lib/mcp-tool-name';
import { isPermissionPresentation } from '../../../../../shared/lib/permissions/presentation';
import { permissionKind } from '../../../../../shared/lib/permissions/question';
import type { PromptData } from '../../../../../shared/types/permissions';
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

const CUSTOM_NODE_REGISTRATION_TOOL = frinkToolPartName('frink_register_node');

/** What the card asks, in words, and below it what a yes would run, change or send. */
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
    <PromptContent
      kind={kind}
      prompt={prompt}
      isPathInCurrentProject={isPathInCurrentProject}
      projectDisplayName={projectDisplayName}
      requestPath={requestPath}
      paneLinkAccentClass={paneLinkAccentClass}
    />
  );
});
