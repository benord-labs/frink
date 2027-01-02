import type {
  BrowserConsoleOutput,
  BrowserScreenshotOutput,
  ViewRect,
} from '../../../../shared/types/browser';
import { noteSiteRead } from '../../bot/site-turns';
import { withOverlayHidden } from '../../browser/control';
import { toPageIssues } from '../../browser/driver';
import { cleanPageText, screenshotPreface } from '../../browser/safety';
import { markAgentSeen, takeAgentProblems } from '../../browser/watch';
import { artifactToolResult, type McpToolResult } from '../tool-result';
import {
  binding,
  type BrowserToolContext,
  type BrowserToolDeps,
  CARD_NOT_SHOWN,
  failure,
  isResult,
  navigatedSince,
  openPageEnv,
  type PageEnv,
  pageResult,
  textBlock,
  untrusted,
} from './runtime';
import type { BrowserConsoleInput, BrowserScreenshotInput, BrowserSnapshotInput } from './schemas';

const TITLE_MAX = 120;
const RING_READ = 200;

type LayoutMetrics = {
  cssLayoutViewport: { pageX: number; pageY: number; clientWidth: number };
  cssContentSize: { width: number };
};

export async function browserSnapshot(
  input: BrowserSnapshotInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  const env = await openPageEnv(ctx, deps, input.pageId);
  if (isResult(env)) return env;
  const { pageId: _page, ...opts } = input;
  const snapshot = await deps.driver.snapshot(env.page, opts, binding(env));
  noteSiteRead(ctx.subChatId, env.origin);
  return pageResult(env, [untrusted(env, snapshot.text, 'snapshot')]);
}

export async function browserConsole(
  input: BrowserConsoleInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  const env = await openPageEnv(ctx, deps, input.pageId);
  if (isResult(env)) return env;
  const log = deps.driver.log(env.page);
  const drain = log.drainSince(0, RING_READ);
  const wanted = drain.entries.filter((item) => input.level === 'warning' || item.kind !== 'warn');
  const kept = wanted.slice(-input.limit);
  markAgentSeen(log);
  const payload: BrowserConsoleOutput = {
    pageId: env.page.id,
    issues: toPageIssues(kept),
    omitted: drain.omitted + wanted.length - kept.length,
  };
  return pageResult(env, [untrusted(env, JSON.stringify(payload), 'console')], {
    problems: { lines: [] },
  });
}

/** What to capture, in page CSS px, and how wide that is, so the model copy maps back to CSS. */
async function captureArea(
  env: PageEnv,
  input: BrowserScreenshotInput,
): Promise<{ clip?: ViewRect; cssWidth: number } | McpToolResult> {
  if (!input.ref) {
    const metrics = await env.page.cdp.send<LayoutMetrics>('Page.getLayoutMetrics');
    const cssWidth = input.fullPage
      ? metrics.cssContentSize.width
      : metrics.cssLayoutViewport.clientWidth;
    return { cssWidth };
  }
  // point() scrolls the element into view, so the scroll offset is read after it.
  const point = await env.deps.driver.point(env.page, { ref: input.ref });
  if (!point?.box) {
    return failure(
      `${input.ref} is not on the page right now. Call browser_snapshot for fresh refs.`,
    );
  }
  const metrics = await env.page.cdp.send<LayoutMetrics>('Page.getLayoutMetrics');
  const { pageX, pageY } = metrics.cssLayoutViewport;
  const { box } = point;
  return { clip: { ...box, x: box.x + pageX, y: box.y + pageY }, cssWidth: box.width };
}

/** Captures through CDP with the overlay hidden, saves the card's files, publishes the card, and
 * returns the paths plus the model-sized JPEG unless includeImage is false. */
export async function browserScreenshot(
  input: BrowserScreenshotInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  const env = await openPageEnv(ctx, deps, input.pageId);
  if (isResult(env)) return env;
  const { page } = env;
  const area = await captureArea(env, input);
  if (isResult(area)) return area;
  const image = await withOverlayHidden(page.webContents, () =>
    page.screenshot({ format: 'png', fullPage: input.fullPage, clip: area.clip, overlay: 'hide' }),
  );
  // No card is kept of a capture that may show another document.
  const navigated = navigatedSince(env);
  if (navigated) return navigated;
  noteSiteRead(ctx.subChatId, env.origin);
  const problems = takeAgentProblems(deps.driver.log(page));
  const issues = toPageIssues(problems.entries);
  const state = page.state();
  const title = cleanPageText(state.title, TITLE_MAX);
  const { artifact, model } = await deps.saveScreenshot({
    subChatId: ctx.subChatId,
    image,
    cssWidth: area.cssWidth,
    page: { url: state.url, title },
    issues,
  });
  const shown = deps.publish(ctx.executionId, ctx.subChatId, artifact);
  const payload: BrowserScreenshotOutput = {
    artifactId: artifact.id,
    pageId: page.id,
    origin: env.origin,
    path: artifact.view.path,
    fullPath: artifact.full.path,
    width: model.width,
    height: model.height,
    scale: model.scale,
    truncated: model.truncated,
    issues: { console: issues.console.length, network: issues.network.length },
  };
  const images = input.includeImage
    ? [{ bytes: model.bytes, mimeType: 'image/jpeg' as const }]
    : [];
  const result = artifactToolResult(payload, images);
  const [json, ...pixels] = result.content;
  const preface = pixels.length ? [textBlock(screenshotPreface(env.origin ?? state.url))] : [];
  const unseen = shown ? [] : [textBlock(CARD_NOT_SHOWN)];
  return pageResult(env, [json, ...unseen, ...preface, ...pixels], {
    problems,
    structured: result.structuredContent,
  });
}
