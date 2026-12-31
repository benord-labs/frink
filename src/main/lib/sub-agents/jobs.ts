import { setTimeout as sleep } from 'node:timers/promises';
import log from 'electron-log';
import { isFromOwner } from '../bot/home/consent';
import { clip } from '../brief/asks';
import { getDatabase } from '../db';
import { findNewestInTranscript, proseFrom } from '../db/repos/sub-chat-messages';
import {
  forgetWakes,
  getSubAgent,
  listSubAgentsOfTabs,
  type SubAgentPatch,
  type SubAgentRow,
  updateSubAgent,
} from '../db/repos/sub-agents';
import { captureContained } from '../sentry';
import type { MessageSendPayload } from '../socket/client';
import { subAgentChanged } from './changes';
import { SUB_AGENT_TIMING, subAgentHost } from './host';
import { subAgentOf } from './lookup';
import { NO_ANSWER, TOO_LONG } from './problems';
import { isUntold, wakeParent } from './wake';

const PROBLEM_CHARS = 600;
/** Enough to reach the message that started the turn, past the reply it may already have. */
const ROWS_BACK = 5;
const IDLE_LOOKS = 2;

/** What a row says while a new job runs. */
export const newJob = (startedAt: number) => ({
  state: 'working' as const,
  startedAt,
  endedAt: null,
  problem: null,
  toldAt: null,
  picturesShown: false,
});

export function reportTrouble<Thrown>(error: Thrown, stage: string): void {
  log.warn(`[sub-agents] ${stage} failed`, error);
  captureContained(error, { surface: 'sub-agents', stage });
}

/** Tabs whose job is being sent now. One that was stopped meanwhile must not go on. */
const sending = new Set<string>();

/** Stopped, or gone with its parent, before its message was sent. */
export class JobGone extends Error {}

export async function sendJob(row: SubAgentRow, payload: MessageSendPayload): Promise<void> {
  sending.add(row.subChatId);
  try {
    await subAgentHost.send(payload, async () => {
      if (getSubAgent(getDatabase(), row.id)?.state !== 'working') throw new JobGone();
    });
  } finally {
    sending.delete(row.subChatId);
  }
}

/** Writes an end over a job that still works; false when something else ended it first. */
function endJob(row: SubAgentRow, end: SubAgentPatch): boolean {
  const patch = { ...end, endedAt: subAgentHost.now() };
  const ended = updateSubAgent(getDatabase(), row.id, patch, 'working');
  if (ended) subAgentChanged(ended);
  return ended !== undefined;
}

/** How its turn went, read as it ends: the error is kept for a minute only. */
function endOf({ subChatId, fromSeq }: SubAgentRow): SubAgentPatch {
  const said = proseFrom(getDatabase(), subChatId, fromSeq);
  // Only what follows the newest message to it: an earlier reply says nothing of this turn.
  const asked = said.findLastIndex(({ role }) => role === 'user');
  const reply = said.slice(asked + 1).findLast(({ role }) => role === 'assistant');
  const error = subAgentHost.turnError(subChatId);
  if (reply && !reply.failed && !error) return { state: 'done' };
  return { state: 'failed', problem: clip(error ?? NO_ANSWER, PROBLEM_CHARS) };
}

/** Stops a turn that ran too long. One that only waits for work it left running has answered. */
async function endOverdue(row: SubAgentRow): Promise<void> {
  const hasAnswered = subAgentHost.activityOf(row.subChatId) === 'background';
  const end = hasAnswered ? endOf(row) : { state: 'failed' as const, problem: TOO_LONG };
  if (!endJob(row, end)) return;
  await subAgentHost.stopTurns([row.subChatId]);
  wakeParent(row.id);
}

/** The row while it is still on that turn: a stop, an archive and a newer turn each take it over.
 * Quitting ends every turn the ordinary way, and the next launch says that it was cut off. */
function stillOn({ id, startedAt }: SubAgentRow): SubAgentRow | null {
  if (subAgentHost.isQuitting()) return null;
  const row = getSubAgent(getDatabase(), id);
  return row?.state === 'working' && row.startedAt === startedAt ? row : null;
}

/** Follows one turn to its end. */
async function followTurn(turn: SubAgentRow): Promise<void> {
  const until = turn.startedAt + SUB_AGENT_TIMING.turnMs;
  for (let idle = 0; idle < IDLE_LOOKS;) {
    await sleep(SUB_AGENT_TIMING.pollMs, undefined, { ref: false });
    if (!stillOn(turn)) return;
    idle = subAgentHost.activityOf(turn.subChatId) === 'idle' ? idle + 1 : 0;
    if (idle === 0 && subAgentHost.now() >= until) return endOverdue(turn);
  }
  if (endJob(turn, endOf(turn))) wakeParent(turn.id);
}

function didOwnerWriteLast(subChatId: string): boolean {
  const isUser = (message: { role: string }) => message.role === 'user';
  const newest = findNewestInTranscript(getDatabase(), subChatId, (each) =>
    isUser(each) ? each : undefined,
  );
  return newest !== undefined && newest !== null && isFromOwner(newest);
}

/** Takes the turn that just started as the sub-agent's current job, whoever sent it. */
function beginTurn(row: SubAgentRow): void {
  const db = getDatabase();
  const newest = proseFrom(db, row.subChatId, 0, ROWS_BACK);
  const asked = newest.findLast(({ role }) => role === 'user')?.seq ?? row.fromSeq;
  // The owner may write before the parent heard of the last job, which then is still to be told.
  const isHandedOver = sending.has(row.subChatId) || row.toldAt !== null;
  const fromSeq = isHandedOver ? asked : row.fromSeq;
  // Never the same time twice: it tells this turn from the one before.
  const startedAt = Math.max(subAgentHost.now(), row.startedAt + 1);
  // An owner who opens the chat of a draft can have it sent from there, once they see the words.
  const isTheirs = row.sending === 'draft' && didOwnerWriteLast(row.subChatId);
  const working = updateSubAgent(db, row.id, {
    ...newJob(startedAt),
    fromSeq,
    ...(isTheirs && { sending: 'show' }),
  });
  if (!working) return;
  subAgentChanged(working);
  void followTurn(working).catch((error) => reportTrouble(error, 'following a turn'));
}

/** The owner wrote in this tab, so what it started may wake it again. */
function noteOwner(subChatId: string): void {
  const db = getDatabase();
  if (!listSubAgentsOfTabs(db, [subChatId]).some(({ wakes }) => wakes > 0)) return;
  if (didOwnerWriteLast(subChatId)) forgetWakes(db, subChatId);
}

/** After every message that started a turn, whoever sent it: follows the turn of a sub-agent, and
 * lets a parent the owner wrote to be woken again. Never throws, as the message was sent. */
export function onTurnSent(subChatId: string): void {
  try {
    const row = subAgentOf(subChatId);
    if (sending.has(subChatId) && row?.state !== 'working') {
      void subAgentHost.stopTurns([subChatId]);
    } else if (row) beginTurn(row);
    else noteOwner(subChatId);
  } catch (error) {
    reportTrouble(error, 'taking up a turn');
  }
}

/** The owner wrote into the reply this tab is writing, which starts no turn. Never throws, as the
 * words were delivered. */
export function onTurnSteered(subChatId: string): void {
  try {
    forgetWakes(getDatabase(), subChatId);
  } catch (error) {
    reportTrouble(error, 'noting a steer');
  }
}

/** Marks a job stopped, which wakes nobody; false when it was over already. */
export const markStopped = (row: SubAgentRow): boolean => endJob(row, { state: 'stopped' });

/** The owner stopped these tabs, so what they started stops too, and wakes nobody. */
export async function stopSubAgentsOf(parentSubChatIds: string[]): Promise<void> {
  const db = getDatabase();
  const started = listSubAgentsOfTabs(db, parentSubChatIds);
  for (const row of started.filter(isUntold)) {
    updateSubAgent(db, row.id, { toldAt: subAgentHost.now() });
  }
  const stopped = started.filter(markStopped);
  if (stopped.length > 0) await subAgentHost.stopTurns(stopped.map((row) => row.subChatId));
}
