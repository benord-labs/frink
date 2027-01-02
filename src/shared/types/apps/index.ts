import type { AppBotRequest, BotMode } from '../bot';

/** An app the user added to Frink, from a folder Frink runs or an address, as its file describes it. */

/** `url` is a path on the app's own origin, such as "/mcp". */
type AppMcp = { url: string; auth: 'bearer' | 'none' };

export type AppDescription = {
  /** Lowercase kebab-case, at most 32 characters. */
  id: string;
  /** One plain line, 1-40 characters. */
  name: string;
  /** One plain line, at most 160 characters; '' when the app gives none. */
  description: string;
  /** Such as "http://127.0.0.1:4321", with no trailing slash. */
  origin: string;
  /** The path the app's tab opens. */
  page: string;
  /** A data:image/... URL; null shows a generic icon. */
  icon: string | null;
  mcp: AppMcp | null;
};

/** Whether chats and Flows get the app's tools; 'off' can be turned on without typing a token. */
export type AppToolsState = 'none' | 'needs_token' | 'off' | 'on';

/** Exact command lines, shown to the owner before Frink runs them. */
export type AppCommands = { setup: string | null; start: string };

/** An app folder that is not added yet. */
export type FolderApp = {
  /** Its real path. */
  folder: string;
  id: string;
  name: string;
  description: string;
  commands: AppCommands;
  /** What it asks of Frink's bot, shown with the commands; send it back with them. */
  bot?: AppBotRequest;
};

export type AppRunState =
  | { phase: 'setting_up' | 'starting' | 'running' }
  | { phase: 'stopped'; message: string }
  /** The commands, sites or news in the app's file are not the ones the owner allowed. `botMode` is
   * the rule the app has for the bot after a yes to them, and `botMuted` the news that stays off. */
  | {
      phase: 'changed';
      commands: AppCommands;
      bot?: AppBotRequest;
      botMode?: BotMode;
      botMuted?: string[];
    };

export type AppListItem = AppDescription & {
  tools: AppToolsState;
  /** Null for an app added by address, which Frink does not start or stop. */
  local: { folder: string; state: AppRunState } | null;
};

/** The in-app browser key of an app's page, used where a chat's browser has its chat id. */
export const appBrowserKey = (id: string): string => `app:${id}`;

const APP_LINKS_PREFIX = 'app-links:';

/** The key of the pages an app's links to other sites open in. */
export const appLinksKey = (id: string): string => `${APP_LINKS_PREFIX}${id}`;

/** An app's own page, or one its links opened: no tabs, so not a browser to the person. */
export const isAppPageKey = (key: string): boolean =>
  key.startsWith(appBrowserKey('')) || key.startsWith(APP_LINKS_PREFIX);

/** The app such a key is of, or null for any other key. */
export const appOfLinksKey = (key: string): string | null =>
  key.startsWith(APP_LINKS_PREFIX) ? key.slice(APP_LINKS_PREFIX.length) : null;
