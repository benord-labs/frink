/** Topology key, dependency edges and dagre layout shared by the batch plan and monitor canvases. */

import dagre from '@dagrejs/dagre';
import type { BatchStageDetail } from '../../../../../../../shared/types/flows/flow-batch';

type StageDependencyEdge = { id: string; source: string; target: string; sourceStatus: string };

/** Unsaved dependency edits, by stage id. When given, they replace every stage's saved dependencies. */
type LocalDeps = Map<string, string[]>;

type StageLayout = {
  width: number;
  height: number;
  /** Space between stages that dagre could not place. */
  gap: number;
  options: { rankdir: 'TB'; nodesep: number; ranksep: number };
};

function dependencyIds(stage: BatchStageDetail, localDeps?: LocalDeps): string[] {
  return localDeps ? (localDeps.get(stage.id) ?? []) : stage.depends_on_stage_ids;
}

/** Changes only when stage ids or dependencies change, so status updates don't re-run dagre. */
export function computeTopologyKey(stages: BatchStageDetail[], localDeps?: LocalDeps): string {
  return stages
    .map((s) => `${s.id}:[${dependencyIds(s, localDeps).slice().sort().join(',')}]`)
    .join('|');
}

/** One edge per dependency; a dependency on a stage that is not in the list is skipped. */
export function stageDependencyEdges(
  stages: BatchStageDetail[],
  localDeps?: LocalDeps,
): StageDependencyEdge[] {
  const statusById = new Map(stages.map((s) => [s.id, s.status] as const));
  return stages.flatMap((stage) =>
    dependencyIds(stage, localDeps).flatMap((source) => {
      const sourceStatus = statusById.get(source);
      if (sourceStatus === undefined) return [];
      return [{ id: `e-${source}-${stage.id}`, source, target: stage.id, sourceStatus }];
    }),
  );
}

export function layoutStages(
  stages: BatchStageDetail[],
  edges: StageDependencyEdge[],
  { width, height, gap, options }: StageLayout,
): Map<string, { x: number; y: number }> {
  const g = new dagre.graphlib.Graph().setDefaultEdgeLabel(() => ({}));
  g.setGraph(options);
  for (const stage of stages) g.setNode(stage.id, { width, height });
  for (const edge of edges) g.setEdge(edge.source, edge.target);
  dagre.layout(g);

  return new Map(
    stages.map((stage, i) => {
      const d = g.node(stage.id);
      const x = d ? d.x - width / 2 : i * (width + gap);
      const y = d ? d.y - height / 2 : i * (height + gap);
      return [stage.id, { x, y }] as const;
    }),
  );
}
