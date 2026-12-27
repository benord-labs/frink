import { app, type BrowserWindow, dialog } from 'electron';
import log from 'electron-log';
import { windowManager } from './window-manager';

type FolderPicker = { title: string; buttonLabel: string };

function resolvePickerWindow(ctxWindow: BrowserWindow | null): BrowserWindow {
  const window = ctxWindow ?? windowManager.getAll()[0];
  if (window) return window;
  log.error('[pick-folder] No window available for folder picker', {
    isPackaged: app.isPackaged,
    windowCount: windowManager.count(),
  });
  throw new Error('No app window available to open folder picker');
}

async function focusForPicker(window: BrowserWindow): Promise<void> {
  if (window.isFocused()) return;
  window.focus();
  // Small delay to ensure focus is applied by the OS (fixes first-launch on macOS)
  await new Promise((resolve) => setTimeout(resolve, 100));
}

async function showFolderPicker(
  window: BrowserWindow,
  picker: FolderPicker,
): Promise<Electron.OpenDialogReturnValue> {
  try {
    return await dialog.showOpenDialog(window, {
      properties: ['openDirectory', 'createDirectory'],
      ...picker,
    });
  } catch (error) {
    log.error('[pick-folder] Failed to show folder picker dialog', {
      isPackaged: app.isPackaged,
      error: error instanceof Error ? error.message : String(error),
    });
    throw new Error('Failed to open folder picker dialog');
  }
}

/** The folder the user picked, or null when they cancelled. */
export async function pickFolder(
  ctxWindow: BrowserWindow | null,
  picker: FolderPicker,
): Promise<string | null> {
  const window = resolvePickerWindow(ctxWindow);
  await focusForPicker(window);
  const result = await showFolderPicker(window, picker);
  const folderPath = result.canceled ? undefined : result.filePaths[0];
  if (!folderPath) log.info('[pick-folder] Folder picker canceled');
  return folderPath ?? null;
}
