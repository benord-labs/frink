// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentImageItem } from './agent-image-item';

const LAMP = { id: 'p1', filename: 'lamp.png', url: 'data:image/png;base64,AA==' };
const SHADE = { id: 'p2', filename: 'shade.png', url: 'data:image/png;base64,AB==' };

afterEach(cleanup);

describe('AgentImageItem', () => {
  it('opens a sent picture over the whole window when it is pressed', () => {
    render(<AgentImageItem {...LAMP} large />);
    expect(screen.getAllByAltText('lamp.png')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Open lamp.png' }));
    expect(screen.getAllByAltText('lamp.png')).toHaveLength(2);
  });

  it('draws a picture sent alone taller than one of several', () => {
    const { rerender } = render(<AgentImageItem {...LAMP} large />);
    expect(screen.getByAltText('lamp.png')).toHaveClass('h-40');
    rerender(<AgentImageItem {...LAMP} large allImages={[LAMP, SHADE]} />);
    expect(screen.getByAltText('lamp.png')).toHaveClass('h-24');
  });

  it('says so when a picture cannot be shown', () => {
    render(<AgentImageItem {...LAMP} large />);
    fireEvent.error(screen.getByAltText('lamp.png'));
    expect(screen.getByTitle('Failed to load image')).toBeInTheDocument();
  });

  it('opens a small one from the keyboard, and lets it be removed', () => {
    const onRemove = vi.fn<() => void>();
    render(<AgentImageItem {...LAMP} onRemove={onRemove} />);
    fireEvent.click(screen.getByRole('button'));
    expect(onRemove).toHaveBeenCalledOnce();
    fireEvent.keyDown(screen.getByAltText('lamp.png'), { key: 'Enter' });
    expect(screen.getAllByAltText('lamp.png')).toHaveLength(2);
  });

  it('shows neither picture nor error while it is being read', () => {
    render(<AgentImageItem {...LAMP} isLoading />);
    expect(screen.queryByAltText('lamp.png')).toBeNull();
    expect(screen.queryByTitle('Failed to load image')).toBeNull();
  });
});
