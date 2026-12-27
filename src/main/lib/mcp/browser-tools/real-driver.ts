import { BrowserCdp, resolvePoint, runBrowserAction, snapshotPage } from '../../browser/driver';
import { fieldState } from '../../browser/driver/input';
import { settle } from '../../browser/driver/settle';
import type { BrowserPage } from '../../browser/types';
import type { BrowserDriver, EvaluateOutcome } from './runtime';

const EVALUATE_TIMEOUT_MS = 10_000;

type EvaluateReply = {
  result: { type: string; value?: unknown; description?: string; unserializableValue?: string };
  exceptionDetails?: { text: string; exception?: { description?: string } };
};

function cdpOf(page: BrowserPage): BrowserCdp {
  return BrowserCdp.for(page.webContents);
}

function evaluateReplyText(reply: EvaluateReply): EvaluateOutcome {
  const { result, exceptionDetails } = reply;
  if (exceptionDetails) {
    return { ok: false, error: exceptionDetails.exception?.description ?? exceptionDetails.text };
  }
  if (result.unserializableValue !== undefined)
    return { ok: true, json: result.unserializableValue };
  if (result.type === 'undefined') return { ok: true, json: 'undefined' };
  return { ok: true, json: JSON.stringify(result.value) ?? String(result.description) };
}

/** The driver over each page's single CDP attachment; calls that touch the page share its queue. */
export const REAL_DRIVER: BrowserDriver = {
  snapshot: (page, opts, binding) => {
    const cdp = cdpOf(page);
    return cdp.exclusive(async () => {
      await cdp.ready();
      cdp.assertBound(binding);
      const snapshot = await snapshotPage(cdp, { ...opts, mayReadFrame: binding.mayReadFrame });
      // The page may have committed another document while it was read.
      cdp.assertBound(binding);
      return snapshot;
    });
  },
  act: (page, input, signal, binding) => runBrowserAction(page, input, { signal, binding }),
  evaluate: (page, expression, signal, binding) => {
    const cdp = cdpOf(page);
    return cdp.exclusive(async () => {
      await cdp.ready();
      // Sent to the checked document's own context, so it runs there or nowhere.
      const context = cdp.boundContext(binding);
      const reply = await cdp.evaluateIn<EvaluateReply>(
        context,
        {
          expression,
          awaitPromise: true,
          returnByValue: true,
          userGesture: true,
          timeout: EVALUATE_TIMEOUT_MS,
        },
        EVALUATE_TIMEOUT_MS + 2_000,
      );
      return evaluateReplyText(reply);
    }, signal);
  },
  point: async (page, target) => {
    const cdp = cdpOf(page);
    await cdp.ready();
    return resolvePoint(cdp, target, { hitTest: false, timeoutMs: 1_000 }).catch(() => null);
  },
  typingSecret: async (page) => (await fieldState(cdpOf(page), null)) === 'secret',
  settle: async (page) => {
    const cdp = cdpOf(page);
    await cdp.ready();
    await settle(cdp, cdp.navGen);
  },
  log: (page) => cdpOf(page).log,
};
