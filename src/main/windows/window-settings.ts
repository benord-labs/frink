import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';

// Default zoom factor — the app was designed at this zoom level
// The design was accidental and will be re-designed over time
export const DEFAULT_ZOOM_FACTOR = 0.9;

/**
 * Read all window settings from disk.
 */
export function readWindowSettings(): Record<string, unknown> {
  try {
    const settingsPath = join(app.getPath('userData'), 'window-settings.json');
    if (existsSync(settingsPath)) {
      return JSON.parse(readFileSync(settingsPath, 'utf-8'));
    }
  } catch {
    // Ignore read errors
  }
  return {};
}

/**
 * Merge and persist window settings to disk.
 */
export function writeWindowSettings(updates: Record<string, unknown>): void {
  const settingsPath = join(app.getPath('userData'), 'window-settings.json');
  const settingsDir = app.getPath('userData');
  mkdirSync(settingsDir, { recursive: true });
  const current = readWindowSettings();
  writeFileSync(settingsPath, JSON.stringify({ ...current, ...updates }, null, 2));
}

/**
 * Read persisted zoom factor, falling back to the designed default.
 */
export function getPersistedZoomFactor(): number {
  const settings = readWindowSettings();
  if (
    typeof settings.zoomFactor === 'number' &&
    settings.zoomFactor >= 0.5 &&
    settings.zoomFactor <= 3
  ) {
    return settings.zoomFactor;
  }
  return DEFAULT_ZOOM_FACTOR;
}
