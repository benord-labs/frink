import type { BrowserWindow, MenuItemConstructorOptions } from 'electron';
import { buildUpdateMenuItem } from '../lib/auto-updater';
import { showBrief } from './brief';

/**
 * The submenu under the app's name: About, the update item, the brief, and the standard macOS roles.
 */
export function buildAppSubmenu(
  getWindow: () => BrowserWindow | null,
  update: { available: boolean; version: string | null },
  buildUpdateItem: typeof buildUpdateMenuItem = buildUpdateMenuItem,
): MenuItemConstructorOptions[] {
  return [
    { role: 'about', label: 'About Frink' },
    buildUpdateItem(getWindow, update),
    { type: 'separator' },
    { label: 'What needs me?', click: showBrief },
    { type: 'separator' },
    { role: 'services' },
    { type: 'separator' },
    { role: 'hide' },
    { role: 'hideOthers' },
    { role: 'unhide' },
    { type: 'separator' },
    { role: 'quit' },
  ];
}
