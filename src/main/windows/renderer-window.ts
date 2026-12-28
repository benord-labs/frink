import { join } from 'node:path';
import type { BrowserWindow, WebPreferences } from 'electron';
import log from 'electron-log';
import { shellOpenExternalGuarded } from '../lib/open-external-guarded';
import { attachMainWindowNavigationGuard, resolveRendererEntryUrl } from './navigation-guard';

/** The session Frink's own pages run in, which keeps its cookies. Addresses they load are handled here. */
export const RENDERER_PARTITION = 'persist:main';

/** What every window running Frink's own pages is created with. */
export const RENDERER_WEB_PREFERENCES: WebPreferences = {
  preload: join(__dirname, '../preload/index.js'),
  nodeIntegration: false,
  contextIsolation: true,
  sandbox: false, // Required for electron-trpc
  webSecurity: true,
  partition: RENDERER_PARTITION,
  plugins: true, // Required for Chromium PDF viewer in iframe
  backgroundThrottling: !process.env.FRINK_CDP_PORT, // QA instances are driven unfocused
};

/** Loads one of Frink's pages and keeps the window on it: links open in the browser instead. */
export function loadRendererPage(
  window: BrowserWindow,
  page: 'index' | 'brief',
  search: URLSearchParams,
): void {
  const { webContents } = window;
  const devServerUrl = process.env.ELECTRON_RENDERER_URL;
  const htmlPath = join(__dirname, `../renderer/${page}.html`);
  attachMainWindowNavigationGuard(webContents, resolveRendererEntryUrl(devServerUrl, htmlPath));
  webContents.setWindowOpenHandler(({ url }) => {
    void shellOpenExternalGuarded(url);
    return { action: 'deny' };
  });
  webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    log.error('[Window] Failed to load:', { errorCode, errorDescription, validatedURL });
  });
  if (!devServerUrl) return void window.loadFile(htmlPath, { search: search.toString() });
  const url = new URL(page === 'index' ? '/' : `/${page}.html`, devServerUrl);
  url.search = search.toString();
  void window.loadURL(url.toString());
}
