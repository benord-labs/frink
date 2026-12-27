import type { InputEvent } from 'electron';
import type { BrowserController } from '../../../../shared/types/browser';
import type { BrowserPage } from '../types';

export const USER_HAS_PAGE =
  'The user took over this page, so you cannot act on it right now. Reading it still works. It comes back to you when they hand it back or send their next message; ask them in the chat if you need it.';
export const STOPPED_BY_USER =
  'Stopped by the user: they pressed Stop in the browser. Do not retry this step unless they ask.';
export const USER_IS_BUSY =
  'The user is still using this page, so nothing was done. Try this step again in a moment, or ask them in the chat to say when they are finished.';
export const FOCUS_UNKNOWN =
  'The user has used this page, so another field may have the focus. Pass a ref from a fresh browser_snapshot.';
const WAITING_CAPTION = 'Waiting while you use the page';

type Flight = {
  abort: AbortController;
  stoppedByUser: boolean;
  /** False while the action still waits for the user to pause. */
  acting: boolean;
};

type PageControl = {
  /** Every agent action on the page; parallel tool calls can overlap. */
  inFlight: Set<Flight>;
  lastAgentInputAt: number;
  lastHumanInputAt: number;
  /** The user acted since the agent last chose a field itself. */
  focusUnknown: boolean;
  /** The sub-chat whose agent acted here last: the user's next message to it returns the page. */
  drivenBy: string | null;
  /** While the user picks or edits parts of the page: who has it afterwards. */
  afterPick: BrowserController['kind'] | null;
  /** Where the page was when the user handed it back; reported once in the next result. */
  handedBackFrom: string | null;
};

export type AgentAction = {
  signal: AbortSignal;
  stoppedByUser: () => boolean;
  /** Waits for the user to pause; null once the agent may act, else why it may not. */
  ready: (typingSecret: () => Promise<boolean>) => Promise<string | null>;
  end: () => void;
};

const HUMAN_INPUT: ReadonlySet<InputEvent['type']> = new Set([
  'mouseDown',
  'rawKeyDown',
  'keyDown',
  'touchStart',
]);
// Input that trails an agent action (the release, a late key event) is not the user.
const AGENT_INPUT_TAIL_MS = 300;
const USER_PAUSE_MS = 2_000;
/** People stop halfway through a password to look it up. */
const SECRET_PAUSE_MS = 60_000;
const USER_WAIT_MAX_MS = 10_000;
const USER_POLL_MS = 200;

const controls = new WeakMap<BrowserPage, PageControl>();
/** Pages the user took over, until they go back to the agent. */
const takenPages = new Set<BrowserPage>();

function controlOf(page: BrowserPage): PageControl {
  let control = controls.get(page);
  if (!control) {
    control = {
      inFlight: new Set(),
      lastAgentInputAt: 0,
      lastHumanInputAt: 0,
      focusUnknown: false,
      drivenBy: null,
      afterPick: null,
      handedBackFrom: null,
    };
    controls.set(page, control);
  }
  return control;
}

const SHORTCUT_MODIFIERS: ReadonlySet<string> = new Set([
  'meta',
  'command',
  'cmd',
  'control',
  'ctrl',
]);

function isAppShortcut(input: InputEvent): boolean {
  const keyboard = input.type === 'keyDown' || input.type === 'rawKeyDown';
  return keyboard && (input.modifiers ?? []).some((modifier) => SHORTCUT_MODIFIERS.has(modifier));
}

/** The user used the page: the agent's next action waits for a pause, and keeps the page. */
export function noteUserInput(page: BrowserPage): void {
  const control = controlOf(page);
  control.lastHumanInputAt = Date.now();
  control.focusUnknown = true;
}

/** Input that reached a page, from the user or from the agent's own action. */
export function onGuestInput(page: BrowserPage, input: InputEvent): void {
  if (isAppShortcut(input)) return;
  const { inFlight, lastAgentInputAt } = controlOf(page);
  const acting = [...inFlight].some((flight) => flight.acting);
  if (acting || Date.now() - lastAgentInputAt < AGENT_INPUT_TAIL_MS) return;
  noteUserInput(page);
}

export function isHumanInput(input: InputEvent): boolean {
  return HUMAN_INPUT.has(input.type);
}

async function userIsBusy(
  control: PageControl,
  typingSecret: () => Promise<boolean>,
): Promise<boolean> {
  const { lastHumanInputAt, lastAgentInputAt } = control;
  const pause = Date.now() - lastHumanInputAt;
  if (pause < USER_PAUSE_MS) return true;
  if (lastHumanInputAt <= lastAgentInputAt || pause >= SECRET_PAUSE_MS) return false;
  const secret = await typingSecret().catch(() => false);
  // The user may have used the page again while it answered.
  return secret || control.lastHumanInputAt !== lastHumanInputAt;
}

type WaitLimit = { reached: Promise<'late'>; dispose: () => void };

/** Resolves when the wait has gone on too long; rejects once the user stops the action or takes
 * the page, so nothing slow on the page holds either up. */
function waitLimit(signal: AbortSignal): WaitLimit {
  let dispose = () => {};
  const reached = new Promise<'late'>((resolve, reject) => {
    const timer = setTimeout(() => resolve('late'), USER_WAIT_MAX_MS);
    const cut = () => reject(signal.reason);
    signal.addEventListener('abort', cut, { once: true });
    if (signal.aborted) cut();
    dispose = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cut);
    };
  });
  reached.catch(() => undefined);
  return { reached, dispose };
}

async function untilUserPauses(
  page: BrowserPage,
  signal: AbortSignal,
  typingSecret: () => Promise<boolean>,
): Promise<string | null> {
  const control = controlOf(page);
  const { reached, dispose } = waitLimit(signal);
  try {
    for (;;) {
      const busy = await Promise.race([reached, userIsBusy(control, typingSecret)]);
      if (busy === 'late') return USER_IS_BUSY;
      if (!busy) return null;
      if (page.state().caption !== WAITING_CAPTION) page.update({ caption: WAITING_CAPTION });
      await Promise.race([reached, new Promise((resolve) => setTimeout(resolve, USER_POLL_MS))]);
    }
  } finally {
    dispose();
  }
}

/** Starts one agent action, or refuses while the user has the page. */
export function beginAgentAction(
  page: BrowserPage,
  subChatId: string,
  turnSignal?: AbortSignal,
): AgentAction | { refused: string } {
  if (page.state().controller.kind === 'human') return { refused: USER_HAS_PAGE };
  const control = controlOf(page);
  const abort = new AbortController();
  const onTurnAbort = () => abort.abort(turnSignal?.reason);
  turnSignal?.addEventListener('abort', onTurnAbort, { once: true });
  if (turnSignal?.aborted) abort.abort(turnSignal.reason);
  const flight: Flight = { abort, stoppedByUser: false, acting: false };
  control.inFlight.add(flight);
  control.drivenBy = subChatId;
  page.update({ controller: { kind: 'agent', subChatId } });
  return {
    signal: abort.signal,
    stoppedByUser: () => flight.stoppedByUser,
    ready: async (typingSecret) => {
      const refused = await untilUserPauses(page, abort.signal, typingSecret);
      flight.acting = refused === null;
      return refused;
    },
    end: () => {
      turnSignal?.removeEventListener('abort', onTurnAbort);
      control.inFlight.delete(flight);
      if (flight.acting) control.lastAgentInputAt = Date.now();
    },
  };
}

/** Whether typing without a ref could land in a field the user chose. */
export function isFocusUnknown(page: BrowserPage): boolean {
  return controls.get(page)?.focusUnknown ?? false;
}

/** The agent chose a field, so it knows where typing goes. */
export function noteFocusKnown(page: BrowserPage): void {
  controlOf(page).focusUnknown = false;
}

/** The user takes the page: the agent can still read it, but its actions are refused, and one that
 * is waiting or part way through sends nothing more. */
export function takeOver(page: BrowserPage): void {
  takenPages.add(page);
  page.update({ controller: { kind: 'human' }, caption: null });
  for (const { abort } of controlOf(page).inFlight) abort.abort(new Error(USER_HAS_PAGE));
}

/** The page's tab is closed for good, so no message can give it back. */
export function forgetPage(page: BrowserPage): void {
  takenPages.delete(page);
}

/** The user lets the agent continue; its next result says what changed meanwhile. */
export function handBack(page: BrowserPage): void {
  takenPages.delete(page);
  if (page.state().controller.kind !== 'human') return;
  const control = controlOf(page);
  control.handedBackFrom = page.state().url;
  control.lastHumanInputAt = 0;
  page.update({ controller: { kind: 'none' } });
}

/** The user sent this sub-chat a message, so its agent carries on with the pages it had. A page
 * they are picking or editing parts of goes back once they finish. */
export function returnPagesTo(subChatId: string): void {
  for (const page of [...takenPages]) {
    const control = controlOf(page);
    if (control.drivenBy !== subChatId) continue;
    if (control.afterPick === null) handBack(page);
    else if (control.afterPick === 'human') control.afterPick = 'agent';
  }
}

/** The user has the page while picking; afterwards it goes back to whoever had it before. */
export function takeWhilePicking(page: BrowserPage): () => void {
  const control = controlOf(page);
  control.afterPick = page.state().controller.kind;
  takeOver(page);
  return () => {
    const after = control.afterPick;
    control.afterPick = null;
    if (after === 'human' || page.state().controller.kind !== 'human') return;
    if (after === 'agent') return handBack(page);
    takenPages.delete(page);
    page.update({ controller: { kind: 'none' } });
  };
}

/** Ends the agent's browser call now and gives the page to the user. */
export function stopAgent(page: BrowserPage): void {
  for (const flight of controlOf(page).inFlight) {
    flight.stoppedByUser = true;
    flight.abort.abort(new Error(STOPPED_BY_USER));
  }
  page.stop();
  takeOver(page);
}

function pathOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return url || 'a blank page';
  }
}

/** One line for the first result after a hand-back, then nothing until the next one. */
export function takeHandBackNote(page: BrowserPage): string | null {
  const control = controls.get(page);
  const from = control?.handedBackFrom;
  if (!control || from === null || from === undefined) return null;
  control.handedBackFrom = null;
  const now = page.state().url;
  return now === from
    ? `The user handed this page back; it is still on ${pathOf(now)}. Refs from before may be stale.`
    : `The user handed this page back after moving it from ${pathOf(from)} to ${pathOf(now)}. Take a fresh snapshot before acting.`;
}

/** The agent's turn ended: a page it was driving goes back to nobody. */
export function releaseAgentControl(page: BrowserPage): void {
  if (page.state().controller.kind === 'agent') {
    page.update({ controller: { kind: 'none' }, caption: null });
  }
}
