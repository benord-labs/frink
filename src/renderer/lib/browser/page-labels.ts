import { isLoopbackHost } from '../../../shared/lib/browser/origin';
import { pageCaption } from '../../../shared/lib/chat-artifacts/page-caption';
import { parseRule } from '../../../shared/lib/rule-parser';
import {
  BROWSER_VIEWPORT_PRESETS,
  viewportPresetId,
  viewportSize,
} from '../../../shared/lib/browser/viewport-presets';
import {
  BROWSER_GRANT_TOOLS,
  type BrowserPageState,
  type DevServerTarget,
  type EmulationPatch,
  type EmulationState,
} from '../../../shared/types/browser';
import { pageHost } from '../../../shared/types/chat-artifacts';

/** Pages per chat; for a seventh, main closes the one unused longest. */
export const MAX_BROWSER_PAGES = 6;

export const RESET_EMULATION: EmulationPatch = {
  viewport: 'reset',
  colorScheme: 'reset',
  reducedMotion: false,
  network: 'reset',
  cpuSlowdown: 1,
};

const NETWORK_LABELS = { offline: 'Offline', 'slow-3g': 'Slow 3G', 'fast-3g': 'Fast 3G' } as const;

export function isDefaultEmulation(emulation: EmulationState): boolean {
  return (
    !emulation.viewport &&
    !emulation.colorScheme &&
    !emulation.reducedMotion &&
    !emulation.network &&
    !emulation.cpuSlowdown
  );
}

/** e.g. "iPhone 12 Pro · 390×844 · Dark · Slow 3G". */
export function emulationLabel(emulation: EmulationState): string {
  const parts: string[] = [];
  if (emulation.viewport) {
    const { width, height } = viewportSize(emulation.viewport);
    const preset = viewportPresetId(emulation.viewport);
    if (preset) parts.push(BROWSER_VIEWPORT_PRESETS[preset].label);
    parts.push(`${width}×${height}`);
  }
  if (emulation.colorScheme) parts.push(emulation.colorScheme === 'dark' ? 'Dark' : 'Light');
  if (emulation.network) parts.push(NETWORK_LABELS[emulation.network]);
  if (emulation.cpuSlowdown) parts.push(`${emulation.cpuSlowdown}× slower`);
  if (emulation.reducedMotion) parts.push('Reduced motion');
  return parts.join(' · ');
}

/** Swaps width and height; null when the browser fills the panel. */
export function rotatedViewport(emulation: EmulationState): EmulationPatch | null {
  if (!emulation.viewport) return null;
  const { width, height, mobile } = viewportSize(emulation.viewport);
  return { viewport: { width: height, height: width, mobile } };
}

export function pageTitle(page: BrowserPageState): string {
  if (page.title.trim()) return page.title;
  return page.url && page.url !== 'about:blank' ? pageCaption(page.url) : 'New page';
}

/** A crashed or unreachable page shows a Retry notice instead of the page. */
export function hasPageProblem(page: BrowserPageState): boolean {
  return page.crashed || !!page.loadError;
}

/** What the address field shows when the user is not typing. */
export function addressText(url: string): string {
  if (url === 'about:blank') return '';
  // Only the scheme Enter would put back is left out, so a narrow field shows the host first.
  const parsed = URL.canParse(url) ? new URL(url) : null;
  const implied = parsed && isLoopbackHost(parsed.hostname) ? 'http:' : 'https:';
  if (parsed?.protocol !== implied) return url;
  return url.slice(`${implied}//`.length).replace(/^([^/?#]+)\/$/, '$1');
}

/** The address a dev-server row shows, e.g. "localhost:5173". */
export function devServerAddress(server: DevServerTarget): string {
  return server.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

export type AddressSuggestion = { url: string; primary: string; secondary: string | null };

/** This chat's dev servers first, then recent pages, narrowed to what the user has typed. */
export function addressSuggestions(
  devServers: readonly DevServerTarget[],
  recentUrls: readonly string[],
  typed: string | null,
): AddressSuggestion[] {
  const servers = devServers.map((server) => ({
    url: server.url,
    primary: devServerAddress(server),
    secondary: server.label,
  }));
  const serverUrls = new Set(devServers.map((server) => server.url));
  const recent = recentUrls
    .filter((url) => !serverUrls.has(url))
    .map((url) => ({ url, primary: url, secondary: null }));
  const needle = typed?.trim().toLowerCase();
  const all = [...servers, ...recent];
  return needle ? all.filter((entry) => entry.url.toLowerCase().includes(needle)) : all;
}

const BROWSER_RULE_LABELS: ReadonlyMap<string, (host: string) => string> = new Map([
  [BROWSER_GRANT_TOOLS.site, (host: string) => `${host} in the browser`],
  [BROWSER_GRANT_TOOLS.script, (host: string) => `Run scripts on ${host}`],
  [BROWSER_GRANT_TOOLS.send, (host: string) => `Send on ${host} without showing me`],
]);

/** A browser permission rule in plain words, e.g. "example.com in the browser"; null for others. */
export function browserRuleLabel(rule: string): string | null {
  const parsed = parseRule(rule);
  if ('error' in parsed || !parsed.content) return null;
  const label = BROWSER_RULE_LABELS.get(parsed.tool);
  return label ? label(pageHost(parsed.content) || parsed.content) : null;
}
