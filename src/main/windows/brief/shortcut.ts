import type { GlobalShortcut } from 'electron';
import log from 'electron-log';
import type { BriefSettings } from '../../../shared/types/brief';
import { getDatabase } from '../../lib/db';
import { getPreference, setPreference } from '../../lib/db/repos/composer-settings';

type BriefShortcut = { shortcut: BriefSettings['shortcut']; taken: boolean };

/** The Electron side the shortcut drives; tests pass a fake. */
export type ShortcutHost = {
  shortcuts: () => Pick<
    GlobalShortcut,
    'register' | 'unregister' | 'unregisterAll' | 'setSuspended'
  >;
  /** Runs `listener` as recording a new shortcut starts and ends. */
  onRecording: (listener: (recording: boolean) => void) => void;
  onQuit: (listener: () => void) => void;
};

const SHORTCUT_KEY = 'brief.shortcut';

/** Off in an isolated copy such as the QA app, which would take the key from the one in use. */
function defaultShortcut(): string | null {
  if (process.env.FRINK_CDP_PORT) return null;
  return process.platform === 'darwin' ? 'Alt+Space' : 'Ctrl+Alt+Space';
}

function savedShortcut(): string | null {
  const saved = getPreference<string | null>(getDatabase(), SHORTCUT_KEY);
  return saved === undefined ? defaultShortcut() : saved;
}

/** The system-wide key that runs `press` from any app. */
export function createBriefShortcut(
  { shortcuts, onRecording, onQuit }: ShortcutHost,
  press: () => void,
) {
  let registered: string | null = null;
  let started = false;

  function register(shortcut: string | null): void {
    if (registered) shortcuts().unregister(registered);
    registered = null;
    if (!shortcut) return;
    try {
      if (shortcuts().register(shortcut, press)) registered = shortcut;
    } catch (error) {
      log.warn('[Brief] The system refused the shortcut:', error);
    }
  }

  function get(): BriefShortcut {
    const shortcut = savedShortcut();
    return { shortcut, taken: shortcut !== null && shortcut !== registered };
  }

  return {
    get,
    /** Saves the shortcut and starts using it; null turns it off. */
    save(value: string | null): BriefShortcut {
      setPreference(getDatabase(), SHORTCUT_KEY, value);
      // Nothing registers while handling is suspended, as it is until recording ends.
      shortcuts().setSuspended(false);
      register(value);
      return get();
    },
    /** Turns the shortcut on once; safe to call for every new window. */
    start(): void {
      if (started) return;
      started = true;
      register(savedShortcut());
      onRecording((recording) => shortcuts().setSuspended(recording));
      onQuit(() => shortcuts().unregisterAll());
    },
  };
}
