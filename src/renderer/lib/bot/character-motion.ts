/**
 * Eyes that follow the pointer, and blinking, for every character on screen. It writes to the
 * elements itself, so a pointer move renders nothing in React, and does nothing between moves.
 */

const REACH_PX = 160;
const LOOK_X = 1.7;
const LOOK_Y = 1.3;
const BLINK_MS = 130;

const shown = new Set<HTMLElement>();
let observer: IntersectionObserver | null = null;
let pointer = { x: 0, y: 0 };
let frame = 0;
let blinkTimer = 0;

const isStill = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function look(): void {
  frame = 0;
  const looks = Array.from(shown, (el) => {
    const box = el.getBoundingClientRect();
    const dx = pointer.x - (box.left + box.width / 2);
    const dy = pointer.y - (box.top + box.height / 2);
    const far = Math.hypot(dx, dy) || 1;
    const pull = Math.min(1, far / REACH_PX) / far;
    return { el, x: dx * pull * LOOK_X, y: dy * pull * LOOK_Y };
  });
  for (const { el, x, y } of looks) {
    el.style.setProperty('--ex', `${x.toFixed(2)}px`);
    el.style.setProperty('--ey', `${y.toFixed(2)}px`);
  }
}

function onPointerMove({ clientX, clientY }: PointerEvent): void {
  pointer = { x: clientX, y: clientY };
  if (frame === 0 && !isStill()) frame = requestAnimationFrame(look);
}

function setBlink(closed: boolean): void {
  for (const el of shown) el.toggleAttribute('data-blink', closed);
}

function blinkLater(): void {
  blinkTimer = window.setTimeout(
    () => {
      if (!document.hidden && !isStill()) {
        setBlink(true);
        window.setTimeout(setBlink, BLINK_MS, false);
      }
      blinkLater();
    },
    2400 + Math.random() * 3600,
  );
}

function setShown(el: HTMLElement, isShown: boolean): void {
  const wasIdle = shown.size === 0;
  if (isShown) shown.add(el);
  else shown.delete(el);
  el.toggleAttribute('data-away', !isShown);
  el.removeAttribute('data-blink');
  if (wasIdle === (shown.size === 0)) return;
  if (wasIdle) {
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    blinkLater();
    return;
  }
  window.removeEventListener('pointermove', onPointerMove);
  window.clearTimeout(blinkTimer);
  cancelAnimationFrame(frame);
  frame = 0;
}

/** A `ref` for a character: alive while it is on screen, at rest while it is not. */
export function watchCharacter(el: HTMLElement | null): (() => void) | undefined {
  if (!el) return undefined;
  observer ??= new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (target instanceof HTMLElement) setShown(target, isIntersecting);
    }
  });
  observer.observe(el);
  return () => {
    observer?.unobserve(el);
    setShown(el, false);
  };
}
