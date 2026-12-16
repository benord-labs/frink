import {
  BROWSER_VIEWPORT_PRESETS,
  type BrowserViewportPresetId,
} from '../../../../shared/lib/browser/viewport-presets';
import type { BrowserColorScheme } from '../../../../shared/types/browser';
import { withTemporaryEmulation } from '../emulation/emulate';
import { captureFrame, type PageFrame } from '../proof';
import type { BrowserPage, BrowserSession } from '../types';

const SHEET_DEFAULT_VIEWPORTS: readonly BrowserViewportPresetId[] = [
  'iphone-12-pro',
  'ipad-mini',
  'desktop-1440',
];
const SHEET_DEFAULT_SCHEMES: readonly BrowserColorScheme[] = ['light', 'dark'];
/** A new viewport relayouts the page; give it a little longer than a proof capture. */
const SHEET_SETTLE_MS = 250;

export type SheetCell = { viewport: BrowserViewportPresetId; scheme: BrowserColorScheme };

/** Every viewport in every scheme, viewport by viewport so each size lays out once. */
export function sheetCells(
  viewports: readonly BrowserViewportPresetId[] = SHEET_DEFAULT_VIEWPORTS,
  schemes: readonly BrowserColorScheme[] = SHEET_DEFAULT_SCHEMES,
): SheetCell[] {
  const uniqueSchemes = [...new Set(schemes)];
  return [...new Set(viewports)].flatMap((viewport) =>
    uniqueSchemes.map((scheme) => ({ viewport, scheme })),
  );
}

/** The panel caption while a cell runs, e.g. 'Checking iPhone 12 Pro · dark'. */
export function cellCaption(cell: SheetCell): string {
  return `Checking ${BROWSER_VIEWPORT_PRESETS[cell.viewport].label} · ${cell.scheme}`;
}

/** Captures cells one by one in the same page, so login and app state carry over. Cell emulation
 * is this page's only, and the session's own always comes back, even after a failure. */
export async function captureSheet<T>(
  page: BrowserPage,
  session: BrowserSession,
  cells: readonly SheetCell[],
  opts: {
    signal: AbortSignal;
    onCell: (cell: SheetCell) => void;
    save: (cell: SheetCell, frame: PageFrame) => Promise<T>;
  },
): Promise<T[]> {
  const base = session.state().emulation;
  return withTemporaryEmulation(page.cdp, base, async (apply) => {
    const saved: T[] = [];
    for (const cell of cells) {
      opts.signal.throwIfAborted();
      opts.onCell(cell);
      await apply({ ...base, viewport: cell.viewport, colorScheme: cell.scheme });
      const frame = await captureFrame(page, { mask: [], waitMs: SHEET_SETTLE_MS });
      saved.push(await opts.save(cell, frame));
    }
    return saved;
  });
}
