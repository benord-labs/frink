import { EventEmitter } from 'node:events';
import path from 'node:path';
import type { DownloadItem, Session, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { stub } from '../test-stub';
import {
  type BrowserDownload,
  installBrowserSessionPolicy,
  safeDownloadName,
  type SessionPolicyDeps,
} from './session-policy';
import { markUnseen } from './unseen';

type RequestHandler = NonNullable<Parameters<Session['setPermissionRequestHandler']>[0]>;
type CheckHandler = NonNullable<Parameters<Session['setPermissionCheckHandler']>[0]>;
type Permission = Parameters<CheckHandler>[1];
type PermissionHandlers = { request?: RequestHandler; check?: CheckHandler };

type OnDownload = NonNullable<Parameters<typeof installBrowserSessionPolicy>[1]['onDownload']>;

function harness(answer = true, onDownload?: OnDownload) {
  const handlers: PermissionHandlers = {};
  const events = new EventEmitter();
  const session = {
    setPermissionRequestHandler: vi.fn((handler: RequestHandler | null) => {
      handlers.request = handler ?? undefined;
    }),
    setPermissionCheckHandler: vi.fn((handler: CheckHandler | null) => {
      handlers.check = handler ?? undefined;
    }),
    setDevicePermissionHandler: vi.fn(),
    setDisplayMediaRequestHandler: vi.fn(),
    on: events.on.bind(events),
  };
  const existing = new Set<string>();
  const deps = {
    ask: vi.fn<SessionPolicyDeps['ask']>(async () => answer),
    userDataDir: () => '/data',
    exists: (file: string) => existing.has(file),
    makeDir: vi.fn<SessionPolicyDeps['makeDir']>(),
  };
  const downloads: BrowserDownload[] = [];
  installBrowserSessionPolicy(
    session,
    { onDownload: onDownload ?? (() => (d) => downloads.push(d)) },
    deps,
  );
  // SAFETY: the handlers never read the requesting WebContents.
  const guest = {} as WebContents;

  function request(permission: Permission, requestingUrl: string, page = guest): Promise<boolean> {
    return new Promise((resolve) =>
      handlers.request?.(page, permission, resolve, { requestingUrl, isMainFrame: true }),
    );
  }
  function check(
    permission: Permission,
    origin: string,
    page: WebContents | null = null,
  ): boolean | undefined {
    return handlers.check?.(page, permission, origin, { isMainFrame: true });
  }
  return { session, deps, events, existing, downloads, request, check };
}

function downloadItem(filename: string) {
  const events = new EventEmitter();
  const setSavePath = vi.fn<(file: string) => void>();
  // The download handler only calls these four members.
  const item: DownloadItem = stub<DownloadItem>({
    getFilename: () => filename,
    getURL: () => 'https://example.com/file',
    setSavePath,
    once: (event: string, listener: Parameters<EventEmitter['once']>[1]) => {
      events.once(event, listener);
      return item;
    },
  });
  return { item, setSavePath, events };
}

describe('installBrowserSessionPolicy', () => {
  it('installs once per session', () => {
    const { session, deps } = harness();
    installBrowserSessionPolicy(session, {}, deps);
    expect(session.setPermissionRequestHandler).toHaveBeenCalledTimes(1);
  });

  it('allows harmless permissions and denies everything unlisted without asking', async () => {
    const { request, deps } = harness();
    expect(await request('fullscreen', 'https://example.com')).toBe(true);
    expect(await request('clipboard-sanitized-write', 'https://example.com')).toBe(true);
    expect(await request('notifications', 'https://example.com')).toBe(false);
    expect(await request('midi', 'http://localhost:3000')).toBe(false);
    expect(deps.ask).not.toHaveBeenCalled();
  });

  it('allows local-network access only to loopback pages', async () => {
    const { request, check } = harness();
    expect(await request('local-network-access', 'http://localhost:5173/')).toBe(true);
    expect(await request('local-network-access', 'https://evil.example')).toBe(false);
    expect(check('loopback-network', 'http://127.0.0.1:3000')).toBe(true);
    expect(check('loopback-network', 'https://evil.example')).toBe(false);
  });

  it('gives a page nobody sees no permission, not even one the owner gave, and asks nothing', async () => {
    const { request, check, deps, events } = harness();
    await request('media', 'https://meet.example/room');
    const page = stub<WebContents>({ id: 8 });
    markUnseen(page);
    for (const permission of ['media', 'geolocation', 'clipboard-sanitized-write'] as const) {
      expect(await request(permission, 'https://meet.example/room', page)).toBe(false);
      expect(check(permission, 'https://meet.example', page)).toBe(false);
    }
    expect(deps.ask).toHaveBeenCalledOnce();
    // Its page may have closed by the time the download would start.
    for (const from of [page, null]) {
      const event = { preventDefault: vi.fn() };
      events.emit('will-download', event, downloadItem('report.pdf').item, from);
      expect(event.preventDefault).toHaveBeenCalledOnce();
    }
    expect(deps.makeDir).not.toHaveBeenCalled();
  });

  it('asks once per origin for camera, location and clipboard reads, then remembers', async () => {
    const { request, check, deps } = harness(true);
    expect(check('media', 'https://meet.example')).toBe(false);
    const [first, second] = await Promise.all([
      request('media', 'https://meet.example/room'),
      request('media', 'https://meet.example/other'),
    ]);
    expect([first, second]).toEqual([true, true]);
    expect(deps.ask).toHaveBeenCalledTimes(1);
    expect(deps.ask.mock.calls[0]?.[0]).toMatchObject({
      message: 'meet.example wants to use your camera or microphone',
      buttons: ['Allow', 'Block'],
    });
    expect(check('media', 'https://meet.example')).toBe(true);
    expect(check('media', 'https://other.example')).toBe(false);
    expect(check('geolocation', 'https://meet.example')).toBe(false);
  });

  it('remembers a block too', async () => {
    const { request, deps } = harness(false);
    expect(await request('geolocation', 'https://maps.example')).toBe(false);
    expect(await request('geolocation', 'https://maps.example')).toBe(false);
    expect(deps.ask).toHaveBeenCalledTimes(1);
  });

  it('never asks for a frame with no web origin', async () => {
    const { request, deps } = harness(true);
    expect(await request('clipboard-read', 'about:srcdoc')).toBe(false);
    expect(deps.ask).not.toHaveBeenCalled();
  });

  it('refuses devices and screen capture', () => {
    const { session } = harness();
    const deviceHandler = session.setDevicePermissionHandler.mock.calls[0]?.[0];
    expect(deviceHandler?.()).toBe(false);
    const callback = vi.fn();
    session.setDisplayMediaRequestHandler.mock.calls[0]?.[0]?.({}, callback);
    expect(callback).toHaveBeenCalledWith({});
  });

  it('saves downloads in one folder under a fresh, safe name and reports them', () => {
    const { events, existing, downloads, deps } = harness();
    const dir = path.join('/data', 'browser-downloads');
    existing.add(path.join(dir, 'report.pdf'));
    const { item, setSavePath, events: itemEvents } = downloadItem('..\\..\\report.pdf');
    events.emit('will-download', {}, item, { id: 7 });
    expect(deps.makeDir).toHaveBeenCalledWith(dir);
    expect(setSavePath).toHaveBeenCalledWith(path.join(dir, 'report (1).pdf'));
    itemEvents.emit('done', {}, 'completed');
    expect(downloads).toEqual([
      {
        webContentsId: 7,
        url: 'https://example.com/file',
        filename: 'report (1).pdf',
        path: path.join(dir, 'report (1).pdf'),
        state: 'completed',
      },
    ]);
  });
});

describe('download reports', () => {
  it('gives two downloads of the same name running at once a file each', () => {
    const { events } = harness(true, () => null);
    const start = () => {
      const download = downloadItem('same.zip');
      events.emit('will-download', {}, download.item, { id: 7 });
      return download;
    };
    const dir = path.join('/data', 'browser-downloads');
    const [first, second] = [start(), start()];
    expect(first.setSavePath).toHaveBeenCalledWith(path.join(dir, 'same.zip'));
    expect(second.setSavePath).toHaveBeenCalledWith(path.join(dir, 'same (1).zip'));
    // A finished or cancelled download gives its name up; the file on disk guards it from there.
    for (const { events: item } of [first, second]) item.emit('done', {}, 'cancelled');
    const third = start();
    expect(third.setSavePath).toHaveBeenCalledWith(path.join(dir, 'same.zip'));
    third.events.emit('done', {}, 'cancelled');
  });

  it('finds who hears a download as it starts, so it reports after its page has closed', () => {
    const pages = new Map([[7, 'chat-a']]);
    const heard: string[] = [];
    const { events } = harness(true, (id) => {
      const chatId = pages.get(id);
      return chatId ? (download) => heard.push(`${chatId}:${download.state}`) : null;
    });
    const { item, events: itemEvents } = downloadItem('big.zip');
    events.emit('will-download', {}, item, { id: 7 });
    pages.delete(7);
    itemEvents.emit('done', {}, 'completed');
    expect(heard).toEqual(['chat-a:completed']);
  });
});

describe('safeDownloadName', () => {
  it.each([
    ['../../etc/passwd', 'passwd'],
    ['C:\\Users\\me\\x.txt', 'x.txt'],
    ['a<b>:c|d?.txt', 'a_b__c_d_.txt'],
    ['CON.txt', '_CON.txt'],
    ['...', 'download'],
    ['  .hidden  ', 'hidden'],
  ])('%s → %s', (raw, safe) => {
    expect(safeDownloadName(raw)).toBe(safe);
  });
});
