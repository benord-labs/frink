import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadRendererPage } from './renderer-window';

function fakeWindow() {
  const setWindowOpenHandler: BrowserWindow['webContents']['setWindowOpenHandler'] = vi.fn();
  const loadFile: BrowserWindow['loadFile'] = vi.fn();
  const loadURL: BrowserWindow['loadURL'] = vi.fn();
  const webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler });
  // SAFETY: loadRendererPage uses only the members above, each typed as Electron types it.
  return { webContents, loadFile, loadURL } as BrowserWindow;
}

const load = (window: BrowserWindow, page: 'index' | 'brief') =>
  loadRendererPage(window, page, new URLSearchParams({ a: '1' }));

afterEach(() => vi.unstubAllEnvs());

describe('loadRendererPage', () => {
  it.each([
    ['index', 'http://localhost:5173/?a=1'],
    ['brief', 'http://localhost:5173/brief.html?a=1'],
  ] as const)('loads %s from the dev server', (page, url) => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173');
    const window = fakeWindow();
    load(window, page);
    expect(window.loadURL).toHaveBeenCalledWith(url);
  });

  it('keeps the window on its page when a file is dropped or a link asks for a new window', () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', undefined);
    const window = fakeWindow();
    load(window, 'brief');
    const preventDefault = vi.fn();
    window.webContents.emit('will-navigate', { preventDefault }, 'file:///tmp/dropped.html');

    expect(preventDefault).toHaveBeenCalled();
    const [openHandler] = vi.mocked(window.webContents.setWindowOpenHandler).mock.calls[0];
    const details = { frameName: '', features: '', disposition: 'default' as const };
    const opened = openHandler({
      ...details,
      url: 'file:///etc/passwd',
      referrer: { url: '', policy: 'default' },
    });
    expect(opened).toEqual({ action: 'deny' });
  });
});

it('gives both pages the same content security policy', () => {
  const policy = (page: string) =>
    readFileSync(join(__dirname, '../../renderer', page), 'utf8').match(
      /http-equiv="Content-Security-Policy" content="([^"]+)"/,
    )?.[1];
  expect(policy('index.html')).toContain("default-src 'self'");
  expect(policy('brief.html')).toBe(policy('index.html'));
});
