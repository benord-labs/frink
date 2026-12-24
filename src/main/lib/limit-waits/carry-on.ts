import { retriedTranscript } from '../../../shared/lib/limit-wait';
import {
  buildHiddenWakeMessage,
  CONTINUE_NUDGE,
} from '../../../shared/lib/message-markers/hidden-wake-marker';
import { MAX_AUTO_CARRY_ONS, type RetriedPrompt } from '../../../shared/types/limit-wait';
import { updateSubChatMessages } from '../db/repos/sub-chats';
import type { MessagePart, sendMessage } from '../socket/client';
import { ChatBusyError, DuplicateMessageError } from '../socket/execution/send-admission';
import { claimWaitRow, getWaitRow, type LimitWaitDeps, type LimitWaitRow } from './store';
import { type CheckedWait, checkWait, nudgePrefix, recoveryKind } from './view';

/** A carry-on that could not start (network or keychain not back after a wake) tries again then. */
const RETRY_AFTER_MS = 2 * 60_000;

const LIMIT_CARRY_ON_PROMPT = `Your previous attempt stopped because the usage limit was reached. There is usage available again.\n\n${CONTINUE_NUDGE}`;

// After a restart the agent checks before it repeats anything, and hears which work was lost.
const RESTARTED = 'Frink closed while you were working and has just opened again.';
const CUT_SHORT =
  'Your last turn was cut short, so a command or other action it started may have finished or may still be running. Before you repeat one that changes state, confirm it did not take effect and is not still running. If you cannot tell, say so instead of repeating it. Background work that turn started will not report back. Anything in that turn that reads as refused or interrupted by the user was Frink closing: no person refused it.';
const ASK_AGAIN = 'You were waiting for an answer to a question. Ask it again.';
const LOST_WORK =
  'This background work stopped before it finished and will not report back. Start again what you still need:';
const MAX_LOST_WORK = 10;

/** What the agent is told when it is carried on: why it stopped, and what to check first. */
function carryOnPrompt({ restart }: Pick<LimitWaitRow, 'restart'>): string {
  if (!restart) return LIMIT_CARRY_ON_PROMPT;
  const { midTurn, asking, background } = restart;
  const lost = background
    .slice(0, MAX_LOST_WORK)
    .map(({ name, id }) => `- ${name}${id ? ` (id ${id})` : ''}`);
  if (background.length > lost.length) lost.push(`- and ${background.length - lost.length} more`);
  return [
    RESTARTED,
    ...(midTurn ? [CUT_SHORT] : []),
    ...(asking ? [ASK_AGAIN] : []),
    ...(lost.length > 0 ? [[LOST_WORK, ...lost].join('\n')] : []),
    CONTINUE_NUDGE,
  ].join('\n\n');
}

const causeOf = ({ restart }: LimitWaitRow) => (restart ? ('restart' as const) : undefined);

export type CarryOnDeps = LimitWaitDeps & {
  send: typeof sendMessage;
  report: (error: Error) => void;
};

type Lease = Pick<LimitWaitRow, 'subChatId' | 'armed' | 'resumeAt' | 'attempts'>;
/** `lease` is the row an automatic try wrote when it claimed the wait; a click writes none. */
type Claimed = { row: LimitWaitRow; attempts: number; automatic: boolean; lease: Lease | null };

/** A cancel, the setting going off, or the chat moving on landed before the send was admitted. */
class CarryOnCancelled extends Error {}

/** An automatic try claims its row before anything can yield and keeps it armed through its send,
 * so a disarm made meanwhile shows when the send is admitted. */
function claim(subChatId: string, automatic: boolean, deps: CarryOnDeps): Claimed | null {
  const db = deps.db();
  const row = getWaitRow(db, subChatId);
  if (!row) return null;
  if (!automatic) return { row, attempts: row.attempts, automatic, lease: null };
  if (!row.armed || row.resumeAt === null || row.resumeAt > deps.now()) return null;
  const resumeAt = deps.now() + RETRY_AFTER_MS;
  const lease = { subChatId, armed: true, resumeAt, attempts: row.attempts + 1 };
  if (!claimWaitRow(db, row, { ...lease, updatedAt: deps.now() })) return null;
  return { row, attempts: lease.attempts, automatic, lease };
}

/** The wait as checked, while it is still the one claimed (for an automatic try, its lease as
 * written and on its own login: a login the person switched to is theirs to carry on with). */
function stillWanted({ row, automatic, lease }: Claimed, deps: CarryOnDeps) {
  const current = getWaitRow(deps.db(), row.subChatId);
  if (current?.messageId !== row.messageId) return null;
  const { armed, attempts, resumeAt } = current;
  if (lease && !(armed && attempts === lease.attempts && resumeAt === lease.resumeAt)) return null;
  const wait = checkWait(current, deps);
  return wait && (wait.ownLogin || !automatic) ? wait : null;
}

/** Runs once admitted, before the turn starts writing, so a cancel that landed first wins. A Retry
 * replaces the failed reply only for a turn that runs: dropping it later would fence its writes. */
async function admit(claimed: Claimed, retried: RetriedPrompt | null, deps: CarryOnDeps) {
  if (!stillWanted(claimed, deps)) throw new CarryOnCancelled();
  if (!retried) return;
  await updateSubChatMessages(deps.db(), claimed.row.subChatId, (all) =>
    retriedTranscript(all, retried),
  );
}

function saved(message: CheckedWait['turn'][number]) {
  // SAFETY: a persisted user message's parts are the UI parts it was sent with.
  return { id: message.id, role: 'user' as const, parts: message.parts as MessagePart[] };
}

/** Sends the one recovery a person would get, unless the chat has moved on. */
async function sendRecovery(claimed: Claimed, deps: CarryOnDeps) {
  const wait = stillWanted(claimed, deps);
  if (!wait) throw new CarryOnCancelled();
  const { chat, nudge } = wait;
  const { subChatId, messageId } = claimed.row;
  const target = { chatId: chat.chatId, subChatId, projectId: chat.projectId ?? '' };
  const prompt = !nudge && recoveryKind(wait) === 'retry' ? wait.prompt : null;
  const at = claimed.automatic ? deps.now() : null;
  const cause = causeOf(claimed.row);
  const retried = prompt ? { promptId: prompt.id, dropMessageId: messageId, at, cause } : null;
  const again = nudge ?? prompt;
  const send = again
    ? { ...target, trigger: 'regenerate-message' as const, userMessage: saved(again) }
    : { ...target, userMessage: newNudge(claimed, deps) };
  await deps.send(send, { rejectIfBusy: true, beforeSend: () => admit(claimed, retried, deps) });
  deps.broadcast({ subChatId, carriedOn: retried ? { retry: retried } : {} });
}

function newNudge({ row, attempts, automatic }: Claimed, deps: CarryOnDeps) {
  return {
    id: `${nudgePrefix(row.messageId)}${attempts}`,
    role: 'user' as const,
    parts: [{ type: 'text', text: buildHiddenWakeMessage(carryOnPrompt(row)) }],
    ...(automatic && { metadata: { limitCarryOn: { at: deps.now(), cause: causeOf(row) } } }),
  };
}

/** An automatic start that never sent: a cancelled try is given back, and one that failed for a
 * passing reason tries again shortly if a try is left. A wait that changed meanwhile is left alone. */
function afterFailedStart({ row, lease }: Claimed, cancelled: boolean, deps: CarryOnDeps): void {
  if (!lease) return;
  const db = deps.db();
  const current = getWaitRow(db, lease.subChatId);
  if (current?.messageId !== row.messageId) return;
  const changes = cancelled
    ? { attempts: lease.attempts - 1 }
    : { armed: lease.attempts < MAX_AUTO_CARRY_ONS };
  // Another chat's limit may have moved the time later; the try is still this one's to settle.
  claimWaitRow(db, { ...lease, resumeAt: current.resumeAt }, changes);
}

/** Carries a tab on as a person would: Continue nudges a session that answered, Retry re-sends a
 * prompt never answered. A click (`automatic` false) hears about a failed start. */
export async function carryOn(
  subChatId: string,
  automatic: boolean,
  deps: CarryOnDeps,
): Promise<void> {
  const claimed = claim(subChatId, automatic, deps);
  if (!claimed) return;
  try {
    await sendRecovery(claimed, deps);
  } catch (error) {
    // A chat already running a turn is moving on, and that turn's end settles the wait.
    if (error instanceof ChatBusyError || error instanceof DuplicateMessageError) return;
    const cancelled = error instanceof CarryOnCancelled;
    afterFailedStart(claimed, cancelled, deps);
    if (cancelled) return;
    deps.report(error instanceof Error ? error : new Error(String(error)));
    deps.broadcast({ subChatId });
    if (!automatic) throw error;
  }
}
