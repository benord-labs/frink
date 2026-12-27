import { disposeChatBrowser, getBrowserRegistry } from '../browser';
import { ensureLoginShellEnv, refreshLoginShellEnv } from '../platform/login-shell-env';
import { retireRetainedSessions } from '../socket/claude-session-registry';
import { pickFolder } from '../../windows/pick-folder';

/** The parts of Frink that apps act on. Injection seam for tests; production keeps the defaults. */
export const appHost = {
  getBrowserRegistry,
  disposeChatBrowser,
  pickFolder,
  ensureLoginShellEnv,
  refreshLoginShellEnv,
  retireRetainedSessions,
};
