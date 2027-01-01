import type { EventEmitter } from 'node:events';
import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { isLoopbackHost, toOrigin } from '../../../shared/lib/browser/origin';
import type { BrowserToolName } from '../../../shared/lib/browser/tool-names';
import { FRINK_MCP_KEY, frinkToolPartName } from '../../../shared/lib/mcp-tool-name';
import type { BotAskKind } from '../../../shared/types/bot';
import type { BotJobApp } from '../db/schema/bot-jobs';
import type { Service } from './services';

// What the chat of a job may use. Every gate asks here, so this file imports no other part of Frink.

/** How the agent says its job is over. */
export type BotOutcome =
  | {
      ok: boolean;
      summary: string;
      nothingNew: boolean;
      note: string | null;
      settledQuestionIds?: string[];
      /** Someone who waits for the owner, met beside the job. */
      alsoSaw?: string;
    }
  | {
      question: string;
      ask: BotAskKind;
      about: string | null;
      /** The words it asks to send, with who gets them. */
      preview: string | null;
    };

/** What a job wants the owner to be told later. */
export type Reminder = {
  words: string;
  at: string;
  /** The job's own text asks for it. */
  asked?: boolean;
  /** Which of the earlier ones it takes the place of, by its number in the list; 0 for none. */
  replaces?: number;
};
/** What a job wants to look at again, and what it saw this time. */
export type Look = { what: string; saw: string | null; at: string };
/** What the owner lets a job into, by their own words; `because` are those words. */
export type MayLook = {
  services: Array<{ service: string; stayOut: 'yes' | 'no' | 'unsure'; because?: string }>;
};

/** Named sites, or any public one but `except`, to read and change nothing. */
type ScopeSites = ReadonlySet<string> | { except: (origin: string) => boolean };

export type BotScope = {
  readonly chatId: string;
  readonly subChatId: string;
  /** The agent's instructions, in place of the ones a chat gets. */
  readonly systemPrompt: string;
  readonly apps: readonly BotJobApp[];
  readonly sites: ScopeSites;
  /** A task of the owner's own, which they may want to see the messages of; not a job from an app. */
  readonly isOwnTask?: boolean;
  /** The words of a message it may not send yet, which the owner sees beside its question. */
  held?: string;
  /** What the owner connected in Frink that the job may read in. Such a job may use no site: what it
   * reads there could have it carry the owner's mail off in an address. */
  readonly services?: readonly Service[];
  /** Why the job may not read in this service now; null when it may. */
  readonly closed?: (service: string) => string | null;
  /** The job says what the owner lets it into, before it reads in any. */
  readonly mayLook?: (said: MayLook) => string;
  /** Its browser is signed in nowhere, and stays so. */
  readonly isSignedOut?: boolean;
  /** Real paths the browser may attach. */
  readonly files: ReadonlySet<string>;
  /** Aborted the moment the job is stopped: no tool works from then on, while its pages stay kept
   * to its sites until they close. */
  readonly signal?: AbortSignal;
  /** Keeps a picture of the page the job ended on; called once, when its work is done. */
  readonly keepPicture?: () => Promise<void>;
  /** Whether the owner has a question of this app about the same thing to answer already. */
  readonly isAsked?: (about: string) => boolean;
  /** It is a look the bot set for itself, so it only reads, also on sites with a name. */
  readonly isLook?: boolean;
  /** Sets a reminder for the owner and says when it comes; throws what is wrong with it. */
  readonly remind?: (reminder: Reminder) => string;
  /** Sets a look for later in the same way; a job without it may set none. */
  readonly lookAgain?: (look: Look) => string;
  /** False once the turn is over. */
  running: boolean;
  outcome: BotOutcome | null;
  /** Where a page last tried to go and was stopped, until the agent has been told. */
  blocked: string | null;
};

/** Reads and input. No scripts: one could send what a page shows to any other site. */
const BROWSER_TOOLS = [
  'browser_status',
  'browser_open',
  'browser_navigate',
  'browser_snapshot',
  'browser_act',
  'browser_login',
  'browser_screenshot',
  'browser_pages',
] as const satisfies readonly BrowserToolName[];

export const BOT_FINISH = 'bot_finish';
export const BOT_ASK = 'bot_ask';
export const BOT_REMIND = 'bot_remind';
export const BOT_LOOK_AGAIN = 'bot_look_again';
export const BOT_MAY_LOOK = 'bot_may_look';

/** The tools of Frink's own server a job has. */
export const BOT_FRINK_TOOLS: ReadonlySet<string> = new Set([
  ...BROWSER_TOOLS,
  BOT_FINISH,
  BOT_ASK,
  BOT_REMIND,
  BOT_LOOK_AGAIN,
  BOT_MAY_LOOK,
]);

const JOB_OVER = 'This job is over, so no tool can be used. Stop here.';

// Never removed: a chat that was the bot's once stays limited until Frink closes, and after that
// the send gate refuses it.
const scopes = new Map<string, BotScope>();

/** Limits a chat to one job from now on, before its turn starts. */
export function openBotScope(
  limits: Omit<BotScope, 'running' | 'outcome' | 'blocked' | 'held'>,
): BotScope {
  const scope: BotScope = { ...limits, running: true, outcome: null, blocked: null };
  scopes.set(limits.subChatId, scope);
  return scope;
}

/** What a tab's agent may use; undefined for a chat that is not the bot's. */
export function botScope(subChatId: string): BotScope | undefined {
  return scopes.get(subChatId);
}

/** The job at work in a chat, which its pages are kept to. */
function workingScope(chatId: string): BotScope | undefined {
  for (const scope of scopes.values()) {
    if (scope.chatId === chatId && scope.running) return scope;
  }
  return undefined;
}

const APP_SERVER = 'app_';
const appServer = (appId: string): string => APP_SERVER + appId;
/** Whether a tool server is one of the owner's apps. */
export const isAppServer = (name: string): boolean => name.startsWith(APP_SERVER);

/** The app a tool is of, and what the app calls it; null for a tool of anything else. */
export function appToolOf(fullName: string): { appId: string; tool: string } | null {
  const [, appId, tool] = /^mcp__app_(.+?)__(.+)$/.exec(fullName) ?? [];
  return appId && tool ? { appId, tool } : null;
}

function appToolAllowed({ apps }: BotScope, fullName: string): boolean {
  return apps.some(({ appId, tools }) => {
    const prefix = `mcp__${appServer(appId)}__`;
    if (tools === null) return fullName.startsWith(prefix);
    return tools.some((tool) => fullName === prefix + tool);
  });
}

function serviceVerdict({ services, closed }: BotScope, fullName: string): BotVerdict | undefined {
  const service = services?.find(({ reads }) => reads.includes(fullName));
  if (!service) return undefined;
  const message = closed ? closed(service.name) : 'Closed.';
  return message === null ? { allowed: true } : { allowed: false, message };
}

const mayAct = ({ running, outcome, signal }: BotScope): boolean =>
  running && outcome === null && !signal?.aborted;

/** Whether a job may only read: on any site, or as a look of the bot's own. */
export const readsOnly = ({ sites, isLook }: BotScope): boolean => 'except' in sites || !!isLook;

/** A site with a name on the internet, so nothing on this computer or its network. */
export function isPublicSite(origin: string): boolean {
  const { hostname } = new URL(origin);
  const isNamed = /\.[a-z][a-z\d-]*$/i.test(hostname) && !isLoopbackHost(hostname);
  return isNamed && !/\.(?:local|internal|lan|home|arpa)$/i.test(hostname);
}

const isOneOf = (sites: ScopeSites, origin: string): boolean =>
  'except' in sites ? isPublicSite(origin) && !sites.except(origin) : sites.has(origin);

type BotVerdict = { allowed: true } | { allowed: false; message: string };

/** Frink's whole answer for a tool the bot's agent calls, which nobody is asked about; undefined for
 * a chat that is not the bot's. */
export function judgeBotTool(subChatId: string, fullName: string): BotVerdict | undefined {
  const scope = botScope(subChatId);
  if (!scope) return undefined;
  if (!mayAct(scope)) return { allowed: false, message: JOB_OVER };
  const own = [...BOT_FRINK_TOOLS].some((tool) => fullName === frinkToolPartName(tool));
  if (own || appToolAllowed(scope, fullName)) return { allowed: true };
  return (
    serviceVerdict(scope, fullName) ?? {
      allowed: false,
      message: `${fullName} is not one of this job's tools.`,
    }
  );
}

/** The same answer as Claude's permission callback gives it. */
export function botPermission(
  subChatId: string,
  toolName: string,
  updatedInput: Parameters<CanUseTool>[1],
): PermissionResult | undefined {
  const verdict = judgeBotTool(subChatId, toolName);
  if (!verdict) return undefined;
  if (verdict.allowed) return { behavior: 'allow', updatedInput };
  return { behavior: 'deny', message: verdict.message };
}

/** Whether a job may use a site, or why not. */
export function judgeBotSite(scope: BotScope, origin: string): BotVerdict {
  if (!mayAct(scope)) return { allowed: false, message: JOB_OVER };
  if (isOneOf(scope.sites, origin)) return { allowed: true };
  if ('except' in scope.sites) {
    return { allowed: false, message: `${origin} is not a site this job may look at.` };
  }
  const sites = [...scope.sites].join(', ') || 'none';
  return {
    allowed: false,
    message: `${origin} is not one of this job's sites (${sites}), and there is no way to add it.`,
  };
}

/** The tool servers a chat's agent connects to, only those of its job. Their tools load at once,
 * because a job has no tool search. */
export function botServers<T extends object>(
  subChatId: string,
  servers: Record<string, T> | undefined,
): Record<string, T> | undefined {
  const scope = botScope(subChatId);
  if (!scope || !servers) return servers;
  const names = new Set([
    FRINK_MCP_KEY,
    ...scope.apps.map(({ appId }) => appServer(appId)),
    ...(scope.services ?? []).map(({ server }) => server),
  ]);
  return Object.fromEntries(
    Object.entries(servers).flatMap(([name, server]) =>
      names.has(name) ? [[name, { ...server, alwaysLoad: true }]] : [],
    ),
  );
}

/** Spawn options that take away what a job never has: built-in tools, sub-agents, skills, plugins,
 * the owner's hooks and memory. Nothing for a chat that is not the bot's. */
export function botSpawnOptions(subChatId: string) {
  const scope = botScope(subChatId);
  if (!scope) return {};
  return {
    tools: [],
    // Refused as well; left out here so that their descriptions cost nothing.
    disallowedTools: (scope.services ?? []).flatMap(({ others }) => others),
    agents: {},
    settingSources: [],
    strictMcpConfig: true,
    settings: { ultracode: false, autoMemoryEnabled: false },
  };
}

type Guarded = { on: EventEmitter['on'] };
type NavigationEvent = Electron.Event<{ url: string; isMainFrame: boolean }>;

/** Whether a page of a working job may go there. Other sites' frames may load, as many sites need
 * them, but not this computer's own pages, which a frame would let the agent read. */
function mayGo(scope: BotScope, url: string, isMainFrame: boolean): boolean {
  const origin = toOrigin(url);
  if (!origin || isOneOf(scope.sites, origin)) return true;
  return !isMainFrame && !isLoopbackHost(new URL(origin).hostname);
}

/** Keeps the pages of a chat on its job's sites while the job works, through links, forms, redirects
 * and scripts. In between the owner may be signing in, which can lead anywhere. */
export function installBotNavigation(wc: Guarded, chatId: string) {
  const guard = (event: NavigationEvent): void => {
    const scope = workingScope(chatId);
    if (!scope || mayGo(scope, event.url, event.isMainFrame)) return;
    event.preventDefault();
    if (event.isMainFrame) scope.blocked = toOrigin(event.url);
  };
  wc.on('will-navigate', guard);
  wc.on('will-frame-navigate', guard);
  wc.on('will-redirect', guard);
  return {
    /** Whether a link that opens a new page may do so. */
    mayOpen: (url: string): boolean => {
      const scope = workingScope(chatId);
      if (!scope || mayGo(scope, url, true)) return true;
      scope.blocked = toOrigin(url);
      return false;
    },
    /** A sign-in window would open on the owner's screen, outside the job's own browser. */
    mayOpenWindow: (): boolean => workingScope(chatId) === undefined,
  };
}

/** What to tell the agent about a page that was stopped since the last call. */
export function takeBlockedNote(subChatId: string): string | null {
  const scope = botScope(subChatId);
  if (!scope?.blocked) return null;
  const note = `Frink stopped the page from going to ${scope.blocked}, which is not one of this job's sites.`;
  scope.blocked = null;
  return note;
}

export function resetBotScopesForTests(): void {
  scopes.clear();
}
