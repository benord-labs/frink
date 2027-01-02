/**
 * Builds a React Flow graph (nodes + edges) from a flat list of BatchStageDetail records.
 *
 * Uses dagre for TB layout with compact dimensions suited to the 380px-wide BatchReportPanel.
 * Pure function — no side effects. Memoize callers on topology key, not the full stage objects,
 * so status-only changes update node data without triggering a dagre re-layout.
 */

import type { Edge, Node } from '@xyflow/react';
import type { BatchStageDetail } from '../../../../../../../shared/types/flows/flow-batch';
import { computeTopologyKey, layoutStages, stageDependencyEdges } from '../batch-stage-graph';
import { getEdgeStrokeColor } from '../stage-status-styles';
import type { BatchPlanEdgeData } from './BatchPlanEdge';
import {
  BATCH_DAGRE_OPTS,
  BATCH_NODE_HEIGHT,
  BATCH_NODE_WIDTH,
  NON_SOURCE_STATUSES,
} from './constants';

export type BatchStageNodeData = {
  stage: BatchStageDetail;
  isSelected: boolean;
  onSelect: (stageId: string | null) => void;
  /** Opens the stage's latest agent chat. Undefined when stage has no dispatched run with a chat. */
  onOpenChat?: (chatId: string) => void;
  /** Whether this stage's source handle (bottom) is interactive for creating new dep edges. */
  sourceEditable: boolean;
  /** Whether this stage's target handle (top) is interactive for receiving new dep edges. */
  targetEditable: boolean;
};

type BatchPlanGraph = {
  nodes: Node<BatchStageNodeData>[];
  edges: Edge<BatchPlanEdgeData>[];
  /**
   * Stable key representing the DAG topology (node IDs + dependency IDs only).
   * Callers should use this as the `useMemo` dependency instead of the full stages array
   * so status-only changes do not trigger dagre re-layout.
   */
  topologyKey: string;
};

/**
 * Converts BatchStageDetail[] into React Flow nodes and edges.
 *
 * @param stages - Flat list of stages from listBatchStages
 * @param selectedStageId - Currently selected stage (for node highlight)
 * @param onSelectStage - Callback when a node is clicked (single-click selection)
 * @param onOpenChat - Callback to navigate to a stage's agent chat (double-click or icon click)
 * @param localDeps - Optional local dep overrides for editing mode. When provided, edges and
 *   topology key derive from localDeps rather than stage.depends_on_stage_ids.
 * @param onDeleteEdge - Optional callback for edge deletion (editing mode only).
 */
export function buildBatchPlanGraph(
  stages: BatchStageDetail[],
  selectedStageId: string | null,
  onSelectStage: (stageId: string | null) => void,
  onOpenChat?: (chatId: string) => void,
  localDeps?: Map<string, string[]>,
  onDeleteEdge?: (sourceId: string, targetId: string) => void,
): BatchPlanGraph {
  const topologyKey = computeTopologyKey(stages, localDeps);

  if (stages.length === 0) {
    return { nodes: [], edges: [], topologyKey };
  }

  const pendingStageIds = new Set(stages.filter((s) => s.status === 'pending').map((s) => s.id));

  const validEdges = stageDependencyEdges(stages, localDeps);
  const positions = layoutStages(stages, validEdges, {
    width: BATCH_NODE_WIDTH,
    height: BATCH_NODE_HEIGHT,
    gap: 20,
    options: BATCH_DAGRE_OPTS,
  });

  const nodes: Node<BatchStageNodeData>[] = stages.map((stage) => ({
    id: stage.id,
    type: 'batchStage',
    position: positions.get(stage.id) ?? { x: 0, y: 0 },
    data: {
      stage,
      isSelected: stage.id === selectedStageId,
      onSelect: onSelectStage,
      // Only pass onOpenChat when stage has a chat to navigate to.
      onOpenChat: stage.latest_chat_id && onOpenChat ? onOpenChat : undefined,
      sourceEditable: localDeps !== undefined && !NON_SOURCE_STATUSES.has(stage.status),
      targetEditable: localDeps !== undefined && pendingStageIds.has(stage.id),
    },
  }));

  const edges: Edge<BatchPlanEdgeData>[] = validEdges.map(
    ({ id, source, target, sourceStatus }) => ({
      id,
      source,
      target,
      type: 'batchDep',
      style: { strokeWidth: 1.5, stroke: getEdgeStrokeColor(sourceStatus) },
      data: {
        editable: pendingStageIds.has(target),
        onDelete: onDeleteEdge ? () => onDeleteEdge(source, target) : undefined,
      },
    }),
  );

  return { nodes, edges, topologyKey };
}
