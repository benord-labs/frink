import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type BrowserIpcRenderer, createBrowserBridge } from './browser';

const renderer = {
  send: vi.fn(),
  invoke: vi.fn(async (): Promise<string | null> => 'data:image/png;base64,AAAA'),
  on: vi.fn(),
  removeListener: vi.fn(),
} satisfies BrowserIpcRenderer;
const bridge = createBrowserBridge(renderer);
const bounds = { x: 0, y: 40, width: 640, height: 480 };

describe('browser preload bridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sends well-formed show and hide requests and refuses malformed ones before IPC', () => {
    bridge.present({ chatId: 'c1', bounds, epoch: 3 });
    bridge.present({ chatId: 'c1', bounds: null, epoch: 4 });
    expect(renderer.send).toHaveBeenNthCalledWith(1, 'browser:present', {
      chatId: 'c1',
      bounds,
      epoch: 3,
    });
    expect(renderer.send).toHaveBeenNthCalledWith(2, 'browser:present', {
      chatId: 'c1',
      bounds: null,
      epoch: 4,
    });

    const malformed = [
      { chatId: '', bounds, epoch: 1 },
      { chatId: 'c1', bounds: { ...bounds, width: Number.NaN }, epoch: 1 },
      { chatId: 'c1', bounds, epoch: -1 },
      { chatId: 'c1', bounds, epoch: 1, extra: true },
    ];
    for (const request of malformed) {
      // SAFETY: deliberately malformed renderer input, the case the guard exists for.
      expect(() => bridge.present(request as never)).toThrow(TypeError);
    }
    expect(renderer.send).toHaveBeenCalledTimes(2);
  });

  it('returns only image data URLs from a freeze', async () => {
    await expect(bridge.freeze({ chatId: 'c1', epoch: 2 })).resolves.toBe(
      'data:image/png;base64,AAAA',
    );
    renderer.invoke.mockResolvedValueOnce('javascript:alert(1)');
    await expect(bridge.freeze({ chatId: 'c1', epoch: 3 })).resolves.toBeNull();
    renderer.invoke.mockResolvedValueOnce(null);
    await expect(bridge.freeze({ chatId: 'c1', epoch: 4 })).resolves.toBeNull();
  });

  it('delivers only well-formed shortcut events and unsubscribes', () => {
    const callback = vi.fn();
    const unsubscribe = bridge.onShortcut(callback);
    const [channel, handler] = renderer.on.mock.calls[0] ?? [];
    expect(channel).toBe('browser:shortcut');
    // SAFETY: the handler ignores the IPC event object.
    const event = {} as Electron.IpcRendererEvent;
    const shortcut = {
      chatId: 'c1',
      key: 'b',
      code: 'KeyB',
      alt: true,
      control: false,
      meta: true,
      shift: false,
      repeat: false,
    };
    handler?.(event, shortcut);
    handler?.(event, { ...shortcut, meta: 'yes' });
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(shortcut);
    unsubscribe();
    expect(renderer.removeListener).toHaveBeenCalledWith('browser:shortcut', handler);
  });

  it('sends the app hotkeys on the channel main listens on', () => {
    const request = { hotkeys: ['cmd+alt+b', 'cmd+k'], browserHotkeys: ['cmd+t'] };
    bridge.setShortcuts(request);
    expect(renderer.send).toHaveBeenCalledWith('browser:shortcuts', request);
  });
});
