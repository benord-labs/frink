import type { WebContents } from 'electron';
import type { BrowserCdpListener, CdpParams } from '../types';

/** The webContents.debugger surface the driver needs; tests replace it with a fake. */
export type CdpWire = {
  attach(): void;
  isAttached(): boolean;
  sendCommand(method: string, params: CdpParams, sessionId?: string): Promise<CdpParams>;
  onMessage(fn: BrowserCdpListener): void;
  onDetach(fn: (reason: string) => void): void;
  url(): string;
  /** The committed main frame's own origin, when known. */
  frameOrigin(): string | undefined;
  isDestroyed(): boolean;
  /** Resolves once the page has committed a document (Page.enable stalls until then). */
  waitForCommit(timeoutMs: number): Promise<void>;
};

function waitForCommit(wc: WebContents, timeoutMs: number): Promise<void> {
  if (wc.getURL()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      wc.off('did-navigate', done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    wc.on('did-navigate', done);
  });
}

/** The committed main frame's own origin; it differs from the URL for a blank page a site made. */
export function mainFrameOrigin(wc: WebContents): string | undefined {
  try {
    return wc.isDestroyed() ? undefined : wc.mainFrame?.origin;
  } catch {
    return undefined;
  }
}

/** The live page's debugger as the driver's wire. */
export function wireFor(wc: WebContents): CdpWire {
  const dbg = wc.debugger;
  return {
    attach: () => dbg.attach('1.3'),
    isAttached: () => dbg.isAttached(),
    sendCommand: (method, params, sessionId) => dbg.sendCommand(method, params, sessionId),
    onMessage: (fn) => {
      dbg.on('message', (_event, method, params, sessionId) =>
        fn(method, params, sessionId || undefined),
      );
    },
    onDetach: (fn) => {
      dbg.on('detach', (_event, reason) => fn(reason));
    },
    url: () => (wc.isDestroyed() ? '' : wc.getURL()),
    frameOrigin: () => mainFrameOrigin(wc),
    isDestroyed: () => wc.isDestroyed(),
    waitForCommit: (timeoutMs) => waitForCommit(wc, timeoutMs),
  };
}

type Sender = { send<T>(method: string, params?: CdpParams): Promise<T> };

/** Opens a world of Frink's own in the page's main frame, whose scripts the page's cannot reach. */
export async function openIsolatedWorld(cdp: Sender, worldName: string): Promise<number> {
  const { frameTree } = await cdp.send<{ frameTree: { frame: { id: string } } }>(
    'Page.getFrameTree',
  );
  const { executionContextId } = await cdp.send<{ executionContextId: number }>(
    'Page.createIsolatedWorld',
    { frameId: frameTree.frame.id, worldName },
  );
  return executionContextId;
}
