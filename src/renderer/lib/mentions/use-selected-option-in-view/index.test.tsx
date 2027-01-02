// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSelectedOptionInView } from './index';

const scrolled: string[] = [];

function Menu({ selectedIndex, isOpen = true }: { selectedIndex: number; isOpen?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useSelectedOptionInView(ref, selectedIndex, isOpen);
  return (
    <div ref={ref} id="menu">
      <div data-option-index={0} id="first" />
      <div data-heading-for={1} id="heading" />
      <div data-option-index={1} id="second" />
      <div data-option-index={2} id="third" />
    </div>
  );
}

describe('useSelectedOptionInView', () => {
  beforeEach(() => {
    scrolled.length = 0;
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this.id);
    });
    vi.spyOn(Element.prototype, 'scrollTo').mockImplementation(function (this: Element) {
      scrolled.push(`${this.id} top`);
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('scrolls to the option, its heading first, and back to the top for the first one', () => {
    const { rerender } = render(<Menu selectedIndex={1} />);
    expect(scrolled.splice(0)).toEqual(['heading', 'second']);
    rerender(<Menu selectedIndex={2} />);
    expect(scrolled.splice(0)).toEqual(['third']);
    rerender(<Menu selectedIndex={0} />);
    expect(scrolled.splice(0)).toEqual(['menu top']);
  });

  it('leaves a closed menu and a missing option alone', () => {
    const { rerender } = render(<Menu selectedIndex={1} isOpen={false} />);
    rerender(<Menu selectedIndex={9} />);
    expect(scrolled).toEqual([]);
  });
});
