import { BrowserCdp, resolvePoint, runBrowserAction, runGuarded, snapshotPage, writtenOn } from '../../browser/driver';
import { fieldState } from '../../browser/driver/input';
import { settle } from '../../browser/driver/settle';
import type { BrowserPage } from '../../browser/types';
import type { BrowserDriver, EvaluateOutcome } from './runtime';

const EVALUATE_TIMEOUT_MS = 10_000;
const WOULD_SEND = 'It would send a message.';
/** Chromium's words for a script it stopped because it would change something. */
const SIDE_EFFECT = /^EvalError: Possible side-effect/;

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
  act: (page, input, signal, binding, maySend) =>
    runBrowserAction(page, input, { signal, binding, maySend }),
  evaluate: (page, { expression, sends }, signal, binding, maySend) => {
    const cdp = cdpOf(page);
    return cdp.exclusive(async () => {
      await cdp.ready();
      // Sent to the checked document's own context, so it runs there or nowhere.
      const context = cdp.boundContext(binding);
      const run = (throwOnSideEffect: boolean) =>
        cdp.evaluateIn<EvaluateReply>(
          context,
          {
            expression,
            awaitPromise: true,
            returnByValue: true,
            userGesture: true,
            timeout: EVALUATE_TIMEOUT_MS,
            throwOnSideEffect,
          },
          EVALUATE_TIMEOUT_MS + 2_000,
        );
      if (!maySend) return evaluateReplyText(await run(false));
      let written = await writtenOn(cdp, binding.mayReadFrame);
      if (written) {
        // A script that only reads cannot send; Chromium stops any other before it changes a thing.
        const read = evaluateReplyText(await run(true));
        if (read.ok || !SIDE_EFFECT.test(read.error)) return read;
        // The owner may have typed while the script was tried.
        written = await writtenOn(cdp, binding.mayReadFrame);
      }
      const isShort = written?.isUnsure && sends === false;
      const isApproved = Boolean(written && !isShort && maySend(written, true));
      if (written && !written.isUnsure && !isApproved)
        return { ok: false, error: WOULD_SEND, held: written };
      const { outcome, held } = await runGuarded(cdp, context, () => run(false), {
        asksShort: sends !== false,
        isApproved,
        onUsed: () => void (written && maySend(written)),
      });
      const wrote = held ? await writtenOn(cdp, binding.mayReadFrame) : null;
      return wrote
        ? { ok: false, error: WOULD_SEND, held: wrote, hasRun: true }
        : evaluateReplyText(outcome);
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
