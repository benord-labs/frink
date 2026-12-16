import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { BrowserBridgeApi, ViewRect } from '../../../shared/types/browser';
import type { SlotBlock } from '../native-view/geometry';
import { type NativeViewSlotState, useNativeViewSlot } from '../native-view/use-native-view-slot';
import {
  claimSurface,
  isDragging,
  nextSurfaceEpoch,
  ownsSurface,
  releaseSurface,
  subscribeDragging,
  subscribeSurfaceOwners,
} from './surface-signals';

export type BrowserSurfaceBridge = Pick<BrowserBridgeApi, 'present' | 'freeze'>;

// live: the page is drawn over the slot; frozen: a still stands in while something covers it;
// passive: another pane shows this chat's page and this slot shows a still of it.
type BrowserSurfaceMode = 'live' | 'frozen' | 'hidden' | 'passive';

export type BrowserSurface = {
  mode: BrowserSurfaceMode;
  /** The image to draw in the slot instead of the page, when there is one. */
  still: string | null;
  /** Why the page cannot be drawn here right now, e.g. the slot is too small. */
  block: SlotBlock | null;
  /** Moves the page into this slot from another pane. */
  claim: () => void;
};

type SurfaceView = Omit<BrowserSurface, 'claim'>;

export type BrowserSurfaceOptions = {
  /** Off while the slot has nothing to show (no page, a crashed page). */
  enabled: boolean;
  /** A change refreshes a passive slot's still, e.g. the page URL. */
  refreshKey?: string;
  bridge?: BrowserSurfaceBridge;
  /** Resolves once the image can paint without a blank frame. */
  decode?: (src: string) => Promise<void>;
};

const SLOT_OPTIONS = { minWidth: 120, minHeight: 80, clip: 'element' } as const;
const HIDDEN_VIEW: SurfaceView = { mode: 'hidden', still: null, block: null };
const PASSIVE_STILL_RETRIES = 3;
const PASSIVE_RETRY_MS = 400;

type Phase = 'hidden' | 'live' | 'freezing' | 'frozen' | 'passive';

function decodeImage(src: string): Promise<void> {
  const image = new Image();
  image.src = src;
  return image.decode();
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function sameRect(a: ViewRect | null, b: ViewRect): boolean {
  return !!a && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

// Toasts sit bottom-right, where the panel is; the shared occluder list leaves them out because
// covering an HTML artifact closes it.
const TOAST_SELECTOR = '[data-sonner-toast]';

function toastCovers(element: HTMLElement | null): boolean {
  if (!element) return false;
  const slot = element.getBoundingClientRect();
  return [...document.querySelectorAll<HTMLElement>(TOAST_SELECTOR)].some((toast) => {
    const box = toast.getBoundingClientRect();
    return (
      box.width > 0 &&
      box.left < slot.right &&
      box.right > slot.left &&
      box.top < slot.bottom &&
      box.bottom > slot.top
    );
  });
}

type ControllerDeps = {
  chatId: string;
  slot: symbol;
  element: () => HTMLElement | null;
  bridge: BrowserSurfaceBridge;
  decode: (src: string) => Promise<void>;
  render: (view: SurfaceView) => void;
};

/** Keeps main's native view in step with one slot; every request carries a fresh epoch. */
class SurfaceController {
  private phase: Phase = 'hidden';
  private shown: ViewRect | null = null;
  /** The epoch of this slot's last show; a hide sent with it never outranks a newer show. */
  private shownEpoch = 0;
  private still: string | null = null;
  private slotState: NativeViewSlotState = { bounds: null, covered: false, block: null };
  private generation = 0;
  private rendered: SurfaceView | null = null;

  constructor(private readonly deps: ControllerDeps) {}

  update(slotState: NativeViewSlotState): void {
    this.slotState = slotState;
    this.reconcile();
  }

  reconcile(): void {
    if (!ownsSurface(this.deps.chatId, this.deps.slot)) {
      this.toPassive();
      return;
    }
    if (this.phase === 'passive') this.phase = 'hidden';
    const covered = this.slotState.covered || isDragging() || toastCovers(this.deps.element());
    const onScreen = this.phase !== 'hidden';
    if (covered && onScreen) this.freeze();
    else if (!covered && this.slotState.bounds) this.show(this.slotState.bounds);
    else this.hide();
  }

  refreshPassive(): void {
    if (this.phase === 'passive') void this.fetchPassiveStill(this.generation);
  }

  /** The slot is going away; hides the page if this slot was showing it. */
  dispose(): void {
    this.generation++;
    if (this.phase === 'live' || this.phase === 'freezing') this.present(null);
    this.phase = 'hidden';
    this.shown = null;
  }

  private show(bounds: ViewRect): void {
    const wasStill = this.phase === 'frozen' || this.phase === 'freezing';
    if (this.phase === 'live' && sameRect(this.shown, bounds)) return;
    const generation = ++this.generation;
    this.phase = 'live';
    this.shown = bounds;
    this.present(bounds);
    if (!wasStill) {
      this.emit();
      return;
    }
    // The still stays one more frame, so the view has painted before it is dropped.
    requestAnimationFrame(() => {
      if (generation !== this.generation) return;
      this.still = null;
      this.emit();
    });
  }

  private hide(): void {
    if (this.phase === 'live' || this.phase === 'freezing') this.present(null);
    if (this.phase !== 'hidden') this.generation++;
    this.phase = 'hidden';
    this.shown = null;
    this.still = null;
    this.emit();
  }

  private freeze(): void {
    if (this.phase === 'freezing' || this.phase === 'frozen') return;
    this.phase = 'freezing';
    void this.captureStill(++this.generation, nextSurfaceEpoch());
  }

  private async captureStill(generation: number, epoch: number): Promise<void> {
    const still = await this.takeStill(epoch);
    if (generation !== this.generation) return;
    if (still) {
      this.still = still;
      this.emit();
      await nextFrame();
      if (generation !== this.generation) return;
    }
    // Same epoch as the capture, so a show requested meanwhile always wins in main.
    this.deps.bridge.present({ chatId: this.deps.chatId, bounds: null, epoch });
    this.phase = 'frozen';
    this.shown = null;
    this.emit();
  }

  private toPassive(): void {
    if (this.phase === 'passive') return;
    // The new owner may not show the page (its slot too small); a show it did send still wins.
    if (this.phase === 'live' || this.phase === 'freezing') {
      this.deps.bridge.present({ chatId: this.deps.chatId, bounds: null, epoch: this.shownEpoch });
    }
    this.phase = 'passive';
    this.shown = null;
    this.still = null;
    this.emit();
    void this.fetchPassiveStill(++this.generation);
  }

  private async fetchPassiveStill(generation: number, attempt = 0): Promise<void> {
    const still = await this.takeStill(nextSurfaceEpoch());
    if (generation !== this.generation) return;
    // Main has no image until the owning slot has placed the page, so an empty answer is retried.
    if (!still) {
      if (attempt < PASSIVE_STILL_RETRIES) {
        setTimeout(() => void this.fetchPassiveStill(generation, attempt + 1), PASSIVE_RETRY_MS);
      }
      return;
    }
    this.still = still;
    this.emit();
  }

  private async takeStill(epoch: number): Promise<string | null> {
    try {
      const still = await this.deps.bridge.freeze({ chatId: this.deps.chatId, epoch });
      if (still) await this.deps.decode(still);
      return still;
    } catch {
      return null;
    }
  }

  private present(bounds: ViewRect | null): void {
    const epoch = nextSurfaceEpoch();
    if (bounds) this.shownEpoch = epoch;
    this.deps.bridge.present({ chatId: this.deps.chatId, bounds, epoch });
  }

  /** Renders only on a real change: the slot reports on every DOM change in the window. */
  private emit(): void {
    const mode: BrowserSurfaceMode = this.phase === 'freezing' ? 'live' : this.phase;
    const { block } = this.slotState;
    const last = this.rendered;
    if (last && last.mode === mode && last.still === this.still && last.block === block) return;
    this.rendered = { mode, still: this.still, block };
    this.deps.render(this.rendered);
  }
}

const NO_BRIDGE: BrowserSurfaceBridge = { present: () => undefined, freeze: async () => null };

/** Absent outside the desktop app, e.g. in renderer tests. */
function defaultBridge(): BrowserSurfaceBridge {
  return window.desktopApi?.browser ?? NO_BRIDGE;
}

/** Places the chat's page over `slotRef`, swapped for a still while an overlay covers the slot or
 * a drag is under way. The last slot mounted for a chat owns its page. */
export function useBrowserSurface(
  chatId: string,
  slotRef: RefObject<HTMLElement | null>,
  options: BrowserSurfaceOptions,
): BrowserSurface {
  const { enabled, refreshKey, bridge, decode = decodeImage } = options;
  const [view, setView] = useState<SurfaceView>(HIDDEN_VIEW);
  const [slot] = useState(() => Symbol('browser-slot'));
  const controllerRef = useRef<SurfaceController | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const controller = new SurfaceController({
      chatId,
      slot,
      element: () => slotRef.current,
      bridge: bridge ?? defaultBridge(),
      decode,
      render: setView,
    });
    controllerRef.current = controller;
    const reconcile = (): void => controller.reconcile();
    const stopOwners = subscribeSurfaceOwners(reconcile);
    const stopDrags = subscribeDragging(reconcile);
    claimSurface(chatId, slot);
    return () => {
      stopOwners();
      stopDrags();
      controller.dispose();
      controllerRef.current = null;
      releaseSurface(chatId, slot);
      setView(HIDDEN_VIEW);
    };
  }, [enabled, chatId, slot, slotRef, bridge, decode]);

  useEffect(() => {
    if (refreshKey !== undefined) controllerRef.current?.refreshPassive();
  }, [refreshKey]);

  const onSlotChange = useCallback((state: NativeViewSlotState) => {
    controllerRef.current?.update(state);
  }, []);
  // The slot's own still and notices never move it.
  useNativeViewSlot(slotRef, onSlotChange, { ...SLOT_OPTIONS, enabled, ignoreWithin: slotRef });

  const claim = useCallback(() => claimSurface(chatId, slot), [chatId, slot]);
  return { ...view, claim };
}
