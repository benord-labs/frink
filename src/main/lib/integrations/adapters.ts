/** DB row → the snake_case trigger binding shape the renderer reads. */

import { type CamelKeyed, isPlainObject } from '../../../shared/lib/case-converter';
import type { FlowTriggerBinding } from '../db/schema';

type FlowTriggerBindingType = 'post_task_trigger' | 'schedule_trigger';

export type RawDbFlowTriggerBinding = {
  id: string;
  project_id: string | null;
  trigger_type: FlowTriggerBindingType;
  flow_id: string;
  config: Record<string, unknown>;
  is_active: boolean;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

export type DbFlowTriggerBinding = CamelKeyed<RawDbFlowTriggerBinding>;

function isoOr(d: Date | null | undefined, fallback: string): string {
  return d ? d.toISOString() : fallback;
}

export function toRawDbFlowTriggerBinding(row: FlowTriggerBinding): RawDbFlowTriggerBinding {
  const now = new Date().toISOString();
  return {
    id: row.id,
    project_id: row.projectId ?? null,
    trigger_type: row.triggerType as FlowTriggerBindingType,
    flow_id: row.flowId,
    config: isPlainObject(row.config) ? row.config : {},
    is_active: row.isActive,
    last_error: row.lastError ?? null,
    created_at: isoOr(row.createdAt, now),
    updated_at: isoOr(row.updatedAt, now),
  };
}
