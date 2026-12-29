import log from 'electron-log';
import { z } from 'zod';
import type { BrowserCdp } from '../driver';

/** A page that prints opens a window, and nobody is there to close it. What the page itself puts in
 * place of `toLowerCase` or `apply` does not bring printing back. */
export const NO_PRINTING = `(() => {
  const { apply } = Reflect;
  const { toLowerCase } = String.prototype;
  const { execCommand } = Document.prototype;
  window.print = () => undefined;
  Document.prototype.execCommand = function (command, ...rest) {
    const name = \`\${command}\`;
    return apply(toLowerCase, name, []) !== 'print' && apply(execCommand, this, [name, ...rest]);
  };
})();`;

const attachedSchema = z.object({
  sessionId: z.string(),
  targetInfo: z.object({ type: z.string() }),
});
/** A frame of another site has a process of its own, which starts only once it is told to. */
const HOLD = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };

/** Readies a frame that waits to start, then lets it. A worker cannot print, so it just starts. */
async function start(cdp: BrowserCdp, sessionId: string, isFrame: boolean): Promise<void> {
  const send = (method: string, params = {}) => cdp.sendUnchecked(method, params, sessionId);
  // A frame told to start before it has answered these never does.
  if (isFrame) {
    await Promise.all([
      send('Target.setAutoAttach', HOLD),
      send('Page.enable'),
      send('Page.addScriptToEvaluateOnNewDocument', { source: NO_PRINTING }),
    ]);
  }
  await send('Runtime.runIfWaitingForDebugger');
}

/** Keeps the page and every frame in it from printing, from their first script on. */
export async function forbidPrinting(cdp: BrowserCdp): Promise<void> {
  cdp.on((method, params) => {
    if (method !== 'Target.attachedToTarget') return;
    const { sessionId, targetInfo } = attachedSchema.parse(params);
    start(cdp, sessionId, targetInfo.type === 'iframe').catch((error: Error) =>
      // It is gone, or stays held: either way it prints nothing.
      log.debug('[browser] a frame of an unseen page did not start', error.message),
    );
  });
  await cdp.send('Target.setAutoAttach', HOLD);
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: NO_PRINTING });
}
