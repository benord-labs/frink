import { LAUNCH_FLAGS } from '../../../../shared/launch-flags';
import type { EmulationState } from '../../../../shared/types/browser';
import { getBrowserRegistry } from '../../browser';
import { releaseAgentControl, removeOverlay } from '../../browser/control';
import { agentLease } from '../../browser/driver';
import { setSessionEmulation } from '../../browser/emulation';
import { isOwnersTurn } from '../../browser/hand-over';
import { takeAutoBaseline } from '../../browser/proof';
import { forgetTurnGrants } from '../../browser/safety';
import type { AgentLease, BrowserPage, BrowserRegistry, BrowserSession } from '../../browser/types';

/** What one execution touched in the browser, given back once the turn has ended and none of its
 * tool calls is still running, whichever happens last. `ended` holds the lease to give back. */
type TurnTouch = {
  pages: Set<BrowserPage>;
  sessions: Set<BrowserSession>;
  calls: number;
  ended: AgentLease | null;
};

const turns = new Map<string, TurnTouch>();

const EMULATION_FIELDS = [
  'viewport',
  'colorScheme',
  'reducedMotion',
  'network',
  'cpuSlowdown',
] as const satisfies ReadonlyArray<keyof EmulationState>;

type EmulationField = (typeof EMULATION_FIELDS)[number];

/** Per session, the settings agents changed: the user's value before any agent did, the last
 * value an agent set, and the executions still holding each one. */
type AgentEmulation = {
  before: EmulationState;
  set: EmulationState;
  holders: Map<EmulationField, Set<string>>;
};

const agentEmulation = new WeakMap<BrowserSession, AgentEmulation>();

function newTouch(): TurnTouch {
  return { pages: new Set(), sessions: new Set(), calls: 0, ended: null };
}

function touchOf(executionId: string): TurnTouch {
  const touch = turns.get(executionId) ?? newTouch();
  turns.set(executionId, touch);
  return touch;
}

/** A tool call of this execution started; call the result when it ends. Everything the call
 * records, even after the turn ended mid-call, is given back when the last call ends. */
export function enterBrowserTurn(executionId: string): () => void {
  const live = turns.get(executionId);
  const touch = live && !live.ended ? live : newTouch();
  turns.set(executionId, touch);
  touch.calls += 1;
  return () => {
    touch.calls -= 1;
    settleTurn(executionId, touch);
  };
}

export function trackTurnPage(executionId: string, page: BrowserPage): void {
  touchOf(executionId).pages.add(page);
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function copyField<K extends EmulationField>(to: EmulationState, from: EmulationState, field: K) {
  to[field] = from[field];
}

export function trackAgentEmulation(
  executionId: string,
  session: BrowserSession,
  before: EmulationState,
  set: EmulationState,
): void {
  touchOf(executionId).sessions.add(session);
  const held: AgentEmulation = agentEmulation.get(session) ?? {
    before: {},
    set: {},
    holders: new Map(),
  };
  agentEmulation.set(session, held);
  for (const field of EMULATION_FIELDS) {
    if (sameValue(before[field], set[field])) continue;
    const holders = held.holders.get(field);
    // First agent change, or the user changed it since the last one: theirs is what comes back.
    const fresh = !holders || !sameValue(before[field], held.set[field]);
    if (fresh) copyField(held.before, before, field);
    copyField(held.set, set, field);
    held.holders.set(field, new Set(holders).add(executionId));
  }
}

/** Puts back each setting whose last holder this was, unless the user changed it since. */
function releaseEmulation(executionId: string, session: BrowserSession): void {
  const held = agentEmulation.get(session);
  if (!held) return;
  const current = session.state().emulation;
  const next = { ...current };
  for (const [field, holders] of held.holders) {
    if (!holders.delete(executionId) || holders.size > 0) continue;
    held.holders.delete(field);
    if (sameValue(current[field], held.set[field])) copyField(next, held.before, field);
  }
  if (held.holders.size === 0) agentEmulation.delete(session);
  if (!sameValue(next, current)) void setSessionEmulation(session, next).catch(() => undefined);
}

function stillUsed(page: BrowserPage): boolean {
  for (const touch of turns.values()) if (touch.pages.has(page)) return true;
  return false;
}

function settlePage(page: BrowserPage): void {
  if (stillUsed(page)) return;
  releaseAgentControl(page);
  if (page.tier !== 'discarded') void removeOverlay(page.webContents);
}

/** Gives back what an ended turn holds once none of its calls is running; runs once per touch. */
function settleTurn(executionId: string, touch: TurnTouch): void {
  const lease = touch.ended;
  if (!lease || touch.calls > 0) return;
  if (turns.get(executionId) === touch) turns.delete(executionId);
  forgetTurnGrants(executionId);
  lease.release(executionId);
  for (const page of touch.pages) settlePage(page);
  for (const session of touch.sessions) releaseEmulation(executionId, session);
  touch.pages.clear();
  touch.sessions.clear();
}

/** An execution ended (no id: all): give back its lease, pages, one-time answers and emulation,
 * or, while one of its calls still runs, when that call ends. */
export function endBrowserTurn(executionId?: string, lease: AgentLease = agentLease): void {
  // Closes the cards this turn left open now, even while one of its calls still runs.
  forgetTurnGrants(executionId);
  const ids = executionId === undefined ? [...turns.keys()] : [executionId];
  for (const id of ids) {
    const touch = turns.get(id) ?? newTouch();
    touch.ended = lease;
    settleTurn(id, touch);
  }
}

/** A turn started: when this sub-chat already has a live web page, remember how it looks so
 * browser_proof can compare against it. Never wakes or opens a page; silent on failure. */
export async function beginBrowserTurn(
  turn: { executionId: string; chatId: string; subChatId: string; first: boolean },
  registry: () => BrowserRegistry = getBrowserRegistry,
  lease: AgentLease = agentLease,
): Promise<void> {
  // A context registered again mid-turn is the same turn: its baseline is already taken.
  if (!LAUNCH_FLAGS.inAppBrowser || !turn.first || isOwnersTurn(turn.chatId)) return;
  try {
    const session = registry().getSession(turn.chatId);
    const page = session?.pageFor(turn.subChatId);
    if (!session || !page) return;
    const { emulation } = session.state();
    await takeAutoBaseline(page, turn, emulation, lease);
  } catch {
    // Best effort: the agent can still take a baseline itself.
  }
}
