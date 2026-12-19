// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserEditPart, BrowserEditState } from '../../../../shared/types/browser';
import type { PageEditor } from '@/lib/browser/use-page-editor';
import { BrowserEditInspector } from '.';

function part(overrides: Partial<BrowserEditPart> = {}): BrowserEditPart {
  return {
    id: 'p1',
    number: 2,
    label: 'Button “Start free trial”',
    source: 'PricingCard · src/Card.tsx:12',
    values: { width: ['132px'], 'padding-y': ['10px', '10px'], words: ['Start free trial'] },
    layout: 'other',
    hasText: true,
    gone: false,
    ...overrides,
  };
}

function editorFor(
  selected: BrowserEditPart | null,
  more: Partial<BrowserEditState> = {},
): PageEditor {
  return {
    edit: { selected, changes: [], confirmingLeave: false, notice: null, ...more },
    sending: false,
    notice: null,
    set: vi.fn(),
    undo: vi.fn(),
    undoAll: vi.fn(),
    leave: vi.fn(),
    stay: vi.fn(),
    apply: vi.fn(),
    dismiss: vi.fn(),
  };
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

afterEach(cleanup);

describe('BrowserEditInspector', () => {
  it('nudges with the arrow keys, sending only the last value of a frame', async () => {
    const editor = editorFor(part());
    render(<BrowserEditInspector editor={editor} />);
    const field = screen.getByRole('textbox', { name: 'Space inside ↕' });
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    fireEvent.keyDown(field, { key: 'ArrowUp', shiftKey: true });
    await nextFrame();
    expect(editor.set).toHaveBeenCalledTimes(1);
    expect(editor.set).toHaveBeenCalledWith('p1', 'padding-y', '21px');
    expect(field).toHaveValue('21');
  });

  it('keeps what is being typed when a late update arrives, and Esc asks to leave', () => {
    const editor = editorFor(part());
    const { rerender } = render(<BrowserEditInspector editor={editor} />);
    const field = screen.getByRole('textbox', { name: 'Width' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '140' } });
    const late = editorFor(part({ values: { width: ['136px'] } }));
    rerender(<BrowserEditInspector editor={{ ...editor, edit: late.edit }} />);
    expect(field).toHaveValue('140');
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(editor.leave).toHaveBeenCalledWith(false);
  });

  it('shows sides that differ as mixed and never nudges them', async () => {
    const editor = editorFor(part({ values: { 'padding-y': ['8px', '16px'] } }));
    render(<BrowserEditInspector editor={editor} />);
    const field = screen.getByRole('textbox', { name: 'Space inside ↕' });
    expect(field).toHaveAttribute('placeholder', 'Mixed');
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    await nextFrame();
    expect(editor.set).not.toHaveBeenCalled();
  });

  it('offers only the fields that fit the part', () => {
    render(<BrowserEditInspector editor={editorFor(part({ values: { width: ['auto'] } }))} />);
    expect(screen.getByRole('textbox', { name: 'Width' })).toBeDisabled();
    expect(screen.queryByRole('textbox', { name: 'Gap' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Words' })).not.toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Align' })).toBeInTheDocument();
    cleanup();
    render(
      <BrowserEditInspector editor={editorFor(part({ layout: 'flex-row', hasText: false }))} />,
    );
    expect(screen.getByRole('textbox', { name: 'Gap' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Words' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Text size' })).not.toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Line up' })).toBeInTheDocument();
  });

  it('marks no alignment for a value it does not offer, and picks one on click', () => {
    const editor = editorFor(part({ layout: 'flex-row', values: { 'align-items': ['normal'] } }));
    render(<BrowserEditInspector editor={editor} />);
    const group = screen.getByRole('radiogroup', { name: 'Line up' });
    expect(group.querySelector('[aria-checked="true"]')).toBeNull();
    fireEvent.click(within(group).getByRole('radio', { name: 'Centre' }));
    expect(editor.set).toHaveBeenCalledWith('p1', 'align-items', 'center');
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    expect(editor.set).toHaveBeenLastCalledWith('p1', 'align-items', 'stretch');
  });

  it('lists every change by part number, says when a part left the page, and undoes one', () => {
    const changes = [
      {
        id: 'p1:padding-y',
        part: 1,
        label: 'Button “Save”',
        property: 'padding-y' as const,
        before: ['8px', '16px'],
        after: '12px',
        gone: true,
      },
    ];
    const editor = editorFor(null, { changes });
    render(<BrowserEditInspector editor={editor} />);
    fireEvent.click(screen.getByRole('button', { name: 'All changes (1)' }));
    expect(screen.getByText('Part 1 · Button “Save”')).toBeInTheDocument();
    expect(screen.getByText('Mixed → 12px')).toBeInTheDocument();
    expect(screen.getByText(/left the page/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo Space inside ↕ on part 1' }));
    expect(editor.undo).toHaveBeenCalledWith('p1:padding-y');
  });
});
