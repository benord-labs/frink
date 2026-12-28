// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchCharacter } from './character-motion';

let see: (el: Element, isIntersecting: boolean) => void;
let isReduced = false;
let stop: (() => void) | undefined;
let el: HTMLElement;

class FakeObserver {
  constructor(tell: (entries: { target: Element; isIntersecting: boolean }[]) => void) {
    see = (target, isIntersecting) => tell([{ target, isIntersecting }]);
  }
  observe(): void {}
  unobserve(): void {}
}

// The observer is made once for the whole app, so it is stubbed once too.
vi.stubGlobal('IntersectionObserver', FakeObserver);

const movePointer = (): void => {
  window.dispatchEvent(new MouseEvent('pointermove', { clientX: 400, clientY: 0 }));
  vi.advanceTimersByTime(20);
};

beforeEach(() => {
  vi.useFakeTimers();
  isReduced = false;
  // SAFETY: only `matches` is read, by `isStill`.
  window.matchMedia = () => ({ matches: isReduced }) as MediaQueryList;
  el = document.createElement('span');
  stop = watchCharacter(el);
});

afterEach(() => {
  stop?.();
  vi.useRealTimers();
});

describe('watchCharacter', () => {
  it('looks towards the pointer while it is on screen', () => {
    see(el, true);
    movePointer();
    expect(el.style.getPropertyValue('--ex')).toBe('1.70px');
  });

  it('blinks, then opens its eyes again', () => {
    see(el, true);
    const seen = new Set<boolean>();
    for (let i = 0; i < 200; i += 1) {
      vi.advanceTimersByTime(50);
      seen.add(el.hasAttribute('data-blink'));
    }
    expect(seen).toEqual(new Set([true, false]));
  });

  it('leaves no timer running once it is off screen, and rests', () => {
    see(el, true);
    see(el, false);
    movePointer();
    expect(vi.getTimerCount()).toBe(0);
    expect(el.style.getPropertyValue('--ex')).toBe('');
    expect(el.hasAttribute('data-away')).toBe(true);
  });

  it('comes back with its eyes open when it left in the middle of a blink', () => {
    see(el, true);
    while (!el.hasAttribute('data-blink')) vi.advanceTimersByTime(20);
    see(el, false);
    see(el, true);
    expect(el.hasAttribute('data-blink')).toBe(false);
  });

  it('keeps still with reduced motion', () => {
    isReduced = true;
    see(el, true);
    movePointer();
    vi.advanceTimersByTime(6100);
    expect(el.style.getPropertyValue('--ex')).toBe('');
    expect(el.hasAttribute('data-blink')).toBe(false);
  });
});
