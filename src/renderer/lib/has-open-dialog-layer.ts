/**
 * True when a Radix overlay is open that should receive Escape before flow chrome.
 * Covers Dialog/Sheet/Alert (role=dialog), Select listbox, Popover, DropdownMenu.
 */
const OPEN_OVERLAY_SELECTORS = [
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
  '[role="listbox"][data-state="open"]',
  '[data-popover="true"][data-state="open"]',
  '[data-dropdown="true"][data-state="open"]',
] as const;

export function hasOpenDialogLayer(): boolean {
  return OPEN_OVERLAY_SELECTORS.some((sel) => document.querySelector(sel) !== null);
}

const OPEN_MODAL_SELECTOR = [
  ':is([role="alertdialog"], [role="menu"], [role="listbox"])[data-state="open"]',
  '[role="dialog"][data-state="open"]:not([data-popover])',
  // Frink's own full-window layers, such as the welcome screen and a full-screen picture.
  '[role="dialog"][aria-modal="true"]',
].join(',');

/** True while a dialog or a menu has the rest of the window shut off; a popover does not count. */
export function hasOpenModal(): boolean {
  return document.querySelector(OPEN_MODAL_SELECTOR) !== null;
}
