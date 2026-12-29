// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  BrowserFreezeRequest,
  BrowserPresentRequest,
  ViewRect,
} from '../../../shared/types/browser';
import { type BrowserSurfaceBridge, useBrowserSurface } from './use-browser-surface';

const STILL = 'data:image/png;base64,AAAA';

type FakeBridge = BrowserSurfaceBridge & {
  presents: BrowserPresentRequest[];
  freezes: BrowserFreezeRequest[];
};

function fakeBridge(): FakeBridge {
  const presents: BrowserPresentRequest[] = [];
  const freezes: BrowserFreezeRequest[] = [];
  return {
    presents,
    freezes,
    present: (request) => {
      presents.push(request);
    },
    freeze: async (request) => {
      freezes.push(request);
      return STILL;
    },
  };
}

type MountedSlot = { el: HTMLDivElement; resize: (next: ViewRect) => void };

/** A slot whose layout is fixed, since happy-dom performs none. */
function mountSlot(rect: ViewRect): MountedSlot {
  const el = document.createElement('div');
  document.body.append(el);
  let current = rect;
  el.getBoundingClientRect = () => new DOMRect(current.x, current.y, current.width, current.height);
  Object.defineProperty(el, 'offsetParent', {
    get: () => (el.closest('[hidden]') ? null : document.body),
  });
  return {
    el,
    resize: (next) => {
      current = next;
      window.dispatchEvent(new Event('resize'));
    },
  };
}

const decode = async (): Promise<void> => undefined;

function renderSurface(chatId: string, el: HTMLElement, bridge: FakeBridge) {
  const slotRef = { current: el };
  return renderHook(() => useBrowserSurface(chatId, slotRef, { enabled: true, bridge, decode }));
}

function lastPresent(bridge: FakeBridge): BrowserPresentRequest | undefined {
  return bridge.presents.at(-1);
}

/** Where main shows the page after these requests: a hide older than the latest show is ignored. */
function shownBounds(bridge: FakeBridge): ViewRect | null | undefined {
  let shown: ViewRect | null | undefined;
  let showEpoch = -1;
  for (const { bounds, epoch } of bridge.presents) {
    if (bounds === null && epoch < showEpoch) continue;
    shown = bounds;
    if (bounds) showEpoch = Math.max(showEpoch, epoch);
  }
  return shown;
}

const SLOT: ViewRect = { x: 10, y: 40, width: 400, height: 300 };

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe('useBrowserSurface', () => {
  it('updates when an ancestor becomes inert without changing its layout', async () => {
    const bridge = fakeBridge();
    const slot = mountSlot(SLOT);
    const chat = document.createElement('section');
    document.body.append(chat);
    chat.append(slot.el);
    renderSurface('inert-chat', slot.el, bridge);
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));
    chat.setAttribute('inert', '');
    await waitFor(() => expect(shownBounds(bridge)).toBeNull());
    chat.removeAttribute('inert');
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));
  });

  it.each([
    { layout: 'single', rect: SLOT },
    { layout: 'split', rect: SLOT },
    { layout: 'split', rect: { ...SLOT, width: 320, height: 560 } },
  ])(
    'hides the page while Settings covers a $layout chat at $rect.width px',
    async ({ layout, rect }) => {
      const bridge = fakeBridge();
      const slot = mountSlot(rect);
      const chat = document.createElement('section');
      chat.setAttribute('aria-label', 'Chat');
      document.body.append(chat);
      chat.append(slot.el);
      const { result } = renderSurface(`settings-${layout}`, slot.el, bridge);
      await waitFor(() => expect(shownBounds(bridge)).toEqual(rect));
      const settings = document.createElement('div');
      settings.className = 'absolute inset-0';
      document.body.append(settings);
      // Single chats use the hidden dock; split chats keep cached geometry under Settings.
      if (layout === 'single') chat.hidden = true;
      else chat.style.setProperty('content-visibility', 'hidden');
      chat.setAttribute('inert', '');
      chat.setAttribute('aria-hidden', 'true');
      await waitFor(() => expect(shownBounds(bridge)).toBeNull());
      expect(result.current.mode).toBe('hidden');
      expect(bridge.freezes).toHaveLength(0);

      settings.remove();
      chat.hidden = false;
      chat.style.removeProperty('content-visibility');
      chat.removeAttribute('inert');
      chat.removeAttribute('aria-hidden');
      await waitFor(() => expect(shownBounds(bridge)).toEqual(rect));
      expect(result.current.mode).toBe('live');
    },
  );

  it('shows a full-screen layer’s own slot while freezing other panes and yielding to dialogs', async () => {
    const ownBridge = fakeBridge();
    const otherBridge = fakeBridge();
    const own = mountSlot(SLOT);
    const other = mountSlot({ ...SLOT, x: 600 });
    const ownSurface = renderSurface('full-screen-own', own.el, ownBridge);
    const otherSurface = renderSurface('full-screen-other', other.el, otherBridge);
    await waitFor(() => expect(ownSurface.result.current.mode).toBe('live'));
    await waitFor(() => expect(otherSurface.result.current.mode).toBe('live'));
    const fullScreen = document.createElement('div');
    fullScreen.setAttribute('data-native-view-occluder', '');
    fullScreen.setAttribute('data-browser-full-screen', '');
    document.body.append(fullScreen);
    fullScreen.append(own.el);
    await waitFor(() => expect(otherSurface.result.current.mode).toBe('frozen'));
    expect(shownBounds(otherBridge)).toBeNull();
    expect(ownSurface.result.current.mode).toBe('live');
    expect(shownBounds(ownBridge)).toEqual(SLOT);

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    await waitFor(() => expect(ownSurface.result.current.mode).toBe('frozen'));
    dialog.remove();
    await waitFor(() => expect(ownSurface.result.current.mode).toBe('live'));
    document.body.append(own.el);
    fullScreen.remove();
    await waitFor(() => expect(otherSurface.result.current.mode).toBe('live'));
  });

  it('reports bounds once per change, each with a newer epoch', async () => {
    const bridge = fakeBridge();
    const slot = mountSlot(SLOT);
    const { result } = renderSurface('chat-bounds', slot.el, bridge);

    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));
    expect(result.current.mode).toBe('live');
    const first = bridge.presents.length;
    window.dispatchEvent(new Event('resize'));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(bridge.presents).toHaveLength(first);

    slot.resize({ ...SLOT, width: 500 });
    await waitFor(() => expect(shownBounds(bridge)?.width).toBe(500));
    const epochs = bridge.presents.map((request) => request.epoch);
    expect(epochs).toEqual([...epochs].sort((a, b) => a - b));
    expect(new Set(epochs).size).toBe(epochs.length);
  });

  it('hides the page for a zero-size slot, a hidden ancestor and on unmount', async () => {
    const bridge = fakeBridge();
    const slot = mountSlot(SLOT);
    const { unmount } = renderSurface('chat-hidden', slot.el, bridge);
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));

    slot.resize({ ...SLOT, width: 0, height: 0 });
    await waitFor(() => expect(shownBounds(bridge)).toBeNull());

    slot.resize(SLOT);
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));
    document.body.style.visibility = 'hidden';
    window.dispatchEvent(new Event('resize'));
    await waitFor(() => expect(shownBounds(bridge)).toBeNull());
    document.body.style.visibility = '';

    slot.resize(SLOT);
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));
    unmount();
    expect(shownBounds(bridge)).toBeNull();
  });

  it('freezes to a still while an overlay covers the page, then shows it again', async () => {
    const bridge = fakeBridge();
    const slot = mountSlot(SLOT);
    const { result } = renderSurface('chat-overlay', slot.el, bridge);
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));

    const overlay = document.createElement('div');
    overlay.setAttribute('data-native-view-occluder', '');
    document.body.append(overlay);
    await waitFor(() => expect(result.current.mode).toBe('frozen'));
    expect(result.current.still).toBe(STILL);
    // The hide reuses the freeze's epoch, so a show sent meanwhile would outrank it in main.
    expect(lastPresent(bridge)).toMatchObject({ bounds: null, epoch: bridge.freezes[0]?.epoch });

    overlay.remove();
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));
    expect(result.current.mode).toBe('live');
    await waitFor(() => expect(result.current.still).toBeNull());
  });

  it('freezes only while the permission card overlaps the page, so the card stays answerable', async () => {
    const bridge = fakeBridge();
    const slot = mountSlot(SLOT);
    const { result } = renderSurface('chat-permission', slot.el, bridge);
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));

    const card = document.createElement('section');
    card.setAttribute('data-native-view-intersecting', '');
    let box = new DOMRect(900, 600, 300, 120);
    card.getBoundingClientRect = () => box;
    document.body.append(card);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(result.current.mode).toBe('live');

    box = new DOMRect(300, 280, 300, 120);
    card.setAttribute('class', 'moved');
    await waitFor(() => expect(result.current.mode).toBe('frozen'));
  });

  it('freezes while a toast sits over the page', async () => {
    const bridge = fakeBridge();
    const slot = mountSlot(SLOT);
    const { result } = renderSurface('chat-toast', slot.el, bridge);
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));

    const toast = document.createElement('li');
    toast.setAttribute('data-sonner-toast', '');
    toast.getBoundingClientRect = () => new DOMRect(300, 280, 200, 60);
    document.body.append(toast);
    await waitFor(() => expect(result.current.mode).toBe('frozen'));
    toast.remove();
    await waitFor(() => expect(result.current.mode).toBe('live'));
  });

  it('freezes during a panel resize drag, but not while text is selected elsewhere', async () => {
    const bridge = fakeBridge();
    const slot = mountSlot(SLOT);
    const { result } = renderSurface('chat-drag', slot.el, bridge);
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));
    const press = (target: HTMLElement) => {
      target.dispatchEvent(
        new PointerEvent('pointerdown', { clientX: 0, clientY: 0, bubbles: true }),
      );
      window.dispatchEvent(
        new PointerEvent('pointermove', { clientX: 12, clientY: 0, buttons: 1 }),
      );
    };

    const text = document.createElement('p');
    document.body.append(text);
    act(() => press(text));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(result.current.mode).toBe('live');
    act(() => {
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: 12, clientY: 0 }));
    });

    const splitter = document.createElement('div');
    splitter.setAttribute('role', 'separator');
    document.body.append(splitter);
    act(() => press(splitter));
    await waitFor(() => expect(result.current.mode).toBe('frozen'));

    act(() => {
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: 12, clientY: 0 }));
    });
    await waitFor(() => expect(result.current.mode).toBe('live'));
    expect(shownBounds(bridge)).toEqual(SLOT);
  });

  it('gives the page to the last slot mounted, and back when it goes away', async () => {
    const bridge = fakeBridge();
    const left = mountSlot(SLOT);
    const right = mountSlot({ ...SLOT, x: 600 });
    const first = renderSurface('chat-panes', left.el, bridge);
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));

    const second = renderSurface('chat-panes', right.el, bridge);
    await waitFor(() => expect(shownBounds(bridge)?.x).toBe(600));
    await waitFor(() => expect(first.result.current.mode).toBe('passive'));
    await waitFor(() => expect(first.result.current.still).toBe(STILL));

    second.unmount();
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));
    expect(first.result.current.mode).toBe('live');
  });

  it('hides the page when another slot takes it but cannot show it, without hiding a later show', async () => {
    const bridge = fakeBridge();
    const left = mountSlot(SLOT);
    const tiny = mountSlot({ ...SLOT, x: 600, width: 40 });
    const first = renderSurface('chat-tiny', left.el, bridge);
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));

    const second = renderSurface('chat-tiny', tiny.el, bridge);
    await waitFor(() => expect(first.result.current.mode).toBe('passive'));
    expect(second.result.current.mode).toBe('hidden');
    expect(shownBounds(bridge)).toBeNull();

    tiny.resize({ ...SLOT, x: 600 });
    await waitFor(() => expect(shownBounds(bridge)?.x).toBe(600));
  });

  it('lets a passive slot claim the page back', async () => {
    const bridge = fakeBridge();
    const left = mountSlot(SLOT);
    const right = mountSlot({ ...SLOT, x: 600 });
    const first = renderSurface('chat-claim', left.el, bridge);
    renderSurface('chat-claim', right.el, bridge);
    await waitFor(() => expect(first.result.current.mode).toBe('passive'));

    act(() => first.result.current.claim());
    await waitFor(() => expect(shownBounds(bridge)).toEqual(SLOT));
    expect(first.result.current.mode).toBe('live');
  });

  it('asks again for a passive still until the owning slot has placed the page', async () => {
    const bridge = fakeBridge();
    let placed = false;
    const freeze = bridge.freeze;
    bridge.freeze = async (request) => ((await freeze(request)) && placed ? STILL : null);
    const left = mountSlot(SLOT);
    const right = mountSlot({ ...SLOT, x: 600 });
    const passive = renderSurface('chat-late', left.el, bridge);
    renderSurface('chat-late', right.el, bridge);
    await waitFor(() => expect(passive.result.current.mode).toBe('passive'));
    expect(passive.result.current.still).toBeNull();

    placed = true;
    await waitFor(() => expect(passive.result.current.still).toBe(STILL), { timeout: 2000 });
  });
});
