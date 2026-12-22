/** Electron's names for the keys the hotkey recorder calls something else. */
const ELECTRON_KEYS = new Map([
  ['opt', 'Alt'],
  ['minus', '-'],
  ['↑', 'Up'],
  ['↓', 'Down'],
  ['←', 'Left'],
  ['→', 'Right'],
]);

/**
 * A recorded hotkey as an Electron accelerator, or null when it would get in the way of typing in
 * other apps: it needs Ctrl, Alt or, on macOS, Cmd (the Windows key belongs to the system).
 */
export function toAccelerator(hotkey: string, isMac: boolean): string | null {
  const keys = hotkey.split('+');
  if (keys.includes('cmd') ? !isMac : !keys.includes('ctrl') && !keys.includes('opt')) return null;
  return keys
    .map((key) => ELECTRON_KEYS.get(key) ?? key.charAt(0).toUpperCase() + key.slice(1))
    .join('+');
}

/** The accelerator's keys under the names the shortcut display helpers know. */
export function acceleratorKeys(accelerator: string): string[] {
  return accelerator
    .split('+')
    .map((key) => [...ELECTRON_KEYS].find(([, name]) => name === key)?.[0] ?? key);
}
