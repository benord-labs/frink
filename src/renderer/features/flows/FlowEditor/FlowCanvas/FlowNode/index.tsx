/**
 * Custom React Flow node: icons, summary, and actions on the canvas.
 *
 * Wrapped in React.memo with a custom comparator so that graph-level changes
 * (which recreate every node's `data` object with fresh closures) only
 * re-render nodes whose *visible* state actually changed.  Without this,
 * every graph mutation causes all nodes to re-render simultaneously, which
 * triggers cascading Handle re-registration in the RF store and blows React's
 * maximum update depth.
 */

import type { Node, NodeProps } from '@xyflow/react';
import { memo, type ReactElement } from 'react';
import { FlowStepNodeView, type FlowStepNodeViewProps } from '../FlowStepNodeView';
import type { FlowStepNodeData } from '../useFlowLayout';

export type FlowStepRfData = FlowStepNodeData & FlowStepNodeViewProps;

type FlowStepRfNode = Node<FlowStepRfData, 'flowStep'>;

/** Data fields that change what a step renders; callbacks are deliberately excluded. */
const VISIBLE_KEYS = [
  'node',
  'index',
  'isTrigger',
  'isCondition',
  'isEnd',
  'graphLength',
  'isSelected',
  'showAppendStubDefault',
  'showAppendStubTrue',
  'showAppendStubFalse',
  'customBlockIcon',
  'customFlowCanvasContext',
  'flowDefaultProjectId',
  'flowId',
  'canvasHistoricalInspection',
] as const satisfies ReadonlyArray<keyof FlowStepRfData>;

function sameVisibleData(a: FlowStepRfData, b: FlowStepRfData): boolean {
  const aMin = a.fanOutMinSize;
  const bMin = b.fanOutMinSize;
  return (
    VISIBLE_KEYS.every((key) => a[key] === b[key]) &&
    aMin?.width === bMin?.width &&
    aMin?.height === bMin?.height
  );
}

export const FlowStepRf = memo(
  function FlowStepRf({ data }: NodeProps<FlowStepRfNode>): ReactElement {
    return <FlowStepNodeView {...data} />;
  },
  (prev, next) => sameVisibleData(prev.data, next.data),
);
