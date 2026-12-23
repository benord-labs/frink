import type { GlobalShortcut } from 'electron';
import log from 'electron-log';
import { getDatabase } from '../../lib/db';
import { getPreference, setPreference } from '../../lib/db/repos/composer-settings';

type BriefShortcut = { shortcut: string | null; taken: boolean };

/** The Electron side the shortcuts drive; tests pass a fake. */
export type ShortcutHost = {
  shortcuts: () => Pick<
    GlobalShortcut,
    'register' | 'unregister' | 'unregisterAll' | 'setSuspended'
  >;
  /** Runs `listener` as recording a new shortcut starts and ends. */
  onRecording: (listener: (recording: boolean) => void) => void;
  onQuit: (listener: () => void) => void;
};

/** macOS gives one key to every app that asks, so these stay clear of what launchers use. */
const SHORTCUTS = {
  open: { key: 'brief.shortcut', keys: 'Ctrl+Alt+Space' },
  look: { key: 'brief.lookShortcut', keys: 'Ctrl+Alt+Shift+Space' },
  talk: {
    key: 'brief.talkShortcut',
    // Off macOS, Ctrl+Alt with a letter types a character on some keyboards.
    get keys() {
      return process.platform === 'darwin' ? 'Ctrl+Alt+V' : 'Ctrl+Alt+Enter';
    },
  },
};
/** `open`: opens the brief. `look`: opens it with a picture of the screen. `talk`: starts and ends
 * a spoken conversation. */
type ShortcutName = keyof typeof SHORTCUTS;
const NAMES: ShortcutName[] = ['open', 'look', 'talk'];

/** Off in an isolated copy such as the QA app, which would take the key from the one in use. */
function defaultShortcut(name: ShortcutName): string | null {
  return process.env.FRINK_CDP_PORT ? null : SHORTCUTS[name].keys;
}

function savedShortcut(name: ShortcutName): string | null {
  const saved = getPreference<string | null>(getDatabase(), SHORTCUTS[name].key);
  return saved === undefined ? defaultShortcut(name) : saved;
}

/** The system-wide keys that each run their `press` from any app. */
export function createBriefShortcuts(
  { shortcuts, onRecording, onQuit }: ShortcutHost,
  press: Record<ShortcutName, () => void>,
) {
  const registered = new Map<ShortcutName, string>();
  let started = false;

  function register(name: ShortcutName): void {
    const shortcut = savedShortcut(name);
    const current = registered.get(name);
    if (current === shortcut) return;
    if (current) shortcuts().unregister(current);
    registered.delete(name);
    if (!shortcut) return;
    try {
      if (shortcuts().register(shortcut, press[name])) registered.set(name, shortcut);
    } catch (error) {
      log.warn('[Brief] The system refused the shortcut:', error);
    }
  }

  function get(name: ShortcutName): BriefShortcut {
    const shortcut = savedShortcut(name);
    return { shortcut, taken: shortcut !== null && shortcut !== registered.get(name) };
  }

  return {
    get,
    /** Saves a shortcut and starts using it; null turns it off. */
    save(name: ShortcutName, value: string | null): BriefShortcut {
      setPreference(getDatabase(), SHORTCUTS[name].key, value);
      // Nothing registers while handling is suspended, as it is until recording ends.
      shortcuts().setSuspended(false);
      register(name);
      // The key given up may be the one another shortcut was waiting for.
      for (const other of NAMES) if (other !== name) register(other);
      return get(name);
    },
    /** Turns the shortcuts on once; safe to call for every new window. */
    start(): void {
      if (started) return;
      started = true;
      for (const name of NAMES) register(name);
      onRecording((recording) => shortcuts().setSuspended(recording));
      onQuit(() => shortcuts().unregisterAll());
    },
  };
}
