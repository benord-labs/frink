import { type ActTarget, isTargetVisible, waitFrame } from './actionability';
import type { BrowserCdp } from './cdp-session';

const LOAD_START_WINDOW_MS = 150;
const LOAD_TIMEOUT_MS = 10_000;
const POLL_MS = 25;
const WAIT_FOR_POLL_MS = 100;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Polls `check` until it is true or `timeoutMs` passes; false on timeout or abort. */
async function pollUntil(
  check: () => boolean | Promise<boolean>,
  timeoutMs: number,
  intervalMs = POLL_MS,
  signal?: AbortSignal,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (signal?.aborted) return false;
    if (await check()) return true;
    if (Date.now() >= deadline) return false;
    await delay(intervalMs);
  }
}

export type Settled = { navigated: boolean; url: string };

/**
 * After a dispatch: one frame, then, if the main frame starts loading within 150 ms, until it
 * stops (at most 10 s). `navigated` means a new document replaced the one the action started on.
 */
export async function settle(
  cdp: BrowserCdp,
  startGen: number,
  signal?: AbortSignal,
): Promise<Settled> {
  if (!cdp.pendingDialog) await waitFrame(cdp);
  const started = () => cdp.loading || cdp.navGen !== startGen || Boolean(cdp.pendingDialog);
  if (await pollUntil(started, LOAD_START_WINDOW_MS, POLL_MS, signal)) {
    await pollUntil(
      () => !cdp.loading || Boolean(cdp.pendingDialog),
      LOAD_TIMEOUT_MS,
      POLL_MS,
      signal,
    );
  }
  return { navigated: cdp.navGen !== startGen, url: cdp.url };
}

/** `origin` is the site the wait may read: a page of another site never meets it. */
export type WaitCondition = ActTarget & {
  text?: string;
  gone?: boolean;
  urlIncludes?: string;
  origin: string | null;
};

/** Read in that site's document only: Chromium refuses the context once the document is gone. */
async function pageHasText(cdp: BrowserCdp, text: string, origin: string | null): Promise<boolean> {
  const { result } = await cdp.evaluateIn<{ result: { value?: boolean } }>(cdp.contextFor(origin), {
    expression: `(document.documentElement?.innerText ?? '').includes(${JSON.stringify(text)})`,
    returnByValue: true,
  });
  return result.value === true;
}

/** Whether each named thing is there now: the URL part, the text, the target. */
function presenceChecks(cdp: BrowserCdp, cond: WaitCondition): Array<() => Promise<boolean>> {
  const { urlIncludes, text } = cond;
  const checks: Array<() => Promise<boolean>> = [];
  if (urlIncludes !== undefined) checks.push(async () => cdp.url.includes(urlIncludes));
  if (text !== undefined) checks.push(() => pageHasText(cdp, text, cond.origin));
  if (cond.ref || cond.selector) checks.push(() => isTargetVisible(cdp, cond));
  return checks;
}

/** Every named thing is there, or with `gone`, every one is not, all in one document of `origin`:
 * before each read and after the last, the page must still show the document the poll began on. */
async function conditionMet(cdp: BrowserCdp, cond: WaitCondition): Promise<boolean> {
  const checked = { navGen: cdp.navGen, origin: cond.origin };
  for (const present of presenceChecks(cdp, cond)) {
    if (!cdp.isBound(checked) || (await present()) === Boolean(cond.gone)) return false;
  }
  return cdp.isBound(checked);
}

/** Polls every 100 ms; a navigation mid-wait does not end it, but only `origin`'s pages are read. */
export function waitForCondition(
  cdp: BrowserCdp,
  cond: WaitCondition,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<boolean> {
  const check = () => conditionMet(cdp, cond).catch(() => false);
  return pollUntil(check, timeoutMs, WAIT_FOR_POLL_MS, signal);
}
