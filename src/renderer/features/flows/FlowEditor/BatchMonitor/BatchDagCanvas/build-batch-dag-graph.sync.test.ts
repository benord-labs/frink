/**
 * Batch monitor DAG graph — topology memo contract (feature-completeness regression guard).
 * Status/progress must not change computeTopologyKey; BatchDagCanvas layer 3 merges live stages.
 */

import { describe, expect, it } from 'vitest';
import type { BatchStageDetail } from '../../../../../../shared/types/flows/flow-batch';
import { computeTopologyKey } from '../../FlowRunHistoryPanel/BatchReportPanel/batch-stage-graph';
import { buildBatchMonitorGraph } from './build-batch-dag-graph';
import { MONITOR_NODE_HEIGHT, MONITOR_NODE_WIDTH } from './constants';

function makeStage(
  overrides: Partial<BatchStageDetail> & Pick<BatchStageDetail, 'id'>,
): BatchStageDetail {
  return {
    stage_number: 1,
    name: null,
    status: 'pending',
    failure_threshold: 0,
    depends_on_stage_ids: [],
    depends_on_stage_numbers: [],
    run_count: 0,
    completed_count: 0,
    failed_count: 0,
    active_count: 0,
    latest_chat_id: null,
    workstream_ids: [],
    ...overrides,
  };
}

describe('buildBatchMonitorGraph', () => {
  it('embeds current stage snapshot in node data (callers must merge fresh stages when memoizing layout on topology only)', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const v1 = [makeStage({ id, status: 'running', completed_count: 0, run_count: 3 })];
    const v2 = [makeStage({ id, status: 'completed', completed_count: 3, run_count: 3 })];
    expect(computeTopologyKey(v1)).toBe(computeTopologyKey(v2));
    const g1 = buildBatchMonitorGraph(v1, null, () => {});
    const g2 = buildBatchMonitorGraph(v2, null, () => {});
    expect(g1.nodes[0]?.data.stage.status).toBe('running');
    expect(g2.nodes[0]?.data.stage.status).toBe('completed');
  });

  it('sets explicit width/height on each node so MiniMap and fitView receive a valid bbox', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const g = buildBatchMonitorGraph([makeStage({ id })], null, () => {});
    expect(g.nodes).toHaveLength(1);
    expect(g.nodes[0]?.width).toBe(MONITOR_NODE_WIDTH);
    expect(g.nodes[0]?.height).toBe(MONITOR_NODE_HEIGHT);
  });
});
