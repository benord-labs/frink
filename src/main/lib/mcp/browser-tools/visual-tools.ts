import { rm } from 'node:fs/promises';
import path from 'node:path';
import { nativeImage } from 'electron';
import { BROWSER_VIEWPORT_PRESETS } from '../../../../shared/lib/browser/viewport-presets';
import type {
  BrowserProofOutput,
  BrowserProofRegion,
  BrowserSheetOutput,
  EmulationState,
} from '../../../../shared/types/browser';
import type { ChatArtifact, PageIssues } from '../../../../shared/types/chat-artifacts';
import { PageNavigatedError, toPageIssues } from '../../browser/driver';
import { sameEmulation } from '../../browser/emulation';
import {
  baselineFile,
  baselineFor,
  type CapturedImage,
  captureFrame,
  compareToBaseline,
  nameRegionsAt,
  outlineBoxes,
  type PageFrame,
  type PixelBox,
  PROOF_SETTLE_MS,
  type ProofBaseline,
  type ProofComparison,
  rememberBaseline,
  withPageEmulation,
} from '../../browser/proof';
import { cleanPageText, screenshotPreface } from '../../browser/safety';
import { captureSheet, cellCaption, type SheetCell, sheetCells } from '../../browser/sheet';
import { takeAgentProblems } from '../../browser/watch';
import { type ModelView, toModelView, writeArtifactFile } from '../../chat-artifacts';
import { createId } from '../../db/utils';
import { artifactToolResult, type McpContentBlock, type McpToolResult } from '../tool-result';
import {
  type BrowserToolContext,
  type BrowserToolDeps,
  CARD_NOT_SHOWN,
  gateOrigin,
  isResult,
  navigatedSince,
  openPageEnv,
  type PageEnv,
  pageResult,
  runAgentAction,
  textBlock,
  untrusted,
} from './runtime';
import type { BrowserProofInput, BrowserSheetInput } from './schemas';

const TITLE_MAX = 120;
const BASELINE_SAVED =
  'Baseline saved. Make your change, then call browser_proof with step "compare" once the page shows it.';
const NO_BASELINE =
  'There is no baseline for this page yet. Call browser_proof with step "baseline" before you change anything, then "compare" once the page shows your change.';
const KEPT_DEVICE =
  'The device settings changed since the baseline and the user has this page, so it was compared as it looks now.';

/** The folder the chat-artifact files of this sub-chat live under. */
function artifactsRoot(env: PageEnv): string {
  return path.dirname(env.deps.artifactsDir(env.ctx.subChatId));
}

function hasIssues(issues: PageIssues): boolean {
  return issues.console.length > 0 || issues.network.length > 0;
}

function pageRef(env: PageEnv): { url: string; title: string } {
  const { url, title } = env.page.state();
  return { url, title: cleanPageText(title, TITLE_MAX) };
}

function imageBlocks(env: PageEnv, model: readonly ModelView[]): McpContentBlock[] {
  if (model.length === 0) return [];
  const pixels = model.map((view): McpContentBlock => ({
    type: 'image',
    data: view.bytes.toString('base64'),
    mimeType: 'image/jpeg',
  }));
  return [textBlock(screenshotPreface(env.origin ?? env.page.state().url)), ...pixels];
}

async function proofBaseline(env: PageEnv, input: BrowserProofInput): Promise<McpToolResult> {
  const { ctx, page, session } = env;
  const mask = input.mask ?? [];
  const frame = await captureFrame(page, { mask, waitMs: PROOF_SETTLE_MS });
  const navigated = navigatedSince(env);
  if (navigated) return navigated;
  const baseline = rememberBaseline(page, ctx.subChatId, frame, {
    url: page.state().url,
    origin: env.origin,
    emulation: session.state().emulation,
    maskSelectors: mask,
    auto: false,
    executionId: ctx.executionId,
  });
  const file = await baselineFile(baseline, ctx.subChatId, artifactsRoot(env));
  const payload: BrowserProofOutput = { step: 'baseline', pageId: page.id, path: file.path };
  return pageResult(env, [textBlock(BASELINE_SAVED), textBlock(JSON.stringify(payload))]);
}

type Measured = { frame: PageFrame; comparison: ProofComparison; names: Array<string | undefined> };

/** Where to name a region: new content usually starts at its top, so look near there. */
function namingPoint(box: PixelBox, scale: number): { x: number; y: number } {
  return { x: (box.x + box.w / 2) / scale, y: (box.y + Math.min(box.h / 2, 24)) / scale };
}

/** Captures and diffs, and names the regions while the page still has the baseline's layout. */
async function measureChange(
  env: PageEnv,
  baseline: ProofBaseline,
  mask: readonly string[],
): Promise<Measured> {
  const frame = await captureFrame(env.page, { mask, waitMs: PROOF_SETTLE_MS });
  const comparison = compareToBaseline(baseline, frame);
  const points = comparison.regions.map((box) => namingPoint(box, comparison.frameScale));
  return { frame, comparison, names: await nameRegionsAt(env.page.cdp, points) };
}

/** The baseline's device settings, unless the user has the page: then it stays as they see it. */
function compareEmulation(env: PageEnv, baseline: ProofBaseline): EmulationState {
  const human = env.page.state().controller.kind === 'human';
  return human ? env.session.state().emulation : baseline.emulation;
}

function proofNotes(env: PageEnv, baseline: ProofBaseline, measured: Measured): string[] {
  const notes: string[] = [];
  if (!sameEmulation(compareEmulation(env, baseline), baseline.emulation)) notes.push(KEPT_DEVICE);
  const url = env.page.state().url;
  if (url !== baseline.url) notes.push(`The page was on ${baseline.url} at the baseline.`);
  const { frame } = measured.comparison;
  if (measured.comparison.sizeChanged) {
    const was = `${baseline.frame.width}x${baseline.frame.height}`;
    notes.push(
      `The page size changed from ${was} to ${frame.width}x${frame.height}, so nothing was compared. Take a new baseline at this size.`,
    );
  }
  return notes;
}

function proofSummary(baseline: ProofBaseline, comparison: ProofComparison): string {
  const source = baseline.auto
    ? 'taken automatically when this turn started'
    : 'from your baseline call';
  if (comparison.sizeChanged) {
    return `The page size changed since the baseline (${source}), so nothing could be compared. The user sees both frames in a card.`;
  }
  const count = comparison.regions.length;
  if (count === 0)
    return `No visible change since the baseline (${source}). The user sees a before/after card.`;
  const regions = count === 1 ? '1 region' : `${count} regions`;
  return `${comparison.changedPct}% of the page changed since the baseline (${source}), in ${regions}. The user sees a before/after card with them outlined.`;
}

function cssRegions(measured: Measured): BrowserProofRegion[] {
  const scale = measured.comparison.frameScale;
  return measured.comparison.regions.map((box, index) => {
    const near = measured.names[index];
    return {
      x: Math.round(box.x / scale),
      y: Math.round(box.y / scale),
      w: Math.round(box.w / scale),
      h: Math.round(box.h / scale),
      ...(near && { near }),
    };
  });
}

/** The after frame with the changed regions outlined, sized for the model. */
function outlinedAfter(measured: Measured): ModelView {
  const { width, height } = measured.comparison.frame;
  const sized = measured.frame.image.resize({ width, height, quality: 'good' });
  const data = outlineBoxes({ width, height, data: sized.toBitmap() }, measured.comparison.regions);
  const outlined: CapturedImage = nativeImage.createFromBitmap(Buffer.from(data), {
    width,
    height,
  });
  return toModelView(outlined, measured.frame.cssWidth);
}

async function proofCompare(env: PageEnv, input: BrowserProofInput): Promise<McpToolResult> {
  const { ctx, deps, page, session } = env;
  const baseline = baselineFor(page, ctx.subChatId);
  if (!baseline) return pageResult(env, [textBlock(NO_BASELINE)], { isError: true });
  if (baseline.origin !== env.origin) {
    const refused = await gateOrigin(ctx, deps, baseline.origin);
    if (refused) return refused;
  }
  const measured = await withPageEmulation(page, session, compareEmulation(env, baseline), () =>
    measureChange(env, baseline, input.mask ?? baseline.maskSelectors),
  );
  const navigated = navigatedSince(env);
  if (navigated) return navigated;
  const { comparison } = measured;
  const id = createId();
  const root = artifactsRoot(env);
  const { bytes, width, height } = comparison.frame;
  const [beforeWrite, afterWrite] = await Promise.allSettled([
    baselineFile(baseline, ctx.subChatId, root),
    writeArtifactFile(
      ctx.subChatId,
      `${id}.after.png`,
      bytes,
      { width, height, mime: 'image/png' },
      root,
    ),
  ]);
  if (beforeWrite.status === 'rejected') {
    // The cached before file stays for the next compare; only this call's after file goes.
    if (afterWrite.status === 'fulfilled') await rm(afterWrite.value.path, { force: true });
    throw beforeWrite.reason;
  }
  if (afterWrite.status === 'rejected') throw afterWrite.reason;
  const before = beforeWrite.value;
  const after = afterWrite.value;
  const problems = takeAgentProblems(deps.driver.log(page));
  const issues = toPageIssues(problems.entries);
  const artifact: ChatArtifact = {
    v: 1,
    id,
    createdAt: Date.now(),
    kind: 'proof',
    page: pageRef(env),
    before,
    after,
    regions: comparison.regions,
    changedPct: comparison.changedPct,
    ...(hasIssues(issues) && { issues }),
  };
  const shown = deps.publish(ctx.executionId, ctx.subChatId, artifact);
  const notes = proofNotes(env, baseline, measured);
  const payload: BrowserProofOutput = {
    step: 'compare',
    pageId: page.id,
    artifactId: id,
    changedPct: comparison.changedPct,
    regions: cssRegions(measured),
    path: after.path,
    ...(notes.length > 0 && { notes }),
  };
  const model = input.includeImage ? [outlinedAfter(measured)] : [];
  const body = [
    textBlock(proofSummary(baseline, comparison)),
    ...(shown ? [] : [textBlock(CARD_NOT_SHOWN)]),
    untrusted(env, JSON.stringify(payload), 'snapshot'),
    ...imageBlocks(env, model),
  ];
  return pageResult(env, body, { problems });
}

/** browser_proof: a baseline now, or a before/after card against the last one. Only reads, so it
 * works in plan mode and while the user has the page. */
export async function browserProof(
  input: BrowserProofInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  const env = await openPageEnv(ctx, deps, input.pageId);
  if (isResult(env)) return env;
  return input.step === 'baseline' ? proofBaseline(env, input) : proofCompare(env, input);
}

type SheetArtifactCell = Extract<ChatArtifact, { kind: 'contact-sheet' }>['cells'][number];
type SavedCell = { cell: SheetCell; artifactCell: SheetArtifactCell; model: ModelView };

async function saveCell(
  env: PageEnv,
  id: string,
  index: number,
  cell: SheetCell,
  frame: PageFrame,
): Promise<SavedCell> {
  // No file is kept of a capture that may show a document the check never saw.
  if (navigatedSince(env)) throw new PageNavigatedError();
  const width = BROWSER_VIEWPORT_PRESETS[cell.viewport].width;
  // The device's own width: a page without a viewport tag lays out at 980 px on phones.
  const model = toModelView(frame.image, width);
  // File variants are letters only: cella, cellb, …
  const name = `${id}.cell${String.fromCharCode(97 + index)}.jpg`;
  const view = await writeArtifactFile(
    env.ctx.subChatId,
    name,
    model.bytes,
    { width: model.width, height: model.height, mime: 'image/jpeg' },
    artifactsRoot(env),
  );
  return { cell, artifactCell: { width, theme: cell.scheme, view }, model };
}

/** browser_sheet: every cell in the same page under emulation, then one contact-sheet card. */
export async function browserSheet(
  input: BrowserSheetInput,
  ctx: BrowserToolContext,
  deps: BrowserToolDeps,
): Promise<McpToolResult> {
  const env = await openPageEnv(ctx, deps, input.pageId);
  if (isResult(env)) return env;
  const { page, session } = env;
  const cells = sheetCells(input.viewports, input.schemes);
  const id = createId();
  let index = 0;
  const run = await runAgentAction(env, { caption: () => 'Checking screen sizes' }, (signal) =>
    captureSheet(page, session, cells, {
      signal,
      onCell: (cell) => page.update({ caption: cellCaption(cell) }),
      save: (cell, frame) => saveCell(env, id, index++, cell, frame),
    }),
  );
  if (!run.ok) return pageResult(env, [textBlock(run.message)], { isError: true, unbound: true });
  const navigated = navigatedSince(env);
  if (navigated) return navigated;
  const artifact: ChatArtifact = {
    v: 1,
    id,
    createdAt: Date.now(),
    kind: 'contact-sheet',
    page: pageRef(env),
    cells: run.value.map((saved) => saved.artifactCell),
  };
  const shown = deps.publish(ctx.executionId, ctx.subChatId, artifact);
  const payload: BrowserSheetOutput = {
    artifactId: id,
    pageId: page.id,
    cells: run.value.map(({ cell, artifactCell }) => ({
      viewport: cell.viewport,
      theme: cell.scheme,
      path: artifactCell.view.path,
    })),
  };
  const model = input.includeImage ? run.value.map((saved) => saved.model) : [];
  const result = artifactToolResult(payload);
  const unseen = shown ? [] : [textBlock(CARD_NOT_SHOWN)];
  return pageResult(env, [...result.content, ...unseen, ...imageBlocks(env, model)], {
    structured: model.length ? undefined : result.structuredContent,
  });
}
