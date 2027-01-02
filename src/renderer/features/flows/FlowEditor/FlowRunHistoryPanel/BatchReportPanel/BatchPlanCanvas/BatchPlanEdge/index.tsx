/**
 * Custom React Flow edge for the batch DAG plan canvas.
 *
 * Simplified version of FlowGraphEdge — no insert button, no back-edge routing.
 * Shows an inline delete confirmation on hover/select (same pendingDelete pattern
 * as FlowGraphEdge to keep UX consistent).
 *
 * data.editable — hides delete controls when false (edge targets a non-pending stage).
 * data.onDelete — called when the user confirms deletion.
 */

import {
  BaseEdge,
  type Edge,
  EdgeLabelRenderer,
  type EdgeProps,
  getBezierPath,
} from '@xyflow/react';
import type { ReactElement } from 'react';
import { EdgeRemoveControl } from '../../../../EdgeRemoveControl';
import { useEdgeHover } from '../../../../hooks/use-edge-hover';

export type BatchPlanEdgeData = {
  onDelete?: () => void;
  editable?: boolean;
};

/** Full edge type for this component — `EdgeProps` is parameterized by `Edge`, not `data` alone. */
type BatchPlanEdgeType = Edge<BatchPlanEdgeData>;

export function BatchPlanEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  selected,
  data,
}: EdgeProps<BatchPlanEdgeType>): ReactElement {
  const isEditable = data?.editable !== false;

  const { isActive, pendingDelete, setPendingDelete, hoverProps } = useEdgeHover(selected);

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const showControls = isActive && isEditable && data?.onDelete;

  return (
    <g {...hoverProps}>
      <BaseEdge
        id={id}
        path={edgePath}
        style={style}
        markerEnd={markerEnd}
        className="react-flow__edge-path"
        interactionWidth={28}
      />
      {showControls ? (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan flex items-center gap-0.5 rounded-md border border-border bg-card shadow-md"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: 'all',
            }}
            {...hoverProps}
          >
            <EdgeRemoveControl
              noun="dependency"
              pending={pendingDelete}
              onPendingChange={setPendingDelete}
              onConfirm={() => data?.onDelete?.()}
            />
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </g>
  );
}
