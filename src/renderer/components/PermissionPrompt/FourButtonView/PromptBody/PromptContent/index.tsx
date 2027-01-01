import { memo, type ReactElement } from 'react';
import { writtenSchema, writtenText } from '../../../../../../shared/lib/browser/written';
import type { QuestionPart } from '../../../../../../shared/lib/permissions/mcp-question';
import {
  type PermissionKind,
  permissionQuestion,
} from '../../../../../../shared/lib/permissions/question';
import type { PromptData } from '../../../../../../shared/types/permissions';
import { cn } from '../../../../../lib/utils';
import { FlowPatchSummary } from '../FlowPatchSummary';

type Props = {
  kind: PermissionKind;
  prompt: PromptData;
  isPathInCurrentProject: boolean;
  projectDisplayName: string;
  requestPath: string;
  paneLinkAccentClass?: string;
};

function RequestPath({ value }: { value: string }): ReactElement | null {
  if (!value) return null;
  return (
    <p className="text-[10px] text-muted-foreground mt-0.5 overflow-x-auto whitespace-nowrap">
      {value}
    </p>
  );
}

function Part({
  part: { text, as, title },
  projectClass,
}: {
  part: QuestionPart;
  projectClass: string;
}): ReactElement {
  switch (as) {
    case 'strong':
      return <strong>{text}</strong>;
    case 'project':
      return <span className={cn('font-mono', projectClass)}>{text}</span>;
    case 'server':
      return (
        <code className="ml-1 text-[10px] font-mono text-muted-foreground" title={title}>
          {text.trim()}
        </code>
      );
    case undefined:
      return <>{text}</>;
  }
}

function CommandPrompt({ command }: { command: string }): ReactElement {
  return (
    <pre className="mt-1.5 text-xs font-mono text-foreground bg-muted rounded px-2 py-1.5 max-h-28 overflow-y-auto whitespace-pre-wrap wrap-break-word leading-relaxed">
      {command}
    </pre>
  );
}

/** The words a yes would send, whole; nothing for any other request. */
function WrittenWords({ input }: { input: PromptData['input'] }): ReactElement | null {
  const { data } = writtenSchema.safeParse(input);
  if (!data) return null;
  return (
    <p className="mt-1.5 max-h-60 overflow-y-auto whitespace-pre-wrap wrap-break-word rounded bg-muted px-2 py-1.5 text-xs leading-relaxed text-foreground select-text">
      {writtenText(data)}
    </p>
  );
}

export const PromptContent = memo(function PromptContent({
  kind,
  prompt,
  isPathInCurrentProject,
  projectDisplayName,
  requestPath,
  paneLinkAccentClass,
}: Props): ReactElement {
  if (kind === 'flow') return <FlowPatchSummary input={prompt.input} />;
  const question = permissionQuestion({
    kind,
    tool: prompt.tool,
    path: requestPath,
    project: isPathInCurrentProject ? projectDisplayName : null,
  });
  return (
    <>
      <p className="text-sm text-foreground leading-snug">
        {question.map((part) => (
          <Part key={part.text} part={part} projectClass={paneLinkAccentClass ?? 'text-primary'} />
        ))}
      </p>
      {(kind === 'bash' || kind === 'tool') && requestPath && (
        <CommandPrompt command={requestPath} />
      )}
      {kind === 'browser' && <WrittenWords input={prompt.input} />}
      {kind === 'file' && <RequestPath value={requestPath} />}
    </>
  );
});
