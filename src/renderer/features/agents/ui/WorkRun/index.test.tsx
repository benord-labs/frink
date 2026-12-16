// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Eye } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkRun } from '.';

describe('WorkRun', () => {
  afterEach(() => {
    cleanup();
  });

  it('folds its steps behind one row and builds their cards only when opened', () => {
    const renderBody = vi.fn(() => <div>Read card</div>);
    render(
      <WorkRun
        icon={Eye}
        label="Read 3 files"
        isActive={false}
        failedCount={0}
        renderBody={renderBody}
      />,
    );

    const row = screen.getByRole('button', { name: /Read 3 files/ });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(renderBody).not.toHaveBeenCalled();

    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Read card')).toBeInTheDocument();

    fireEvent.click(row);
    expect(screen.queryByText('Read card')).toBeNull();
  });

  it('says how many of its steps failed', () => {
    render(
      <WorkRun
        icon={Eye}
        label="Ran 2 commands"
        isActive={false}
        failedCount={1}
        renderBody={() => null}
      />,
    );
    expect(screen.getByRole('button', { name: /Ran 2 commands · 1 failed/ })).toBeInTheDocument();
  });
});
