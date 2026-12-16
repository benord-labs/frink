/** Raw pixels, 4 bytes each in Electron's `toBitmap()` order; both frames of a diff share it. */
export type Bitmap = { width: number; height: number; data: Uint8Array };

export type PixelBox = { x: number; y: number; w: number; h: number };

export type FrameDiff = {
  /** Share of unmasked pixels that changed, 0–100. */
  changedPct: number;
  /** Changed areas in the frames' own pixels, at most MAX_REGIONS. */
  regions: PixelBox[];
  /** The frames differ in size, so nothing was compared. */
  sizeChanged: boolean;
};

/** Diffs run at most this wide: 640 px takes about 2 ms, full size about 35 ms. */
export const DIFF_MAX_WIDTH = 640;
const DIFF_TILE = 8;
export const MAX_REGIONS = 8;
// A channel must move this far to count, so resampling noise is not a change.
const CHANNEL_DELTA = 24;
// Above this many separate areas the grid is coarsened before boxes are merged pairwise.
const MAX_COMPONENTS = 64;

type Grid = { cells: Uint8Array; cols: number; rows: number; tile: number };

function overlaps(a: PixelBox, b: PixelBox): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function union(a: PixelBox, b: PixelBox): PixelBox {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
}

function area(box: PixelBox): number {
  return box.w * box.h;
}

/** 1 for every tile that a mask touches. */
function maskedTiles(width: number, height: number, masks: readonly PixelBox[]): Grid {
  const cols = Math.ceil(width / DIFF_TILE);
  const rows = Math.ceil(height / DIFF_TILE);
  const cells = new Uint8Array(cols * rows);
  for (const mask of masks) {
    const x0 = Math.max(0, Math.floor(mask.x / DIFF_TILE));
    const y0 = Math.max(0, Math.floor(mask.y / DIFF_TILE));
    const x1 = Math.min(cols, Math.ceil((mask.x + mask.w) / DIFF_TILE));
    const y1 = Math.min(rows, Math.ceil((mask.y + mask.h) / DIFF_TILE));
    for (let row = y0; row < y1; row += 1) cells.fill(1, row * cols + x0, row * cols + x1);
  }
  return { cells, cols, rows, tile: DIFF_TILE };
}

function pixelChanged(a: Uint8Array, b: Uint8Array, at: number): boolean {
  for (let channel = 0; channel < 4; channel += 1) {
    if (Math.abs(a[at + channel] - b[at + channel]) > CHANNEL_DELTA) return true;
  }
  return false;
}

type Scan = { dirty: Grid; changedPct: number };

/** Marks dirty tiles and counts changed pixels, skipping masked tiles. */
function scan(before: Bitmap, after: Bitmap, masked: Grid): Scan {
  const { width, height } = after;
  const dirty = { ...masked, cells: new Uint8Array(masked.cells.length) };
  let counted = 0;
  let changed = 0;
  for (let y = 0; y < height; y += 1) {
    const rowBase = Math.floor(y / DIFF_TILE) * masked.cols;
    for (let x = 0; x < width; x += 1) {
      const tile = rowBase + Math.floor(x / DIFF_TILE);
      if (masked.cells[tile]) continue;
      counted += 1;
      if (!pixelChanged(before.data, after.data, (y * width + x) * 4)) continue;
      changed += 1;
      dirty.cells[tile] = 1;
    }
  }
  const pct = counted ? (changed / counted) * 100 : 0;
  return { dirty, changedPct: Math.round(pct * 100) / 100 };
}

/** The tiles touching `at`, itself included, that lie inside the grid. */
function neighbours(grid: Grid, at: number): number[] {
  const { cols, rows } = grid;
  const cx = at % cols;
  const cy = Math.floor(at / cols);
  const found: number[] = [];
  for (let ny = Math.max(0, cy - 1); ny <= Math.min(rows - 1, cy + 1); ny += 1) {
    for (let nx = Math.max(0, cx - 1); nx <= Math.min(cols - 1, cx + 1); nx += 1) {
      found.push(ny * cols + nx);
    }
  }
  return found;
}

/** The pixel box of the dirty region holding `start`, marking its tiles as seen. */
function floodBox(grid: Grid, start: number, seen: Uint8Array): PixelBox {
  const { cols, rows, tile } = grid;
  seen[start] = 1;
  const stack = [start];
  let [x0, y0, x1, y1] = [cols, rows, 0, 0];
  while (stack.length) {
    const at = stack.pop() ?? 0;
    const cx = at % cols;
    const cy = Math.floor(at / cols);
    [x0, y0, x1, y1] = [Math.min(x0, cx), Math.min(y0, cy), Math.max(x1, cx), Math.max(y1, cy)];
    for (const next of neighbours(grid, at)) {
      if (!grid.cells[next] || seen[next]) continue;
      seen[next] = 1;
      stack.push(next);
    }
  }
  return { x: x0 * tile, y: y0 * tile, w: (x1 - x0 + 1) * tile, h: (y1 - y0 + 1) * tile };
}

/** Bounding boxes of 8-connected dirty tiles, in pixels. */
function components(grid: Grid): PixelBox[] {
  const seen = new Uint8Array(grid.cells.length);
  const boxes: PixelBox[] = [];
  for (let start = 0; start < grid.cells.length; start += 1) {
    if (grid.cells[start] && !seen[start]) boxes.push(floodBox(grid, start, seen));
  }
  return boxes;
}

/** The same grid at twice the tile size; a coarse tile is dirty when any of its four is. */
function coarsen(grid: Grid): Grid {
  const cols = Math.ceil(grid.cols / 2);
  const rows = Math.ceil(grid.rows / 2);
  const cells = new Uint8Array(cols * rows);
  grid.cells.forEach((dirty, at) => {
    if (dirty) cells[Math.floor(at / grid.cols / 2) * cols + Math.floor((at % grid.cols) / 2)] = 1;
  });
  return { cells, cols, rows, tile: grid.tile * 2 };
}

/** The pair whose union adds the least empty area, preferring pairs that already overlap. */
function cheapestPair(boxes: readonly PixelBox[]): { i: number; j: number; overlap: boolean } {
  let best = { i: 0, j: 1, overlap: false, cost: Number.POSITIVE_INFINITY };
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const overlap = overlaps(boxes[i], boxes[j]);
      const cost = overlap ? -1 : area(union(boxes[i], boxes[j])) - area(boxes[i]) - area(boxes[j]);
      if (cost < best.cost) best = { i, j, overlap, cost };
    }
  }
  return best;
}

/** Merges boxes until at most `max` remain and none overlap. */
function mergeBoxes(input: readonly PixelBox[], max: number): PixelBox[] {
  const boxes = [...input];
  while (boxes.length > 1) {
    const { i, j, overlap } = cheapestPair(boxes);
    if (!overlap && boxes.length <= max) break;
    boxes[i] = union(boxes[i], boxes[j]);
    boxes.splice(j, 1);
  }
  return boxes;
}

function clampBox(box: PixelBox, width: number, height: number): PixelBox {
  return { ...box, w: Math.min(box.w, width - box.x), h: Math.min(box.h, height - box.y) };
}

/** Tile diff of two same-sized frames: changed share, and changed areas merged into a few boxes.
 * Tiles under `masks` (frame pixels) are ignored. Different sizes compare nothing. */
export function diffFrames(
  before: Bitmap,
  after: Bitmap,
  masks: readonly PixelBox[] = [],
): FrameDiff {
  if (before.width !== after.width || before.height !== after.height) {
    return { changedPct: 100, regions: [], sizeChanged: true };
  }
  const { dirty, changedPct } = scan(before, after, maskedTiles(after.width, after.height, masks));
  let grid = dirty;
  let boxes = components(grid);
  while (boxes.length > MAX_COMPONENTS) {
    grid = coarsen(grid);
    boxes = components(grid);
  }
  const regions = mergeBoxes(boxes, MAX_REGIONS).map((box) =>
    clampBox(box, after.width, after.height),
  );
  return { changedPct, regions, sizeChanged: false };
}

// Amber in BGRA, Chromium's bitmap order on every desktop platform.
const OUTLINE = [0x0b, 0x9e, 0xf5, 0xff];

function paint(data: Uint8Array, frame: Bitmap, x: number, y: number): void {
  if (x < 0 || y < 0 || x >= frame.width || y >= frame.height) return;
  data.set(OUTLINE, (y * frame.width + x) * 4);
}

/** A copy of the frame with each box drawn as a 2 px amber outline, for the model's image. */
export function outlineBoxes(frame: Bitmap, boxes: readonly PixelBox[]): Uint8Array {
  const data = Uint8Array.from(frame.data);
  for (const { x, y, w, h } of boxes) {
    for (let t = 0; t < 2; t += 1) {
      for (let px = x; px < x + w; px += 1) {
        paint(data, frame, px, y + t);
        paint(data, frame, px, y + h - 1 - t);
      }
      for (let py = y; py < y + h; py += 1) {
        paint(data, frame, x + t, py);
        paint(data, frame, x + w - 1 - t, py);
      }
    }
  }
  return data;
}
