// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, StrictMode, useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserPanelFrame } from './index';

function Harness({ blocked = false, children }: { blocked?: boolean; children?: ReactNode }) {
  const [fullScreen, setFullScreen] = useState(false);
  return (
    <div style={{ zoom: 0.75, transform: 'translateZ(0)', filter: 'blur(0px)', contain: 'layout' }}>
      <BrowserPanelFrame
        chatId="c1"
        fullScreen={fullScreen}
        escapeBlocked={blocked}
        onExit={() => setFullScreen(false)}
      >
        <button
          type="button"
          aria-pressed={fullScreen}
          onClick={() => setFullScreen((current) => !current)}
        >
          {fullScreen ? 'Exit full screen' : 'Full screen'}
        </button>
        {children}
      </BrowserPanelFrame>
    </div>
  );
}

function StatefulContent({ mounted, disposed }: { mounted: () => void; disposed: () => void }) {
  const [value, setValue] = useState('');
  useEffect(() => {
    mounted();
    return disposed;
  }, [disposed, mounted]);
  return (
    <input aria-label="Draft" value={value} onChange={(event) => setValue(event.target.value)} />
  );
}

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe('BrowserPanelFrame', () => {
  it('moves the same panel outside zoom and containing blocks, preserving state and focus', () => {
    const mounted = vi.fn();
    const disposed = vi.fn();
    const { container, unmount } = render(
      <Harness>
        <StatefulContent mounted={mounted} disposed={disposed} />
      </Harness>,
    );
    const button = screen.getByRole('button', { name: 'Full screen' });
    const draft = screen.getByRole('textbox', { name: 'Draft' });
    const host = button.parentElement;
    fireEvent.change(draft, { target: { value: 'Unfinished edit' } });
    button.focus();
    fireEvent.click(button);
    expect(host?.parentElement).toBe(document.body);
    expect(host).toHaveClass('fixed', 'inset-0', 'z-40');
    expect(host).toHaveAttribute('data-native-view-occluder');
    expect(host?.querySelector('.drag-region')).toHaveClass('h-7');
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(draft);
    expect(draft).toHaveValue('Unfinished edit');
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(disposed).not.toHaveBeenCalled();

    fireEvent.click(button);
    expect(container).toContainElement(host);
    expect(host).not.toHaveAttribute('data-native-view-occluder');
    expect(host).not.toHaveClass('fixed');
    expect(button).toHaveFocus();
    expect(draft).toHaveValue('Unfinished edit');
    expect(disposed).not.toHaveBeenCalled();
    fireEvent.click(button);
    unmount();
    expect(host?.isConnected).toBe(false);
    expect(disposed).toHaveBeenCalledTimes(1);
  });

  it('focuses the panel on entry when focus was outside, and handles Escape in Frink UI', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    const host = document.querySelector('[data-browser-full-screen]');
    expect(host).toHaveFocus();
    fireEvent.keyDown(host ?? document.body, { key: 'a' });
    fireEvent.keyDown(host ?? document.body, { key: 'Escape', repeat: true });
    expect(screen.getByRole('button', { name: 'Exit full screen' })).toBeInTheDocument();
    fireEvent.keyDown(host ?? document.body, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument();
  });

  it('uses Escape before an underlying chat can stop its agent', () => {
    const stopAgent = vi.fn((event: KeyboardEvent) => event.preventDefault());
    window.addEventListener('keydown', stopAgent);
    try {
      render(<Harness />);
      fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
      fireEvent.keyDown(screen.getByRole('button', { name: 'Exit full screen' }), {
        key: 'Escape',
      });
      expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument();
      expect(stopAgent).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', stopAgent);
    }
  });

  it('leaves Escape to a nearer field and to handlers that stop propagation', () => {
    render(
      <Harness>
        <input aria-label="Address" onKeyDown={(event) => event.preventDefault()} />
        <input aria-label="Editor" onKeyDown={(event) => event.stopPropagation()} />
      </Harness>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Address' }), { key: 'Escape' });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Editor' }), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Exit full screen' })).toBeInTheDocument();
  });

  it('leaves at the first Escape when only a tooltip takes it too', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    const tooltip = document.createElement('div');
    tooltip.setAttribute('role', 'tooltip');
    document.body.append(tooltip);
    const closeTooltip = (event: KeyboardEvent): void => event.preventDefault();
    document.addEventListener('keydown', closeTooltip, true);
    try {
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument();
    } finally {
      document.removeEventListener('keydown', closeTooltip, true);
      tooltip.remove();
    }
  });

  it('does not exit during picking or editing, but the button still works', () => {
    render(<Harness blocked />);
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Exit full screen' }));
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument();
  });

  it.each(['menu', 'dialog', 'alertdialog', 'listbox'])(
    'leaves Escape to an open %s before full screen',
    (role) => {
      render(<Harness />);
      fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
      const overlay = document.createElement('div');
      overlay.setAttribute('role', role);
      overlay.setAttribute('data-state', 'open');
      document.body.append(overlay);
      fireEvent.keyDown(overlay, { key: 'Escape' });
      expect(screen.getByRole('button', { name: 'Exit full screen' })).toBeInTheDocument();
      overlay.remove();
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument();
    },
  );

  it('keeps focus with the covering page when it exits into an inert chat', () => {
    const { container, rerender } = render(
      <BrowserPanelFrame chatId="c1" fullScreen escapeBlocked={false} onExit={vi.fn()}>
        <input aria-label="Address" />
      </BrowserPanelFrame>,
    );
    const otherPage = document.createElement('button');
    document.body.append(otherPage);
    otherPage.focus();
    container.setAttribute('inert', '');
    rerender(
      <BrowserPanelFrame chatId="c1" fullScreen={false} escapeBlocked={false} onExit={vi.fn()}>
        <input aria-label="Address" />
      </BrowserPanelFrame>,
    );
    expect(otherPage).toHaveFocus();
    expect(document.querySelector('[data-browser-full-screen]')).toBeNull();
  });

  it('keeps the portal attached through StrictMode effect replay', () => {
    render(
      <StrictMode>
        <Harness />
      </StrictMode>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    expect(document.querySelector('[data-browser-full-screen]')?.parentElement).toBe(document.body);
  });
});
