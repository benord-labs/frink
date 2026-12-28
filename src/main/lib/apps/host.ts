import { disposeChatBrowser, getBrowserRegistry } from '../browser';
import { ensureLoginShellEnv, refreshLoginShellEnv } from '../platform/login-shell-env';
import { retireRetainedSessions } from '../socket/claude-session-registry';
import { pickFolder } from '../../windows/pick-folder';

/** Frink's bot, which starts and stops with the apps. `url` is where they reach it, null when it
 * could not start. */
type AppsBot = {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  url: () => Promise<string | null>;
  /** Holds an app's open jobs to what the owner allows it from now on. */
  applyRule: (appId: string) => void;
};

/** The parts of Frink that apps act on. Injection seam for tests; production keeps the defaults. */
export const appHost = {
  getBrowserRegistry,
  disposeChatBrowser,
  pickFolder,
  ensureLoginShellEnv,
  refreshLoginShellEnv,
  retireRetainedSessions,
};

let bot: AppsBot | null = null;

export const appsBot = (): AppsBot | null => bot;

/** Called by the bot when it loads, because it reads the apps in turn. */
export function setAppsBot(loaded: AppsBot): void {
  bot = loaded;
}
