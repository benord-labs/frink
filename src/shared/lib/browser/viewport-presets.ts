// Device sizes adapted from T3 Code (packages/shared/src/previewViewport.ts), MIT licence.
import type { BrowserCustomViewport } from '../../types/browser';

export const BROWSER_VIEWPORT_PRESET_IDS = [
  'iphone-se',
  'iphone-12-pro',
  'iphone-14-pro-max',
  'pixel-7',
  'ipad-mini',
  'ipad-pro',
  'desktop-1280',
  'desktop-1440',
] as const;

export type BrowserViewportPresetId = (typeof BROWSER_VIEWPORT_PRESET_IDS)[number];

export type BrowserViewportPreset = {
  id: BrowserViewportPresetId;
  label: string;
  width: number;
  height: number;
  /** Emulates touch input and the mobile viewport meta tag. */
  mobile: boolean;
  deviceScaleFactor: number;
};

// CSS sizes and pixel ratios from Chromium DevTools' emulated devices.
export const BROWSER_VIEWPORT_PRESETS: Readonly<
  Record<BrowserViewportPresetId, BrowserViewportPreset>
> = {
  'iphone-se': {
    id: 'iphone-se',
    label: 'iPhone SE',
    width: 375,
    height: 667,
    mobile: true,
    deviceScaleFactor: 2,
  },
  'iphone-12-pro': {
    id: 'iphone-12-pro',
    label: 'iPhone 12 Pro',
    width: 390,
    height: 844,
    mobile: true,
    deviceScaleFactor: 3,
  },
  'iphone-14-pro-max': {
    id: 'iphone-14-pro-max',
    label: 'iPhone 14 Pro Max',
    width: 430,
    height: 932,
    mobile: true,
    deviceScaleFactor: 3,
  },
  'pixel-7': {
    id: 'pixel-7',
    label: 'Pixel 7',
    width: 412,
    height: 915,
    mobile: true,
    deviceScaleFactor: 2.625,
  },
  'ipad-mini': {
    id: 'ipad-mini',
    label: 'iPad Mini',
    width: 768,
    height: 1024,
    mobile: true,
    deviceScaleFactor: 2,
  },
  'ipad-pro': {
    id: 'ipad-pro',
    label: 'iPad Pro',
    width: 1024,
    height: 1366,
    mobile: true,
    deviceScaleFactor: 2,
  },
  'desktop-1280': {
    id: 'desktop-1280',
    label: 'Desktop 1280',
    width: 1280,
    height: 800,
    mobile: false,
    deviceScaleFactor: 1,
  },
  'desktop-1440': {
    id: 'desktop-1440',
    label: 'Desktop 1440',
    width: 1440,
    height: 900,
    mobile: false,
    deviceScaleFactor: 1,
  },
};

type BrowserViewport = BrowserViewportPresetId | BrowserCustomViewport;

/** The preset a viewport names; null for a custom size. */
export function viewportPresetId(viewport: BrowserViewport): BrowserViewportPresetId | null {
  return BROWSER_VIEWPORT_PRESET_IDS.find((id) => id === viewport) ?? null;
}

/** A viewport's CSS size, whether it names a preset or is a custom size. */
export function viewportSize(viewport: BrowserViewport): BrowserCustomViewport {
  const id = viewportPresetId(viewport);
  // SAFETY: a viewport that names no preset id is the custom-size member of the union.
  return id ? BROWSER_VIEWPORT_PRESETS[id] : (viewport as BrowserCustomViewport);
}
