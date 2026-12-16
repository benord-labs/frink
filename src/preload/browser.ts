import { ipcRenderer } from 'electron';
import { z } from 'zod';
import {
  isBrowserFreezeRequest,
  isBrowserPresentRequest,
  isBrowserShortcutEvent,
} from '../shared/lib/browser/ipc-payloads';
import { BROWSER_CHANNELS, type BrowserBridgeApi } from '../shared/types/browser';

export type BrowserIpcRenderer = Pick<
  Electron.IpcRenderer,
  'send' | 'invoke' | 'on' | 'removeListener'
>;

const freezeStill = z.string().startsWith('data:image/');

/** The renderer's bounds, freeze and shortcut bridge to the native browser view. */
export function createBrowserBridge(renderer: BrowserIpcRenderer): BrowserBridgeApi {
  return {
    present: (request) => {
      if (!isBrowserPresentRequest(request)) throw new TypeError('Invalid browser bounds');
      renderer.send(BROWSER_CHANNELS.present, request);
    },
    freeze: async (request) => {
      if (!isBrowserFreezeRequest(request)) throw new TypeError('Invalid browser freeze');
      const still = freezeStill.safeParse(await renderer.invoke(BROWSER_CHANNELS.freeze, request));
      return still.success ? still.data : null;
    },
    // Main checks the list itself; it only ever narrows which chords a page hands back.
    setShortcuts: (request) => renderer.send(BROWSER_CHANNELS.shortcuts, request),
    onShortcut: (callback) => {
      const handler: Parameters<BrowserIpcRenderer['on']>[1] = (_event, value) => {
        if (isBrowserShortcutEvent(value)) callback(value);
      };
      renderer.on(BROWSER_CHANNELS.shortcut, handler);
      return () => renderer.removeListener(BROWSER_CHANNELS.shortcut, handler);
    },
  };
}

export const browserBridge: BrowserBridgeApi = createBrowserBridge(ipcRenderer);
