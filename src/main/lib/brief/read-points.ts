import { inArray } from 'drizzle-orm';
import log from 'electron-log';
import { getDatabase } from '../db';
import { getPreference, setPreference } from '../db/repos/composer-settings';
import {
  type NewestReply,
  newestReplies,
  proseFrom,
  transcriptHasMessage,
} from '../db/repos/sub-chat-messages';
import { subChats } from '../db/schema';
import { subChatActivity } from '../mobile/domain/chat';
import { captureContained } from '../sentry';

/** How far the person has read a tab: a message, and how much of its prose was there to see.
 * Background work adds to a finished message, so its id alone would hide what came later. */
export type ReadPoint = {
  messageId: string;
  seq: number;
  chars: number;
  /** Its turn had already failed, or ended without an answer, when it was read. */
  failed: boolean;
};
export type ReadPoints = Record<string, ReadPoint>;

const READ_POINTS_KEY = 'brief.readPoints';

/** What Frink's first start counted as read. Kept here too, because saving it can fail: the next
 * point that moves then saves it along. */
let firstPoints: ReadPoints | undefined;

/** Undefined before the first start has counted every open chat as read. */
const knownPoints = () => getPreference<ReadPoints>(getDatabase(), READ_POINTS_KEY) ?? firstPoints;

export const readPoints = (): ReadPoints => knownPoints() ?? {};

/** The point a tab is read up to once `newest`, its last message, has been seen. */
export function pointOf(subChatId: string, newest: Omit<NewestReply, 'text'>): ReadPoint {
  const { messageId, role, seq, chars } = newest;
  // The person's own message, last in a chat that has stopped, was never answered.
  const failed = role === 'assistant' ? newest.failed : subChatActivity(subChatId) === 'idle';
  return { messageId, seq, chars, failed };
}

/** Whether there is anything in a tab past `point`. A tab with no point was never read. */
export const isPast = (point: ReadPoint | undefined, newest: ReadPoint): boolean =>
  !point ||
  point.messageId !== newest.messageId ||
  point.seq !== newest.seq ||
  point.chars < newest.chars ||
  (newest.failed && !point.failed);

/** Read points only move forward, unless the chat was rolled back past the old one. */
function moves(subChatId: string, old: ReadPoint | undefined, next: ReadPoint): boolean {
  if (!old || next.seq > old.seq) return true;
  if (next.seq < old.seq) return !transcriptHasMessage(getDatabase(), subChatId, old.messageId);
  if (next.messageId !== old.messageId || next.chars > old.chars) return true;
  // A failure is marked last, so a point without the mark is the earlier one.
  return next.failed && !old.failed;
}

/** Marks tabs read up to these points, writing only when one moved. */
export function movePoints(next: ReadPoints): void {
  const points = readPoints();
  const moved = Object.entries(next).filter(([id, point]) => moves(id, points[id], point));
  if (moved.length > 0) savePoints({ ...points, ...Object.fromEntries(moved) });
}

const savePoints = (points: ReadPoints) => setPreference(getDatabase(), READ_POINTS_KEY, points);

/** The person has seen a tab up to `messageId`, or up to its end. A message not stored yet is
 * ignored: the next report carries its saved id. */
export function noteSeen(subChatId: string, messageId?: string): void {
  // Losing a read point must not make an answer that was sent look unsent.
  try {
    const point = seenPoint(subChatId, messageId);
    if (point) movePoints({ [subChatId]: point });
  } catch (err) {
    log.warn('[Brief] Could not save how far a chat was read:', err);
    captureContained(err, { surface: 'brief-read-points' });
  }
}

function seenPoint(subChatId: string, messageId?: string): ReadPoint | null {
  const db = getDatabase();
  const points = knownPoints();
  // The first start will count this chat as read too.
  if (!points) return null;
  const later = proseFrom(db, subChatId, points[subChatId]?.seq ?? 0);
  const rows = later.length > 0 ? later : proseFrom(db, subChatId, 0, 1);
  const seen = messageId ? rows.find((row) => row.messageId === messageId) : rows.at(-1);
  return seen ? pointOf(subChatId, seen) : null;
}

/** Forgets deleted tabs, but not archived ones: unarchiving a chat does not make it news. The first
 * time, every open chat counts as read, so nobody starts with a recap of their history. */
export function startReadPoints(openTabIds: string[]): void {
  const db = getDatabase();
  const known = getPreference<ReadPoints>(db, READ_POINTS_KEY);
  if (!known) {
    const newest = [...newestReplies(db, openTabIds)];
    firstPoints = Object.fromEntries(newest.map(([id, reply]) => [id, pointOf(id, reply)]));
    return savePoints(firstPoints);
  }
  const ids = Object.keys(known);
  const kept = db
    .select({ id: subChats.id })
    .from(subChats)
    .where(inArray(subChats.id, ids))
    .all()
    .map(({ id }) => [id, known[id]] as const);
  if (kept.length < ids.length) savePoints(Object.fromEntries(kept));
}
