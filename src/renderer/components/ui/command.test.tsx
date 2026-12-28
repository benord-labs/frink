// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Command, CommandItem, CommandList } from './command';

function List({ order }: { order: string[] }) {
  return (
    <Command>
      <CommandList>
        {order.map((value) => (
          <CommandItem key={value} value={value}>
            {value}
          </CommandItem>
        ))}
      </CommandList>
    </Command>
  );
}

const selected = () =>
  screen.getAllByRole('menuitem').find((el) => el.dataset.selected)?.textContent;

afterEach(cleanup);

describe('Command keyboard navigation', () => {
  it('follows the on-screen order after the items reorder while open', () => {
    const { rerender } = render(<List order={['a', 'b', 'c']} />);
    expect(selected()).toBe('a');

    rerender(<List order={['b', 'a', 'c']} />);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });

    expect(selected()).toBe('c');
  });

  it('keeps the first item chosen when the list opens under a resting mouse, until it moves', () => {
    render(<List order={['a', 'b']} />);
    const under = screen.getByRole('menuitem', { name: 'b' });

    fireEvent.mouseEnter(under);
    expect(selected()).toBe('a');
    fireEvent.mouseMove(under);

    expect(selected()).toBe('b');
  });

  it('selects the first on-screen item when the selected one disappears', () => {
    const { rerender } = render(<List order={['a', 'b']} />);

    rerender(<List order={['c', 'b']} />);

    expect(selected()).toBe('c');
  });

  it('leaves Enter to a word still being composed, as in Japanese', () => {
    const onOpen = vi.fn();
    render(
      <Command>
        <CommandItem onSelect={onOpen}>Open</CommandItem>
      </Command>,
    );
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Enter', isComposing: true });
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('selects a focused item once on Enter', () => {
    const onOpenFolder = vi.fn();
    render(
      <Command>
        <CommandList>
          <CommandItem value="open-folder" onSelect={onOpenFolder}>
            Open a folder
          </CommandItem>
        </CommandList>
      </Command>,
    );

    // The selected item is the one tab stop (tabIndex 0), so Tab from the search input lands on it.
    const item = screen.getByRole('menuitem', { name: 'Open a folder' });
    expect(item).toHaveAttribute('tabindex', '0');
    item.focus();
    fireEvent.keyDown(item, { key: 'Enter' });

    // Enter must not also bubble to Command, whose own Enter handler would click the item again.
    expect(onOpenFolder).toHaveBeenCalledTimes(1);
  });
});
