import { topDocumentOrigin } from '../../../../shared/lib/browser/origin';
import type { EmulationState, ViewRect } from '../../../../shared/types/browser';
import type { ArtifactFile } from '../../../../shared/types/chat-artifacts';
import { type EncodedImage, toLosslessFrame, writeArtifactFile } from '../../chat-artifacts';
import { createId } from '../../db/utils';
import { turnsSoFar } from '../hand-over';
import type { AgentLease, BrowserPage } from '../types';
import { type CapturedImage, captureFrame, type PageFrame } from './capture';
import { type Bitmap, DIFF_MAX_WIDTH, diffFrames, type PixelBox } from './image-diff';

/** Pause after fonts and two frames, for transitions started by the last change. */
export const PROOF_SETTLE_MS = 150;

/** How one sub-chat's page looked before a change, kept in memory until compared. */
export type ProofBaseline = {
  readonly id: string;
  readonly url: string;
  /** The origin the captured document ran as; comparing from another site gates this one. */
  readonly origin: string | null;
  readonly emulation: EmulationState;
  /** Lossless, 1 px per CSS px of the viewport. */
  readonly frame: EncodedImage;
  readonly diff: Bitmap;
  /** Viewport CSS px. */
  readonly masks: readonly ViewRect[];
  readonly maskSelectors: readonly string[];
  readonly auto: boolean;
  readonly executionId: string | null;
  /** Taken automatically, or already compared: the next turn's automatic baseline replaces it. */
  replaceable: boolean;
  file: Promise<ArtifactFile> | null;
};

export type ProofComparison = {
  /** The after frame, lossless, in the same pixels as `regions`. */
  frame: EncodedImage;
  /** Changed areas in the after frame's own pixels. */
  regions: PixelBox[];
  changedPct: number;
  sizeChanged: boolean;
  /** After-frame pixels per viewport CSS px. */
  frameScale: number;
};

const baselines = new WeakMap<BrowserPage, Map<string, ProofBaseline>>();

function diffBitmap(image: CapturedImage, frame: EncodedImage): Bitmap {
  const width = Math.min(DIFF_MAX_WIDTH, frame.width);
  const height = Math.max(1, Math.round((frame.height * width) / frame.width));
  const data = image.resize({ width, height, quality: 'good' }).toBitmap();
  return { width, height, data };
}

function scaleBox(box: PixelBox, factor: number): PixelBox {
  return {
    x: Math.round(box.x * factor),
    y: Math.round(box.y * factor),
    w: Math.round(box.w * factor),
    h: Math.round(box.h * factor),
  };
}

function rectToBox(rect: ViewRect): PixelBox {
  return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
}

export function baselineFor(page: BrowserPage, subChatId: string): ProofBaseline | null {
  return baselines.get(page)?.get(subChatId) ?? null;
}

export function rememberBaseline(
  page: BrowserPage,
  subChatId: string,
  capture: PageFrame,
  meta: {
    url: string;
    origin: string | null;
    emulation: EmulationState;
    maskSelectors: readonly string[];
    auto: boolean;
    executionId?: string;
  },
): ProofBaseline {
  const frame = toLosslessFrame(capture.image, capture.cssWidth);
  const baseline: ProofBaseline = {
    id: createId(),
    url: meta.url,
    origin: meta.origin,
    emulation: meta.emulation,
    frame,
    diff: diffBitmap(capture.image, frame),
    masks: capture.masks,
    maskSelectors: meta.maskSelectors,
    auto: meta.auto,
    executionId: meta.executionId ?? null,
    replaceable: meta.auto,
    file: null,
  };
  const forPage = baselines.get(page) ?? new Map<string, ProofBaseline>();
  forPage.set(subChatId, baseline);
  baselines.set(page, forPage);
  return baseline;
}

/** Writes the baseline's before file once, the first time a card or the agent needs it; a failed
 * write is tried again on the next call. */
export function baselineFile(
  baseline: ProofBaseline,
  subChatId: string,
  root: string,
): Promise<ArtifactFile> {
  const { bytes, width, height } = baseline.frame;
  baseline.file ??= writeArtifactFile(
    subChatId,
    `${baseline.id}.before.png`,
    bytes,
    { width, height, mime: 'image/png' },
    root,
  ).catch((error) => {
    baseline.file = null;
    throw error;
  });
  return baseline.file;
}

/** Diffs a fresh capture against the baseline, leaving out masks from both captures. A compared
 * baseline gives way to the next turn's automatic one. */
export function compareToBaseline(baseline: ProofBaseline, capture: PageFrame): ProofComparison {
  const frame = toLosslessFrame(capture.image, capture.cssWidth);
  const frameScale = frame.width / Math.max(1, capture.cssWidth);
  baseline.replaceable = true;
  const before = baseline.frame;
  if (before.width !== frame.width || before.height !== frame.height) {
    return { frame, regions: [], changedPct: 100, sizeChanged: true, frameScale };
  }
  const after = diffBitmap(capture.image, frame);
  const toDiff = after.width / frame.width;
  const masks = [...baseline.masks, ...capture.masks].map((rect) =>
    scaleBox(rectToBox(rect), frameScale * toDiff),
  );
  const diff = diffFrames(baseline.diff, after, masks);
  const regions = diff.regions.map((box) => clampBox(scaleBox(box, 1 / toDiff), frame));
  return { frame, regions, changedPct: diff.changedPct, sizeChanged: false, frameScale };
}

function clampBox(box: PixelBox, frame: EncodedImage): PixelBox {
  return {
    ...box,
    w: Math.min(box.w, frame.width - box.x),
    h: Math.min(box.h, frame.height - box.y),
  };
}

function isLiveWebPage(page: BrowserPage): boolean {
  if (page.tier !== 'visible' && page.tier !== 'hidden') return false;
  const state = page.state();
  return !state.crashed && !state.loading && /^https?:\/\//i.test(state.url);
}

/**
 * The automatic baseline at turn start: only for a live, awake web page this sub-chat already has,
 * never replacing a baseline the agent took and has not compared yet. Throws on capture failure.
 */
export async function takeAutoBaseline(
  page: BrowserPage,
  { chatId, subChatId, executionId }: { chatId: string; subChatId: string; executionId: string },
  emulation: EmulationState,
  lease: AgentLease,
): Promise<ProofBaseline | null> {
  if (!isLiveWebPage(page)) return null;
  const existing = baselineFor(page, subChatId);
  if (existing && (!existing.replaceable || existing.executionId === executionId)) return null;
  const url = page.state().url;
  const turns = turnsSoFar(chatId);
  // Its own holder, so the page is throttled again soon after instead of for the whole turn.
  const holder = `proof-baseline:${executionId}`;
  lease.acquire(page.webContents, holder);
  try {
    const capture = await captureFrame(page, { mask: [], waitMs: PROOF_SETTLE_MS });
    // The owner got the page meanwhile, so it can show what no agent may see.
    if (turnsSoFar(chatId) !== turns) return null;
    // A baseline taken while this one was capturing, by the agent or another turn, wins.
    if (page.state().url !== url || baselineFor(page, subChatId) !== existing) return null;
    return rememberBaseline(page, subChatId, capture, {
      url,
      origin: topDocumentOrigin(url),
      emulation,
      maskSelectors: [],
      auto: true,
      executionId,
    });
  } finally {
    lease.release(holder);
  }
}
