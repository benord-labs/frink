import { Button } from '@benord-labs/frink-primitives';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { askedProject } from '../../../../shared/lib/permissions/question';
import { BROWSER_GRANT_TOOLS } from '../../../../shared/types/browser';
import { PATH_TOOLS, type PromptData } from '../../../../shared/types/permissions';
import type { ApprovalDecision, PermissionRequest } from '../../../hooks/usePermissionPrompts';
import { cn } from '../../../lib/utils';
import { DenyReasonBanner } from '../DenyReasonBanner';
import { buildFallbackRule } from '../RuleStringDropdown';
import { PromptActions } from './PromptActions';
import { PromptBody } from './PromptBody';

type FourButtonViewProps = {
  request: PermissionRequest & { prompt: PromptData };
  onApprove: (decision: ApprovalDecision) => void;
  onDeny: () => void;
  primaryCtaClassName?: string;
  paneLinkAccentClass?: string;
};

/** Where a key means something else: text being written, such as a chat message, or a button, which
 * takes Enter itself. */
const OWN_KEYS = 'input, textarea, button, [role="combobox"], [contenteditable="true"]';

/**
 * Renders the v2 permission prompt. Branches on tool type:
 *
 * - **File-op tools** (Read / Edit / Write / Delete / MultiEdit / NotebookEdit
 *   — see `PATH_TOOLS` in `src/shared/types/permissions.ts`): 3-button row
 *   `Deny / Allow this time / Allow {tool} for {project}`. The third button
 *   persists a tool-wide project-scope rule (just `Read`, `Edit`, etc. — no path
 *   content), and only renders when actionable. No rule-string dropdown —
 *   tool-wide is the only shape; power users add path rules via Settings.
 *
 * - **Everything else** (Bash, MCP, generic): `<PromptActions>` renders a
 *   vertical list — primary `Allow this time`, then "Always allow <rule ▾>" with
 *   `In this project` / `On this machine`, then a compact `Deny`. Body rendering
 *   (header label + command block) is extracted to `<PromptBody>`.
 */
export const FourButtonView = memo(function FourButtonView({
  request,
  onApprove,
  onDeny,
  primaryCtaClassName,
  paneLinkAccentClass,
}: FourButtonViewProps) {
  const prompt = request.prompt;
  const isFileOpTool = PATH_TOOLS.has(prompt.tool);
  const isBash = request.operation === 'bash';
  const projectDisplayName = askedProject(request.projectName);
  const hasProject = !!request.projectPath;
  const isPathInCurrentProject = prompt.pathLocation === 'in-current-project';
  const canPersistFileOp = isFileOpTool && hasProject && isPathInCurrentProject;

  // For file-op tools the rule is always tool-wide (just `Read`, `Edit`, etc.).
  // For Bash / MCP / other we fall back to the existing dropdown-driven behavior.
  const defaultRule = useMemo(() => {
    if (isFileOpTool) return prompt.tool;
    const suggested = prompt.suggestedRules;
    if (suggested && suggested.length > 0) return suggested[0];
    // MCP-prefix guard: `buildFallbackRule(mcp__server__tool, '')` produces
    // `mcp__server__tool()` (empty content) which `parseRule` rejects → the
    // rule silently drops at `persist-approved-rule.ts:49`. Pass the raw tool
    // name through so the fallback is at least parseable. Triggers only when
    // `checkMcp` fails to emit `suggestedRules` (malformed name).
    if (prompt.tool.startsWith('mcp__')) return prompt.tool;
    return buildFallbackRule(prompt.tool, request.path);
  }, [isFileOpTool, prompt.tool, prompt.suggestedRules, request.path]);

  // An empty (not absent) suggestion list is the dispatcher saying no rule can
  // express this call (a command, or a search a linked project's own rule asks
  // about), so a fabricated fallback would never match on replay.
  const canPersistRule = prompt.suggestedRules?.length !== 0;

  const [selectedRule, setSelectedRule] = useState(defaultRule);

  // Reset selection when the request changes (queue cycling) or tool branch flips.
  useEffect(() => {
    setSelectedRule(defaultRule);
  }, [defaultRule]);

  const handleApproveOnce = useCallback(() => onApprove({}), [onApprove]);
  const handleApproveProject = useCallback(
    () => onApprove({ scope: 'project', ruleString: selectedRule, ruleType: 'allow' }),
    [onApprove, selectedRule],
  );
  const handleApproveMachine = useCallback(
    () => onApprove({ scope: 'user', ruleString: selectedRule, ruleType: 'allow' }),
    [onApprove, selectedRule],
  );

  const isSend = prompt.tool === BROWSER_GRANT_TOOLS.send;

  // Keyboard:
  //   Enter  → primary action. For Bash / MCP / generic that's the
  //            least-permissive "Allow this time" (research: the fastest click
  //            should not grant a persistent rule — claude-code#36258). File-op
  //            keeps its persist primary (no machine option there).
  //   Escape → Deny.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // A key still held from the card before is no answer to this one.
      if (e.repeat) return;
      if (e.target instanceof HTMLElement && e.target.closest(OWN_KEYS)) return;

      if (e.key === 'Enter') {
        // A message in the owner's name goes on a press of its own button only.
        if (isSend) return;
        e.preventDefault();
        if (isFileOpTool && canPersistFileOp) handleApproveProject();
        else handleApproveOnce();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onDeny();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isSend, isFileOpTool, canPersistFileOp, handleApproveProject, handleApproveOnce, onDeny]);

  return (
    <>
      <PromptBody
        prompt={prompt}
        isBash={isBash}
        isPathInCurrentProject={isPathInCurrentProject}
        projectDisplayName={projectDisplayName}
        requestPath={request.path}
        paneLinkAccentClass={paneLinkAccentClass}
      />

      <DenyReasonBanner prompt={prompt} />

      {/* File-op tools persist a tool-wide rule via the single button below; the
          rule-string dropdown adds no value there. Bash / MCP / generic get
          <PromptActions> — a vertical list where the rule reads as the object
          of the "Always allow" action. */}
      {isFileOpTool ? (
        <div className="flex items-center justify-end gap-1.5 flex-wrap">
          <Button variant="ghost" size="sm" className="h-7 px-2.5 text-xs" onClick={onDeny}>
            Deny
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={handleApproveOnce}
          >
            Allow this time
          </Button>
          {/* Persistent button only renders when actionable. A disabled
              primary-styled button for outside / no-project paths reads as a
              "primary CTA you can't click" — hide instead. */}
          {canPersistFileOp && (
            <Button
              variant="primary"
              size="sm"
              className={cn('h-7 px-2.5 text-xs', primaryCtaClassName)}
              onClick={handleApproveProject}
            >
              Allow {prompt.tool} for {projectDisplayName}
            </Button>
          )}
        </div>
      ) : (
        <PromptActions
          prompt={prompt}
          rawInput={request.path}
          selectedRule={selectedRule}
          onChange={setSelectedRule}
          hasProject={hasProject}
          canPersistRule={canPersistRule}
          primaryCtaClassName={primaryCtaClassName}
          onDeny={onDeny}
          onApproveOnce={handleApproveOnce}
          onApproveProject={handleApproveProject}
          onApproveMachine={handleApproveMachine}
        />
      )}
    </>
  );
});
