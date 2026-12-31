import { type AgentRuntime, reviewsBrowserSitesInAuto } from '../../../../shared/lib/ai-providers';
import { toOrigin } from '../../../../shared/lib/browser/origin';
import {
  BROWSER_GRANT_TOOLS,
  type BrowserGrantKind,
  type BrowserGrantVia,
} from '../../../../shared/types/browser';
import type { ChatMode } from '../../../../shared/types/chat-mode';
import { type BotScope, botScope, judgeBotSite } from '../../bot/scope';
import { isLoopbackOrigin } from '../../permissions/v2/browser-grant';
import type { validateToolPermission } from '../../socket/streaming/pending-permission/validate-tool-permission';

/** The slice of a tool call's execution context the gate reads. */
export type BrowserGrantContext = {
  /** Keys "Allow this time" answers, which last until this execution ends. */
  executionId?: string;
  chatId: string;
  subChatId: string;
  projectPath?: string;
  mode: ChatMode;
  isFlowDrivenTurn?: boolean;
  /** Auto consent for this execution, and which runtime runs it, whose reviewer may see the calls. */
  autoReviewTools?: boolean;
  runtime?: AgentRuntime;
  abortSignal?: AbortSignal;
};

export type BrowserGrantDecision =
  | { allowed: true; via: BrowserGrantVia }
  | { allowed: false; message: string };

/** What a browser tool does, for the plan-mode rule. */
export type BrowserToolClass =
  | 'status'
  | 'read'
  | 'navigate'
  | 'act'
  | 'script'
  | 'upload'
  | 'clear';

export type GrantGateDeps = { validate: typeof validateToolPermission; askWaitMs?: number };

// Lazy: the permission prompt pulls in the executor and the database.
const defaultDeps: GrantGateDeps = {
  validate: async (...args) =>
    (
      await import('../../socket/streaming/pending-permission/validate-tool-permission')
    ).validateToolPermission(...args),
};

// Providers give up on a tool call after about a minute, so a slow answer is reported before then
// and the next call for the same site waits on the same card.
const ASK_WAIT_MS = 45_000;
const pendingAsks = new Map<string, Promise<BrowserGrantDecision>>();
const allowedThisTurn = new Map<string, Set<string>>();
/** Per execution: aborted when it ends, dismissing any card its calls stopped waiting on. */
const turnCards = new Map<string, AbortController>();

function cardSignal(ctx: BrowserGrantContext): AbortSignal | undefined {
  if (!ctx.executionId) return ctx.abortSignal;
  let turn = turnCards.get(ctx.executionId);
  if (!turn) {
    turn = new AbortController();
    turnCards.set(ctx.executionId, turn);
  }
  return ctx.abortSignal ? AbortSignal.any([turn.signal, ctx.abortSignal]) : turn.signal;
}

function onceKey(kind: BrowserGrantKind, origin: string): string {
  return `${kind}\n${origin}`;
}

function rememberOnce(ctx: BrowserGrantContext, kind: BrowserGrantKind, origin: string): void {
  if (!ctx.executionId) return;
  const allowed = allowedThisTurn.get(ctx.executionId) ?? new Set<string>();
  allowedThisTurn.set(ctx.executionId, allowed.add(onceKey(kind, origin)));
}

/** Executions whose Auto reviewer blocked several calls in a row and handed the next ones back. */
const reviewGaveUp = new Set<string>();

/** From here to the end of the turn a person decides, also on sites the reviewer had let through.
 * Only the first time, so an answer given on a card since then is kept. */
export function noteAutoReviewGaveUp(executionId: string | undefined): void {
  if (!executionId || reviewGaveUp.has(executionId)) return;
  reviewGaveUp.add(executionId);
  allowedThisTurn.delete(executionId);
}

/** Whether this turn's own Auto reviewer still judges its calls. */
export function isAutoReviewing(
  ctx: Pick<BrowserGrantContext, 'autoReviewTools' | 'executionId'>,
): boolean {
  return ctx.autoReviewTools === true && !reviewGaveUp.has(ctx.executionId ?? '');
}

/** An execution ended: its "Allow this time" answers end with it, and its unanswered cards close.
 * With no id, every one ended. */
export function forgetTurnGrants(executionId?: string): void {
  const ended = executionId === undefined ? [...turnCards.keys()] : [executionId];
  for (const id of ended) {
    turnCards.get(id)?.abort();
    turnCards.delete(id);
    allowedThisTurn.delete(id);
    reviewGaveUp.delete(id);
  }
  if (executionId !== undefined) return;
  allowedThisTurn.clear();
  reviewGaveUp.clear();
}

function askOnce(key: string, ask: () => Promise<BrowserGrantDecision>) {
  let pending = pendingAsks.get(key);
  if (!pending) {
    pending = ask().finally(() => pendingAsks.delete(key));
    pendingAsks.set(key, pending);
  }
  return pending;
}

async function waitForAnswer(answer: Promise<BrowserGrantDecision>, ms: number, host: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  const decided = await Promise.race([answer, late]).finally(() => clearTimeout(timer));
  return (
    decided ??
    refuse(
      `The user has not answered yet; the question about ${host} is still on their screen. Call this tool again to keep waiting, or tell the user what you need.`,
    )
  );
}

const PLAN_REFUSED: ReadonlySet<BrowserToolClass> = new Set(['act', 'script', 'upload', 'clear']);

function refuse(message: string): BrowserGrantDecision {
  return { allowed: false, message };
}

function grantCopy(kind: BrowserGrantKind, host: string): string {
  if (kind === 'send') return `send on ${host}`;
  return kind === 'script' ? `run code on ${host}` : `use ${host}`;
}

/** Refusal text for a tool class plan mode does not allow; undefined when it may run. */
export function refuseInPlanMode(
  ctx: Pick<BrowserGrantContext, 'mode'>,
  toolClass: BrowserToolClass,
): string | undefined {
  if (ctx.mode !== 'plan' || !PLAN_REFUSED.has(toolClass)) return undefined;
  return 'Plan mode can open and look at pages, but not click, type or run code in them. Put this step in your plan; it can run once the plan is approved.';
}

/** A site the agent may not use is one its code may not run on either. */
async function checkRules(
  kind: BrowserGrantKind,
  check: (asked: BrowserGrantKind) => ReturnType<GrantGateDeps['validate']>,
) {
  const ruled = await check(kind);
  if (kind !== 'script' || ruled.allowed === false) return ruled;
  const site = await check('site');
  return site.allowed === false ? site : ruled;
}

/** The bot is held to its job's sites, and nobody is asked. */
function botGrant(bot: BotScope, kind: BrowserGrantKind, origin: string): BrowserGrantDecision {
  if (kind === 'script') return refuse('The bot does not run scripts in pages.');
  const verdict = judgeBotSite(bot, origin);
  return verdict.allowed ? { allowed: true, via: 'rule' } : verdict;
}

/** May this turn's agent reach `origin`? Loopback is free; others need a rule, Claude's Auto review,
 * or the person's answer on the card, which a Flow run and `rulesOnly` never open. */
export async function gateBrowserGrant(
  ctx: BrowserGrantContext | null,
  kind: BrowserGrantKind,
  origin: string,
  deps: GrantGateDeps = defaultDeps,
  rulesOnly = false,
): Promise<BrowserGrantDecision> {
  if (!ctx)
    return refuse('The browser needs a live chat turn. Ask the user to send the request again.');
  const canonical = toOrigin(origin);
  if (!canonical)
    return refuse('The browser can only use web pages (addresses starting http or https).');
  const bot = botScope(ctx.subChatId);
  if (bot) return botGrant(bot, kind, canonical);
  if (isLoopbackOrigin(canonical)) return { allowed: true, via: 'loopback' };
  const host = new URL(canonical).host;
  const { projectPath } = ctx;
  if (!projectPath) {
    return refuse(
      `This chat has no folder, so the agent can only use local pages (localhost) in the browser. Ask the user to open the chat in a project to ${grantCopy(kind, host)}.`,
    );
  }
  const check = (deferAsk: boolean, signal = ctx.abortSignal, asked = kind) =>
    deps.validate(
      BROWSER_GRANT_TOOLS[asked],
      { url: canonical },
      projectPath,
      ctx.chatId,
      ctx.subChatId,
      `Browser: ${grantCopy(kind, host)}`,
      undefined,
      ctx.isFlowDrivenTurn,
      deferAsk,
      signal,
    );
  if (ctx.executionId && allowedThisTurn.get(ctx.executionId)?.has(onceKey(kind, canonical))) {
    return { allowed: true, via: 'user' };
  }
  // First pass: rules only. An ask comes back as null instead of opening a card.
  const ruled = await checkRules(kind, (asked) => check(true, ctx.abortSignal, asked));
  if (ruled.allowed) return { allowed: true, via: 'rule' };
  if (ruled.allowed === false) return refuse(ruled.message);
  if (rulesOnly) return refuse(`${host} is not allowed yet.`);
  if (ctx.isFlowDrivenTurn) {
    return refuse(
      `${host} is not allowed for this project yet, and a Flow run cannot ask. Ask the user to allow the agent to ${grantCopy(kind, host)} for this project, then run the Flow again.`,
    );
  }
  // The runtime's Auto reviewer judged this call (the address, or the script), so it is allowed.
  if (isAutoReviewing(ctx) && reviewsBrowserSitesInAuto(ctx.runtime)) {
    rememberOnce(ctx, kind, canonical);
    return { allowed: true, via: 'auto' };
  }
  // Per execution: a card closes with the turn that opened it, so a later turn asks again.
  const askKey = [ctx.executionId, ctx.subChatId, kind, canonical].join('\n');
  const answer = askOnce(askKey, async () => {
    const answered = await check(false, cardSignal(ctx));
    if (answered.allowed) {
      rememberOnce(ctx, kind, canonical);
      return { allowed: true, via: 'user' };
    }
    return refuse(answered.allowed === false ? answered.message : 'The user did not allow this.');
  });
  return waitForAnswer(answer, deps.askWaitMs ?? ASK_WAIT_MS, host);
}

/** True when the agent may already read `origin`, without asking. */
export async function mayReadOrigin(
  ctx: BrowserGrantContext,
  origin: string,
  deps: GrantGateDeps = defaultDeps,
): Promise<boolean> {
  return (await gateBrowserGrant(ctx, 'site', origin, deps, true)).allowed;
}
