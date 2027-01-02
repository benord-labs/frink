/**
 * Shared layout and helpers for block config forms.
 */

import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import type { FlowBlockType } from '../../../../../shared/lib/block-registry';
import { isPlainObject } from '../../../../../shared/lib/case-converter';
import type { RunCommandExpectedOutputs } from '../../../../../shared/lib/output-schemas';
import type { FlowNode } from '../../../../../shared/lib/validate-flow-graph';
import type { NodeVariables } from '../../../../../shared/lib/validate-flow-templates';
import type { FlowSettings } from '../../../../../shared/types/flow';
import { Label } from '../../../../components/ui/label';
import { TemplateHighlightContainer } from './shared/TemplateHighlightContainer';

export { isProjectRow } from '../is-project-row';

/**
 * Upstream graph context shared by block config forms — the trigger type and the
 * predecessor chain that AvailableVariables and template hints render from.
 */
export type UpstreamContextProps = {
  /** Block type of the flow's trigger node (used to conditionally show execution context options). */
  triggerBlockType?: FlowBlockType;
  /** Block type of the immediate predecessor node (single-hop). Used by AvailableVariables. */
  predecessorBlockType?: string | null;
  /** Block type two hops upstream. Used by AvailableVariables when predecessor is fan_out. */
  predecessorOfPredecessorBlockType?: string | null;
  /** Declared outputs from the immediate predecessor run_command, if any. */
  predecessorExpectedOutputs?: RunCommandExpectedOutputs | null;
  /** Declared outputs from two hops upstream (for condition passthrough). */
  predecessorOfPredecessorExpectedOutputs?: RunCommandExpectedOutputs | null;
  /**
   * Nearest ancestor fan_out node — present when the selected node is inside a fan_out body chain.
   * Used to render the `{{loop.*}}` section in AvailableVariables.
   */
  ancestorFanOut?: { fanOutNodeId: string; fanOutSourceBlockType: string | null } | null;
  /** Canonical template variables for the selected node (from `computeNodeVariables`). */
  nodeVariables?: NodeVariables | null;
};

/**
 * Common props for project-scoped block config forms (start_task, run_command):
 * the node, flow-level defaults, upstream context, and patch callbacks.
 */
export type ProjectNodeConfigProps = UpstreamContextProps & {
  node: FlowNode;
  flowSettings?: FlowSettings;
  onPatchLabel: (patch: { label?: string }) => void;
  onConfigPatch: (config: Record<string, unknown>) => void;
  /** Opens flow settings focused on the Project field (project-field CTA when nothing is inherited). */
  onOpenFlowSettings?: () => void;
};

/** Normalized `node.config` object for form reads (empty object when missing). */
export function cfg(node: FlowNode): Record<string, unknown> {
  const c = node.config;
  return c && typeof c === 'object' && !Array.isArray(c) ? (c as Record<string, unknown>) : {};
}

/** A JSON object config field as editable text, or empty when it isn't a plain object. */
export function jsonObjectText(node: FlowNode, field: string): string {
  const value = cfg(node)[field];
  if (!isPlainObject(value)) return '';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return '';
  }
}

type FieldRowProps = {
  /** Associates the label with the control `id` (hint/error suffixes use this value). */
  htmlFor?: string;
  label: string;
  children: ReactNode;
  hint?: string;
  error?: string | null;
};

export function FieldRow({ htmlFor, label, children, hint, error }: FieldRowProps): ReactElement {
  const hintId =
    htmlFor !== undefined && hint !== undefined && hint !== '' ? `${htmlFor}-hint` : undefined;
  const errorId =
    htmlFor !== undefined && error !== undefined && error !== null && error !== ''
      ? `${htmlFor}-error`
      : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  let enhancedChild = children;
  if (htmlFor !== undefined && Children.count(children) === 1) {
    const onlyChild = Children.only(children);
    if (isValidElement(onlyChild)) {
      const isHighlight =
        onlyChild.type === TemplateHighlightContainer ||
        (onlyChild.type as { displayName?: string } | undefined)?.displayName ===
          'TemplateHighlightContainer';
      if (isHighlight) {
        enhancedChild = cloneElement(
          onlyChild as ReactElement<{ textareaId?: string }>,
          {
            textareaId: htmlFor,
            'aria-invalid': error ? true : undefined,
            ...(describedBy !== undefined ? { 'aria-describedby': describedBy } : {}),
          } as Record<string, unknown>,
        );
      } else {
        enhancedChild = cloneElement(onlyChild, {
          id: (onlyChild.props as { id?: string }).id ?? htmlFor,
          'aria-invalid': error ? true : undefined,
          ...(describedBy !== undefined ? { 'aria-describedby': describedBy } : {}),
        } as Partial<unknown>);
      }
    }
  }

  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </Label>
      {enhancedChild}
      {hint ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
