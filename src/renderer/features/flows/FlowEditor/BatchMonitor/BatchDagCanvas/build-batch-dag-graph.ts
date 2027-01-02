/**
 * Builds a React Flow graph (nodes + edges) from BatchStageDetail records.
 * Full-width Monitor view variant — larger nodes, read-only (no edge editing).
 * Pure function. Memoize callers on topology key (not full stages array)
 * so status-only changes do not trigger dagre re-layout.
 */

import type { Edge, Node } from '@xyflow/react';
import type { BatchStageDetail } from '../../../../../../shared/types/flows/flow-batch';
import {
  layoutStages,
  stageDependencyEdges,
} from '../../FlowRunHistoryPanel/BatchReportPanel/batch-stage-graph';
import { getEdgeStrokeColor } from '../../FlowRunHistoryPanel/BatchReportPanel/stage-status-styles';
import type { BatchMonitorStageNodeData } from './BatchMonitorStageNode';
import { MONITOR_DAGRE_OPTS, MONITOR_NODE_HEIGHT, MONITOR_NODE_WIDTH } from './constants';

type MonitorGraph = {
  nodes: Node<BatchMonitorStageNodeData>[];
  edges: Edge[];
};

export function buildBatchMonitorGraph(
  stages: BatchStageDetail[],
  selectedStageId: string | null,
  onSelectStage: (stageId: string | null) => void,
): MonitorGraph {
  if (stages.length === 0) {
    return { nodes: [], edges: [] };
  }

  const validEdges = stageDependencyEdges(stages);
  const positions = layoutStages(stages, validEdges, {
    width: MONITOR_NODE_WIDTH,
    height: MONITOR_NODE_HEIGHT,
    gap: 24,
    options: MONITOR_DAGRE_OPTS,
  });

  const nodes: Node<BatchMonitorStageNodeData>[] = stages.map((stage) => ({
    id: stage.id,
    type: 'batchMonitorStage',
    position: positions.get(stage.id) ?? { x: 0, y: 0 },
    /** Required for MiniMap + fitView bbox in @xyflow/react 12 (no rects until dimensions exist). */
    width: MONITOR_NODE_WIDTH,
    height: MONITOR_NODE_HEIGHT,
    data: {
      stage,
      isSelected: stage.id === selectedStageId,
      onSelect: onSelectStage,
    },
  }));

  const edges: Edge[] = validEdges.map(({ id, source, target, sourceStatus }) => ({
    id,
    source,
    target,
    style: { strokeWidth: 1.5, stroke: getEdgeStrokeColor(sourceStatus) },
  }));

  return { nodes, edges };
}
