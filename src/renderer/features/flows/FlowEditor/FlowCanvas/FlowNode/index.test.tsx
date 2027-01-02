// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { ReactFlow } from '@xyflow/react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FlowStepRf, type FlowStepRfData } from './index';

const nodeTypes = { flowStep: FlowStepRf };
const noop = () => undefined;

function canvas(label: string) {
  const data: FlowStepRfData = {
    node: { id: 'n1', blockType: 'agent', label, config: {} },
    kind: 'step',
    index: 0,
    isTrigger: false,
    isCondition: false,
    isEnd: false,
    graphLength: 2,
    isSelected: false,
    showAppendStubDefault: false,
    showAppendStubTrue: false,
    showAppendStubFalse: false,
    onSelect: noop,
    onDelete: noop,
    onRequestAddStep: noop,
  };
  return (
    <ReactFlow
      nodes={[{ id: 'n1', type: 'flowStep', position: { x: 0, y: 0 }, data }]}
      nodeTypes={nodeTypes}
    />
  );
}

afterEach(cleanup);

describe('FlowStepRf', () => {
  it('draws the step on the canvas and redraws it when it is renamed', () => {
    const { rerender } = render(canvas('Review the change'));
    expect(screen.getByText('Review the change')).toBeInTheDocument();

    rerender(canvas('Ship the change'));
    expect(screen.getByText('Ship the change')).toBeInTheDocument();
    expect(screen.queryByText('Review the change')).toBeNull();
  });
});
