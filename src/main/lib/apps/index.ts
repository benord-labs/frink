import { TRPCError } from '@trpc/server';
import type { BrowserWindow } from 'electron';
import log from 'electron-log';
import {
  type AppListItem,
  type AppRunState,
  appBrowserKey,
  appLinksKey,
  type FolderApp,
} from '../../../shared/types/apps';
import type { AppBotRequest, BotMode } from '../../../shared/types/bot';
import { describeApp } from './description';
import { appHost, appsBot } from './host';
import {
  appChanges,
  appUrl,
  deleteApp,
  findApp,
  type InstalledApp,
  installedApps,
  isLocal,
  type LocalApp,
  requireApp,
  saveApp,
  tellsOf,
} from './installed';
import { type AppAsk, readPluginFolder, sameAsk, sameWork, toFolderApp } from './plugin-folder';
import { appsChanged, isAppRunning, runningToken, runStateOf, startApp, stopApp } from './runner';
import { endLeftovers } from './runner/leftovers';
import { STOPPED } from './runner/messages';
import { choosePort, originAt } from './runner/port';
import {
  assertServerNameFree,
  checkToken,
  dropLocalToken,
  makeToken,
  removeTools,
  setUpTools,
  toolsStates,
} from './tools';

export { describeApp } from './description';
export { findFolderApps } from './plugin-folder';

const BAD_FOLDER =
  "Frink can't run the app in that folder. Its frink-app.json is missing or has a mistake in it.";
const COMMANDS_CHANGED = 'What this app asks for just changed. Check it again.';
const NO_WINDOWS = "Frink can't run apps on Windows yet. Start it yourself, then use its address.";

const badRequest = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
const conflict = (message: string) => new TRPCError({ code: 'CONFLICT', message });
const alreadyHave = (name: string) =>
  conflict(`You already have ${name}. Remove it first, then add it again.`);

/** A yes to other sites was no yes to these, so the app asks before each job again. One that reads
 * pages stays off, as it would not ask before each of those. */
function modeAfterYes(bot: AppBotRequest, allowed: LocalApp['local']['bot']): BotMode {
  if (bot.reads && allowed?.mode === 'off') return 'off';
  return allowed && sameWork(bot, allowed) ? allowed.mode : 'ask';
}

/** What the app would tell that the owner turned off before: a yes to a new list leaves that so. */
function mutedAfterYes({ tells }: AppBotRequest, allowed: LocalApp['local']['bot']): string[] {
  const on = tellsOf({ tells, muted: allowed?.muted });
  return Object.keys(tells ?? {}).filter((event) => !on.has(event));
}

function stateOf(app: LocalApp): AppRunState {
  const state = runStateOf(app);
  if (state.phase !== 'changed' || !state.bot) return state;
  const botMuted = mutedAfterYes(state.bot, app.local.bot);
  return {
    ...state,
    botMode: modeAfterYes(state.bot, app.local.bot),
    ...(botMuted.length > 0 && { botMuted }),
  };
}

async function toItems(apps: InstalledApp[]): Promise<AppListItem[]> {
  const tools = await toolsStates(apps);
  return apps.map(({ local, ...app }, index) => ({
    ...app,
    tools: tools[index],
    local: local && { folder: local.folder, state: stateOf({ ...app, local }) },
  }));
}

export function listApps(): Promise<AppListItem[]> {
  return toItems(installedApps());
}

/** A different program at another address cannot take over an installed app's id. */
async function assertCanAdd(app: InstalledApp): Promise<void> {
  const existing = findApp(app.id);
  if (existing?.local) throw alreadyHave(existing.name);
  if (existing && existing.origin !== app.origin) {
    throw conflict(
      `You already have an app called ${existing.name} from another address. Remove it first.`,
    );
  }
  await assertServerNameFree(app);
}

/** Sets up the tools of a saved app, then reports it as the list would. */
async function connect(app: InstalledApp, token: string | undefined): Promise<AppListItem> {
  // The app stays in the list when its tools fail, so the list is read again either way.
  await setUpTools(app, token).finally(appsChanged);
  const [item] = await toItems([app]);
  return item;
}

/** Adds the app at an address, or refreshes it when it is already installed from there. */
export async function addApp(address: string, typedToken?: string): Promise<AppListItem> {
  const app: InstalledApp = { ...(await describeApp(address)), local: null };
  await assertCanAdd(app);
  const token = await checkToken(app, typedToken);
  return appChanges.runExclusive(async () => {
    await assertCanAdd(app);
    saveApp(app);
    return connect(app, token);
  });
}

/** The app in a folder the user picks, or null when they cancel. Adds nothing. */
export async function chooseFolder(window: BrowserWindow | null): Promise<FolderApp | null> {
  if (process.platform === 'win32') throw badRequest(NO_WINDOWS);
  const folder = await appHost.pickFolder(window, {
    title: "Choose the app's folder",
    buttonLabel: 'Choose',
  });
  if (folder === null) return null;
  const plugin = await readPluginFolder(folder);
  if (!plugin) throw badRequest(BAD_FOLDER);
  return toFolderApp(plugin);
}

/** Adds the app in a folder and starts it. `shown` is what the user read and said yes to. */
export async function addFolderApp(folder: string, shown: AppAsk): Promise<AppListItem> {
  if (process.platform === 'win32') throw badRequest(NO_WINDOWS);
  const plugin = await readPluginFolder(folder);
  if (!plugin) throw badRequest(BAD_FOLDER);
  if (!sameAsk(plugin, shown)) throw conflict(COMMANDS_CHANGED);
  const { folder: realFolder, commands, bot, ...described } = plugin;
  return appChanges.runExclusive(async () => {
    const existing = findApp(plugin.id);
    if (existing) throw alreadyHave(existing.name);
    const app: InstalledApp = {
      ...described,
      origin: originAt(await choosePort(installedApps())),
      icon: null,
      local: {
        folder: realFolder,
        commands,
        hasRun: false,
        setupDue: true,
        ...(bot && { bot: { ...bot, mode: 'ask' } }),
      },
    };
    await assertServerNameFree(app);
    await makeToken(app.id).catch(() => {
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: STOPPED.noToken(app.name),
      });
    });
    saveApp(app);
    startApp(app.id);
    const [item] = await toItems([app]);
    return item;
  });
}

/** Allows the commands, sites and news now in the app's file, if they are the ones the user was
 * shown, and starts it. */
export async function approveChange(id: string, shown: AppAsk): Promise<void> {
  const folder = requireApp(id).local?.folder;
  const plugin = folder === undefined ? null : await readPluginFolder(folder);
  if (!plugin || plugin.id !== id || !sameAsk(plugin, shown)) {
    // Reads the file again, so the tab shows what is in it now. Nothing new runs without a yes.
    startApp(id);
    throw conflict(COMMANDS_CHANGED);
  }
  await appChanges.runExclusive(async () => {
    const app = requireApp(id);
    if (!isLocal(app)) throw conflict(COMMANDS_CHANGED);
    const { commands, bot } = plugin;
    const isSame = sameWork(bot, app.local.bot);
    const allowed = bot && {
      ...bot,
      mode: modeAfterYes(bot, app.local.bot),
      muted: app.local.bot?.muted,
    };
    saveApp({ ...app, local: { ...app.local, commands, setupDue: true, bot: allowed } });
    if (!isSame) appsBot()?.applyRule(id);
  });
  startApp(id);
}

/** Whether the app's jobs for the bot start at once, wait for a yes each time, or are refused.
 * Automatic is only for the sites and reason in `shown`, which the owner read. */
export async function setAppBotMode(
  id: string,
  mode: BotMode,
  shown?: AppBotRequest,
): Promise<void> {
  await appChanges.runExclusive(async () => {
    const app = requireApp(id);
    const bot = app.local?.bot;
    if (!app.local || !bot) throw badRequest("This app doesn't use the bot.");
    if (mode === 'auto' && !sameWork(bot, shown)) throw conflict(COMMANDS_CHANGED);
    saveApp({ ...app, local: { ...app.local, bot: { ...bot, mode } } });
    if (mode !== bot.mode) appsBot()?.applyRule(id);
  });
  appsChanged();
}

type AppBot = NonNullable<LocalApp['local']['bot']>;

function mutedThen(bot: AppBot, isOn: boolean, event: string | undefined): AppBot['muted'] {
  if (event === undefined) return isOn ? undefined : 'all';
  const { muted = [], tells = {} } = bot;
  if (!isOn) return muted === 'all' ? muted : [...new Set([...muted, event])];
  // One the app does not list now stays off for when it does again.
  const off = muted === 'all' ? Object.keys(tells) : muted;
  return off.filter((each) => each !== event);
}

/** Turns an app's news on or off for the owner, all of it or one event. */
export async function setAppTells(id: string, isOn: boolean, event?: string): Promise<void> {
  await appChanges.runExclusive(async () => {
    const app = requireApp(id);
    const bot = app.local?.bot;
    if (!app.local || !bot?.tells) throw badRequest("This app doesn't tell you anything.");
    const muted = mutedThen(bot, isOn, event);
    saveApp({ ...app, local: { ...app.local, bot: { ...bot, muted } } });
  });
  appsChanged();
}

function noTools(): TRPCError {
  return badRequest("This app doesn't have any tools.");
}

/** Turns on the tools of an app Frink runs, with the token Frink gave it. */
function connectLocalTools(id: string): Promise<AppListItem> {
  return appChanges.runExclusive(async () => {
    const app = requireApp(id);
    const token = runningToken(id);
    if (!app.local || !token) throw badRequest(STOPPED.notRunning(app.name));
    if (!app.mcp) throw noTools();
    await assertServerNameFree(app);
    return connect(app, token);
  });
}

/** Turns an app's tools on, with a new token or the stored one. */
export async function connectAppTools(id: string, typedToken?: string): Promise<AppListItem> {
  const app = requireApp(id);
  if (app.local) return connectLocalTools(id);
  if (!app.mcp) throw noTools();
  const token = await checkToken(app, typedToken);
  return appChanges.runExclusive(async () => {
    const current = requireApp(id);
    // The token was checked with this app; one added meanwhile from another address never gets it.
    await assertCanAdd(app);
    const [tools] = await toolsStates([current]);
    if (tools === 'needs_token' && !token) throw badRequest("Paste the app's token first.");
    return connect(current, token);
  });
}

/** Makes sure the app has its one page; an existing page is left exactly as it is. */
export async function openApp(id: string): Promise<void> {
  const session = await appHost.getBrowserRegistry().ensureSession(appBrowserKey(id));
  // Read again: the app may have been removed meanwhile. Nothing is awaited from here to openPage,
  // so two calls at once still make one page.
  const app = requireApp(id);
  if (app.local && !isAppRunning(id)) throw badRequest(STOPPED.notRunning(app.name));
  if (session.pages.length > 0) return;
  await session.openPage({
    url: appUrl(app.origin, app.page),
    ownerSubChatId: null,
    activate: true,
  });
}

/** Gives the app's page the keyboard, or the site it linked to while that is in its place. */
export async function focusApp(id: string): Promise<void> {
  const registry = appHost.getBrowserRegistry();
  const [linked] = registry.getSession(appLinksKey(id))?.pages ?? [];
  const page = linked?.state().url ? linked : registry.getSession(appBrowserKey(id))?.pages[0];
  if (!page) return;
  await page.wake();
  page.webContents.focus();
}

/** Stops the app if Frink runs it, then removes its tools, tab and page, never its data. `tokenLeft`:
 * the credential store could not be read, so the token the user typed for it is still there. */
export async function removeApp(id: string): Promise<{ tokenLeft: boolean }> {
  const local = !!findApp(id)?.local;
  // Before taking the lock: an app that is just becoming ready waits for it.
  await stopApp(id);
  const tokenLeft = await appChanges.runExclusive(async () => {
    try {
      // It may not have been started since a Frink crash.
      if (local) await endLeftovers(id);
      const left = await removeTools(id, true);
      if (local) await dropLocalToken(id);
      deleteApp(id);
      return left && !local;
    } catch {
      log.warn('[apps] app removal failed');
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: "We couldn't remove that app. Try again.",
      });
    }
  });
  // Again, for a start clicked in between. It cannot start once its record is gone.
  await stopApp(id);
  // After the record is gone, a tab that is still mounted cannot bring the page back.
  appHost.disposeChatBrowser(appBrowserKey(id));
  appHost.disposeChatBrowser(appLinksKey(id));
  appsChanged();
  return { tokenLeft };
}
