// App-wide signals the browser slots share: present epochs, which pane owns a chat's view, drags.

let lastEpoch = 0;

/** Strictly increasing, and seeded from the clock so a reloaded renderer never reuses an epoch. */
export function nextSurfaceEpoch(): number {
  lastEpoch = Math.max(lastEpoch + 1, Date.now());
  return lastEpoch;
}

const claims = new Map<string, symbol[]>();
const ownerListeners = new Set<() => void>();

function notifyOwners(): void {
  for (const notify of ownerListeners) notify();
}

/** The last slot to claim a chat's view owns it; when it lets go, the previous claimant gets it back. */
export function claimSurface(chatId: string, slot: symbol): void {
  const stack = (claims.get(chatId) ?? []).filter((claimant) => claimant !== slot);
  claims.set(chatId, [...stack, slot]);
  notifyOwners();
}

export function releaseSurface(chatId: string, slot: symbol): void {
  const stack = (claims.get(chatId) ?? []).filter((claimant) => claimant !== slot);
  if (stack.length > 0) claims.set(chatId, stack);
  else claims.delete(chatId);
  notifyOwners();
}

export function ownsSurface(chatId: string, slot: symbol): boolean {
  return claims.get(chatId)?.at(-1) === slot;
}

export function subscribeSurfaceOwners(listener: () => void): () => void {
  ownerListeners.add(listener);
  return () => {
    ownerListeners.delete(listener);
  };
}

// A pointer pressed on a resize handle that moves this far with a button held is a resize drag.
const DRAG_THRESHOLD_PX = 4;
let dragging = false;
let pressedAt: { x: number; y: number } | null = null;
const dragListeners = new Set<() => void>();

function setDragging(next: boolean): void {
  if (dragging === next) return;
  dragging = next;
  for (const notify of dragListeners) notify();
}

/** Splitters and resize handles move the page; a text selection or scrollbar drag does not. */
function isResizeHandle(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return (
    !!target.closest('[role="separator"]') || getComputedStyle(target).cursor.endsWith('resize')
  );
}

function onPointerDown(event: PointerEvent): void {
  pressedAt = isResizeHandle(event.target) ? { x: event.clientX, y: event.clientY } : null;
}

function onPointerMove(event: PointerEvent): void {
  if (!pressedAt || dragging || event.buttons === 0) return;
  const moved = Math.hypot(event.clientX - pressedAt.x, event.clientY - pressedAt.y);
  if (moved >= DRAG_THRESHOLD_PX) setDragging(true);
}

function onDragEnd(): void {
  pressedAt = null;
  setDragging(false);
}

function onNativeDragStart(): void {
  setDragging(true);
}

const DRAG_EVENTS: ReadonlyArray<[string, (event: never) => void]> = [
  ['pointerdown', onPointerDown],
  ['pointermove', onPointerMove],
  ['pointerup', onDragEnd],
  ['pointercancel', onDragEnd],
  ['dragstart', onNativeDragStart],
  ['dragend', onDragEnd],
  ['drop', onDragEnd],
  ['blur', onDragEnd],
];

function listenForDrags(on: boolean): void {
  for (const [type, handler] of DRAG_EVENTS) {
    // SAFETY: each handler takes the event type its name is registered for.
    const listener = handler as EventListener;
    if (on) window.addEventListener(type, listener, true);
    else window.removeEventListener(type, listener, true);
  }
}

export function isDragging(): boolean {
  return dragging;
}

/** Window listeners run only while some slot listens. */
export function subscribeDragging(listener: () => void): () => void {
  if (dragListeners.size === 0) listenForDrags(true);
  dragListeners.add(listener);
  return () => {
    dragListeners.delete(listener);
    if (dragListeners.size > 0) return;
    listenForDrags(false);
    pressedAt = null;
    dragging = false;
  };
}
