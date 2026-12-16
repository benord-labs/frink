import { memo, useMemo } from 'react';
import {
  friendlyMcpName,
  frinkToolPartName,
  parseMcpToolFullName,
} from '../../../../../shared/lib/mcp-tool-name';
import { isPermissionPresentation } from '../../../../../shared/lib/permissions/presentation';
import { BROWSER_GRANT_TOOLS } from '../../../../../shared/types/browser';
import type { PromptData } from '../../../../../shared/types/permissions';
import { cn } from '../../../../lib/utils';
import { CustomNodeRegistrationPreview } from './CustomNodeRegistrationPreview';
import { PromptContent, type PromptKind } from './PromptContent';

type PromptBodyProps = {
  prompt: PromptData;
  isBash: boolean;
  isFileOpTool: boolean;
  isPathInCurrentProject: boolean;
  projectDisplayName: string;
  requestPath: string;
  paneLinkAccentClass?: string;
};

type PromptKindFlags = {
  isBash: boolean;
  isBrowser: boolean;
  isFileOpTool: boolean;
  isFlowPatch: boolean;
  isMcp: boolean;
};

const PROMPT_HEADER_LABELS: Record<PromptKind, string> = {
  bash: 'Bash',
  browser: 'Browser',
  file: 'File',
  flow: 'Flow',
  mcp: 'MCP',
  tool: 'Tool',
};

const CUSTOM_NODE_REGISTRATION_TOOL = frinkToolPartName('frink_register_node');
const BROWSER_GRANT_TOOL_NAMES: ReadonlySet<string> = new Set(Object.values(BROWSER_GRANT_TOOLS));

function promptKind({
  isBash,
  isBrowser,
  isFileOpTool,
  isFlowPatch,
  isMcp,
}: PromptKindFlags): PromptKind {
  if (isBash) return 'bash';
  if (isBrowser) return 'browser';
  if (isFileOpTool) return 'file';
  if (isFlowPatch) return 'flow';
  if (isMcp) return 'mcp';
  return 'tool';
}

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
  isFileOpTool,
  isPathInCurrentProject,
  projectDisplayName,
  requestPath,
  paneLinkAccentClass,
}: PromptBodyProps) {
  const isMcp = prompt.tool.startsWith('mcp__');
  const parsedMcpName = isMcp ? parseMcpToolFullName(prompt.tool) : null;
  const isFlowPatch = parsedMcpName?.toolName === 'frink_flows_patch';
  const registrationPresentation =
    prompt.tool === CUSTOM_NODE_REGISTRATION_TOOL && isPermissionPresentation(prompt.presentation)
      ? prompt.presentation
      : null;
  const kind = promptKind({
    isBash,
    isBrowser: BROWSER_GRANT_TOOL_NAMES.has(prompt.tool),
    isFileOpTool,
    isFlowPatch,
    isMcp,
  });
  const showHeader = kind !== 'flow';

  const mcpFriendlyName = useMemo(
    () => (kind === 'mcp' ? friendlyMcpName(prompt.tool) : null),
    [kind, prompt.tool],
  );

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
          mcpFriendlyName={mcpFriendlyName}
        />
      </div>
    </div>
  );
});
