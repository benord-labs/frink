import type { InputEvent, WebContents } from 'electron';
import type { BrowserPage } from '../types';

export const USER_HAS_PAGE =
  'The user took over this page, so you cannot act on it right now. Reading it still works. Wait for them to hand it back, or ask them in the chat.';
export const STOPPED_BY_USER =
  'Stopped by the user: they pressed Stop in the browser. Do not retry this step unless they ask.';

type Flight = { abort: AbortController; stoppedByUser: boolean };

type PageControl = {
  /** Every agent action running on the page; parallel tool calls can overlap. */
  inFlight: Set<Flight>;
  lastAgentInputAt: number;
  /** Where the page was when the user handed it back; reported once in the next result. */
  handedBackFrom: string | null;
};

export type AgentAction = { signal: AbortSignal; stoppedByUser: () => boolean; end: () => void };

const HUMAN_INPUT: ReadonlySet<InputEvent['type']> = new Set([
  'mouseDown',
  'rawKeyDown',
  'keyDown',
  'touchStart',
]);
// Input that trails an agent action (the release, a late key event) is not the user.
const AGENT_INPUT_TAIL_MS = 300;

const controls = new WeakMap<BrowserPage, PageControl>();
const watchedContents = new WeakSet<WebContents>();

function controlOf(page: BrowserPage): PageControl {
  let control = controls.get(page);
  if (!control) {
    control = { inFlight: new Set(), lastAgentInputAt: 0, handedBackFrom: null };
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

/** The user clicking or typing in a page the agent is driving takes it over. */
function onGuestInput(page: BrowserPage, input: InputEvent): void {
  if (!HUMAN_INPUT.has(input.type) || isAppShortcut(input)) return;
  const control = controlOf(page);
  if (control.inFlight.size > 0 || Date.now() - control.lastAgentInputAt < AGENT_INPUT_TAIL_MS)
    return;
  if (page.state().controller.kind === 'agent') takeOver(page);
}

function watchHumanInput(page: BrowserPage): void {
  const wc = page.webContents;
  if (watchedContents.has(wc)) return;
  watchedContents.add(wc);
  wc.on('input-event', (_event, input) => onGuestInput(page, input));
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
  const flight: Flight = { abort, stoppedByUser: false };
  control.inFlight.add(flight);
  watchHumanInput(page);
  page.update({ controller: { kind: 'agent', subChatId } });
  return {
    signal: abort.signal,
    stoppedByUser: () => flight.stoppedByUser,
    end: () => {
      turnSignal?.removeEventListener('abort', onTurnAbort);
      control.inFlight.delete(flight);
      control.lastAgentInputAt = Date.now();
    },
  };
}

/** The user takes the page: the agent can still read it, but its actions are refused. */
export function takeOver(page: BrowserPage): void {
  page.update({ controller: { kind: 'human' }, caption: null });
}

/** The user lets the agent continue; its next result says what changed meanwhile. */
export function handBack(page: BrowserPage): void {
  if (page.state().controller.kind !== 'human') return;
  controlOf(page).handedBackFrom = page.state().url;
  page.update({ controller: { kind: 'none' } });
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
