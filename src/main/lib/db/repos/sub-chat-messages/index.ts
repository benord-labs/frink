import { and, asc, desc, eq, exists, gte, inArray, lt, max, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { getDatabase } from '../../index';
import { subChatMessages, subChats } from '../../schema';
import { reportCorruptTranscript } from '../../transcript-corruption';
import type { Message } from '../sub-chats';

type Db = ReturnType<typeof getDatabase>;

/** A transcript as stored: `rows[seq]` is message `seq`'s JSON, the baseline `writeTranscript` diffs. */
type StoredTranscript = { rows: string[]; messages: Message[] };

/** A row that fails to parse is skipped and reported, so one bad message never hides the rest. */
function parseRows(subChatId: string, rows: string[]): Message[] {
  const messages: Message[] = [];
  for (const row of rows) {
    try {
      messages.push(JSON.parse(row) as Message);
    } catch (err) {
      reportCorruptTranscript(subChatId, row, err instanceof Error ? err : new Error(String(err)));
    }
  }
  return messages;
}

/** Equal JSON spelled differently (`1e21`) is unchanged, so untouched rows stay byte-identical. */
function sameMessage(json: string, stored: string | undefined): boolean {
  if (json === stored) return true;
  if (stored === undefined) return false;
  try {
    return JSON.stringify(JSON.parse(stored)) === json;
  } catch {
    return false;
  }
}

export function readTranscript(db: Db, subChatId: string): StoredTranscript {
  const rows = db
    .select({ message: subChatMessages.message })
    .from(subChatMessages)
    .where(eq(subChatMessages.subChatId, subChatId))
    .orderBy(asc(subChatMessages.seq))
    .all()
    .map((row) => row.message);
  return { rows, messages: parseRows(subChatId, rows) };
}

/** The newest `limit` messages (those before `beforeId`, when given), oldest first, or null when a
 * row it read is corrupt so the caller falls back to the whole transcript. */
export function readTranscriptTail(db: Db, subChatId: string, limit: number, beforeId?: string) {
  const { message, seq } = subChatMessages;
  const ofSubChat = eq(subChatMessages.subChatId, subChatId);
  const hasId = sql`json_valid(${message}) AND json_extract(${message}, '$.id') = ${beforeId}`;
  const before =
    beforeId === undefined
      ? undefined
      : db
          .select({ seq })
          .from(subChatMessages)
          .where(and(ofSubChat, hasId))
          .orderBy(desc(seq))
          .limit(1)
          .get();
  if (beforeId !== undefined && !before) return { messages: [], hasMore: false };
  const rows = db
    .select({ message })
    .from(subChatMessages)
    .where(and(ofSubChat, before && lt(seq, before.seq)))
    .orderBy(desc(seq))
    .limit(limit + 1)
    .all()
    .map((row) => row.message)
    .reverse();
  const messages = parseRows(subChatId, rows);
  if (messages.length < rows.length) return null;
  return { messages: messages.slice(-limit), hasMore: messages.length > limit };
}

/**
 * Writes `next` over the rows `prev` was read as, touching only messages whose JSON changed, and
 * bumps `sub_chats.updated_at` (the renderer's durability floor) only when something did.
 */
export function writeTranscript(
  db: Db,
  subChatId: string,
  prev: readonly string[],
  next: readonly Message[],
): boolean {
  let changed = false;
  next.forEach((message, seq) => {
    const json = JSON.stringify(message);
    if (sameMessage(json, prev[seq])) return;
    changed = true;
    db.insert(subChatMessages)
      .values({ subChatId, seq, message: json })
      .onConflictDoUpdate({
        target: [subChatMessages.subChatId, subChatMessages.seq],
        set: { message: json },
      })
      .run();
  });
  if (prev.length > next.length) {
    changed = true;
    db.delete(subChatMessages)
      .where(and(eq(subChatMessages.subChatId, subChatId), gte(subChatMessages.seq, next.length)))
      .run();
  }
  if (changed) touchSubChat(db, subChatId);
  return changed;
}

export function touchSubChat(db: Db, subChatId: string): void {
  db.update(subChats).set({ updatedAt: new Date() }).where(eq(subChats.id, subChatId)).run();
}

/** The one way outside the sub-chat repo to read transcripts, so their storage can change behind it. */
export function readTranscripts(db: Db, subChatIds: string[]): Map<string, Message[]> {
  if (subChatIds.length === 0) return new Map();
  // One query; the LEFT JOIN keeps an existing sub-chat with no messages (a null row).
  const rows = db
    .select({ id: subChats.id, message: subChatMessages.message })
    .from(subChats)
    .leftJoin(subChatMessages, eq(subChatMessages.subChatId, subChats.id))
    .where(inArray(subChats.id, subChatIds))
    .orderBy(asc(subChats.id), asc(subChatMessages.seq))
    .all();
  const rowsById = new Map<string, string[]>();
  for (const { id, message } of rows) {
    const stored = rowsById.get(id) ?? [];
    if (message !== null) stored.push(message);
    rowsById.set(id, stored);
  }
  return new Map([...rowsById].map(([id, stored]) => [id, parseRows(id, stored)]));
}

/** How many user messages a sub-chat holds, reading from its oldest and stopping at `limit`. */
export function countUserMessages(db: Db, subChatId: string, limit: number): number {
  const { message, seq } = subChatMessages;
  return db
    .select({ seq })
    .from(subChatMessages)
    .where(
      and(
        eq(subChatMessages.subChatId, subChatId),
        sql`json_valid(${message}) AND json_extract(${message}, '$.role') = 'user'`,
      ),
    )
    .orderBy(asc(seq))
    .limit(limit)
    .all().length;
}

/** How much prose a message holds, in SQLite's characters. */
const proseChars = (message: typeof subChatMessages.message) => sql<number>`coalesce((
  SELECT sum(length(json_extract(part.value, '$.text'))) FROM json_each(${message}, '$.parts') part
  WHERE json_extract(part.value, '$.type') = 'text'), 0)`;

/** Whether a message's turn ended in an error, or Frink itself cut it off. */
const turnFailed = (message: typeof subChatMessages.message) =>
  sql`(coalesce(json_extract(${message}, '$.metadata.resultSubtype'), '') LIKE 'error%'
    OR json_extract(${message}, '$.metadata.interruptedBy') IS NOT NULL)`.mapWith(Boolean);

export type NewestReply = {
  messageId: string;
  role: string;
  text: string;
  seq: number;
  chars: number;
  /** Its turn ended in an error, or Frink itself cut it off. */
  failed: boolean;
};

/** Each sub-chat's newest message and the last prose in it, read in SQL because the whole message
 * can hold megabytes. A sub-chat with no messages, or a corrupt newest one, is absent. */
export function newestReplies(db: Db, subChatIds: string[]): Map<string, NewestReply> {
  const { subChatId, seq, message } = subChatMessages;
  const newest = alias(subChatMessages, 'newest');
  const newestSeq = db
    .select({ seq: max(newest.seq) })
    .from(newest)
    .where(eq(newest.subChatId, subChats.id));
  const rows = db
    .select({
      id: subChats.id,
      messageId: sql<string>`json_extract(${message}, '$.id')`,
      role: sql<string>`json_extract(${message}, '$.role')`,
      text: sql<string>`coalesce((
        SELECT json_extract(part.value, '$.text') FROM json_each(${message}, '$.parts') part
        WHERE json_extract(part.value, '$.type') = 'text'
          AND trim(json_extract(part.value, '$.text')) <> ''
        ORDER BY part.key DESC LIMIT 1), '')`,
      seq,
      chars: proseChars(message),
      failed: turnFailed(message),
    })
    // Driven from sub_chats, so SQLite seeks to each newest row instead of reading every message.
    .from(subChats)
    .innerJoin(subChatMessages, and(eq(subChatId, subChats.id), eq(seq, newestSeq)))
    .where(and(inArray(subChats.id, subChatIds), sql`json_valid(${message})`))
    .all();
  return new Map(rows.map(({ id, ...reply }) => [id, reply]));
}

export type ProseRow = Omit<NewestReply, 'text'> & { texts: string[] };

/** The prose of the newest `limit` messages at or after `fromSeq`, oldest first, read in SQL
 * because the whole message can hold megabytes. Corrupt messages are left out. */
export function proseFrom(db: Db, subChatId: string, fromSeq: number, limit = 40): ProseRow[] {
  const { seq, message } = subChatMessages;
  return db
    .select({
      seq,
      messageId: sql<string>`json_extract(${message}, '$.id')`,
      role: sql<string>`json_extract(${message}, '$.role')`,
      texts: sql<string>`(SELECT json_group_array(text) FROM (
        SELECT json_extract(part.value, '$.text') AS text FROM json_each(${message}, '$.parts') part
        WHERE json_extract(part.value, '$.type') = 'text' ORDER BY part.key))`,
      chars: proseChars(message),
      failed: turnFailed(message),
    })
    .from(subChatMessages)
    .where(
      and(eq(subChatMessages.subChatId, subChatId), gte(seq, fromSeq), sql`json_valid(${message})`),
    )
    .orderBy(desc(seq))
    .limit(limit)
    .all()
    .reverse()
    .map(({ texts, ...row }) => {
      // SAFETY: SQLite built this array from the text of text parts alone.
      return { ...row, texts: JSON.parse(texts) as string[] };
    });
}

type FoundMessage = { message: Message; at: number | null };

/** The messages before the newest prompt that say the most of `words`, newest first among equals.
 * Searched in SQL, as one can hold megabytes of tool output. `at` is when its turn began. */
export function searchTranscript(
  db: Db,
  subChatId: string,
  words: readonly string[],
  limit: number,
): FoundMessage[] {
  const { message, seq } = subChatMessages;
  const ofSubChat = eq(subChatMessages.subChatId, subChatId);
  const json = (path: string) =>
    sql`CASE WHEN json_valid(${message}) THEN json_extract(${message}, ${path}) END`;
  const newestPrompt = db
    .select({ seq })
    .from(subChatMessages)
    .where(and(ofSubChat, sql`${json('$.role')} = 'user'`))
    .orderBy(desc(seq))
    .limit(1)
    .get();
  if (!newestPrompt || words.length === 0) return [];
  // LIKE knows the two cases of A to Z only.
  const has = (column: SQL, each: string) => {
    const forms = new Set([
      each,
      each.toUpperCase(),
      (each[0]?.toUpperCase() ?? '') + each.slice(1),
    ]);
    const likes = [...forms].map((form) => sql`${column} LIKE ${`%${form}%`}`);
    return sql`(${sql.join(likes, sql` OR `)})`;
  };
  const inRow = words.map((each) => has(sql`${message}`, each));
  const score = words.map((each) => has(sql`coalesce(said, '')`, each));
  const found = db.all<{ seq: number }>(sql`
    WITH found AS MATERIALIZED (
      SELECT ${seq} AS seq, CASE WHEN json_valid(${message}) THEN (
        SELECT group_concat(coalesce(
          json_extract(part.value, '$.text'), json_extract(part.value, '$.input.text')), char(10))
        FROM json_each(${message}, '$.parts') part
        WHERE json_extract(part.value, '$.type') IN ('text', 'tool-Steer')) END AS said
      FROM ${subChatMessages}
      WHERE ${ofSubChat} AND ${seq} < ${newestPrompt.seq} AND (${sql.join(inRow, sql` OR `)})
    )
    SELECT seq, ${sql.join(score, sql` + `)} AS score FROM found
    WHERE score > 0 ORDER BY score DESC, seq DESC LIMIT ${limit}`);
  return found.flatMap((row) => {
    const stored = db
      .select({ message })
      .from(subChatMessages)
      .where(and(ofSubChat, eq(seq, row.seq)))
      .all();
    const dated = db
      .select({ at: sql<number>`${json('$.metadata.startedAt')}` })
      .from(subChatMessages)
      .where(and(ofSubChat, gte(seq, row.seq), sql`${json('$.metadata.startedAt')} IS NOT NULL`))
      .orderBy(asc(seq))
      .limit(1)
      .get();
    return parseRows(
      subChatId,
      stored.map((each) => each.message),
    ).map((parsed) => ({ message: parsed, at: dated?.at ?? null }));
  });
}

/** Small, because one row can hold megabytes and a page is read whole. */
const NEWEST_PAGE_ROWS = 8;

/** The first defined `decide` result reading newest-first, parsing one row at a time, so a decision
 * near the end of a long transcript never reads the rest. */
export function findNewestInTranscript<T>(
  db: Db,
  subChatId: string,
  decide: (message: Message) => T | undefined,
): T | undefined {
  const { seq, message } = subChatMessages;
  let before: number | undefined;
  for (;;) {
    const page = db
      .select({ seq, message })
      .from(subChatMessages)
      .where(
        and(
          eq(subChatMessages.subChatId, subChatId),
          before === undefined ? undefined : lt(seq, before),
        ),
      )
      .orderBy(desc(seq))
      .limit(NEWEST_PAGE_ROWS)
      .all();
    for (const row of page) {
      for (const parsed of parseRows(subChatId, [row.message])) {
        const decided = decide(parsed);
        if (decided !== undefined) return decided;
      }
    }
    if (page.length < NEWEST_PAGE_ROWS) return undefined;
    before = page[page.length - 1]?.seq;
  }
}

// JSON functions throw on malformed JSON, so a corrupt row is skipped; only string ids match.
const storedId = sql`CASE WHEN NOT json_valid(${subChatMessages.message}) THEN NULL
    WHEN json_type(${subChatMessages.message}, '$.id') = 'text'
    THEN json_extract(${subChatMessages.message}, '$.id') END`;

/** One message by its id, or null when the sub-chat has none. */
export function readTranscriptMessage(
  db: Db,
  subChatId: string,
  messageId: string,
): Message | null {
  const row = db
    .select({ message: subChatMessages.message })
    .from(subChatMessages)
    .where(and(eq(subChatMessages.subChatId, subChatId), sql`${storedId} = ${messageId}`))
    .get();
  return (row && parseRows(subChatId, [row.message])[0]) ?? null;
}

/** Null when the sub-chat does not exist; true when it exists and no `messageId` is asked for.
 * Matches the id in SQL, so the transcript is never parsed in JS. */
export function transcriptHasMessage(
  db: Db,
  subChatId: string,
  messageId: string | undefined,
): boolean | null {
  if (
    messageId &&
    db
      .select({ one: sql`1` })
      .from(subChatMessages)
      .where(and(eq(subChatMessages.subChatId, subChatId), sql`${storedId} = ${messageId}`))
      .get()
  )
    return true;
  const row = db.select({ id: subChats.id }).from(subChats).where(eq(subChats.id, subChatId)).get();
  return row ? !messageId : null;
}

/** The task of the newest dispatch-stamped user row whose very next row is an assistant reply. A
 * prompt nothing answered, or one a later turn's prompt and reply followed, is skipped. */
export function latestAnsweredDispatchTaskId(db: Db, subChatId: string): string | null {
  return latestAnsweredDispatchTaskIds(db, [subChatId]).get(subChatId) ?? null;
}

/** {@link latestAnsweredDispatchTaskId} for many sub-chats in one query; unanswered ones are absent. */
export function latestAnsweredDispatchTaskIds(
  db: Db,
  subChatIds: readonly string[],
): Map<string, string> {
  const reply = alias(subChatMessages, 'reply');
  const answered = exists(
    db
      .select({ one: sql`1` })
      .from(reply)
      .where(
        and(
          eq(reply.subChatId, subChatMessages.subChatId),
          eq(reply.seq, sql`${subChatMessages.seq} + 1`),
          sql`json_extract(${reply.message}, '$.role') = 'assistant'`,
        ),
      ),
  );
  return latestDispatchTaskIds(db, subChatIds, answered);
}

/** The task of each sub-chat's newest dispatch-stamped prompt (answered or not, unless `where`
 * narrows it), in one query. */
export function latestDispatchTaskIds(
  db: Db,
  subChatIds: readonly string[],
  where?: SQL,
): Map<string, string> {
  const taskId = sql<string>`json_extract(${subChatMessages.message}, '$.metadata.dispatchTaskId')`;
  const rows = db
    // SQLite takes a bare column's value from the row max() picked: each sub-chat's newest match.
    .select({ subChatId: subChatMessages.subChatId, taskId, seq: sql`max(${subChatMessages.seq})` })
    .from(subChatMessages)
    .where(
      and(
        inArray(subChatMessages.subChatId, [...subChatIds]),
        // Cheap substring prefilter so json_extract only parses candidate rows.
        sql`instr(${subChatMessages.message}, '"dispatchTaskId"') > 0`,
        sql`${taskId} IS NOT NULL`,
        where,
      ),
    )
    .groupBy(subChatMessages.subChatId)
    .all();
  return new Map(rows.map((row) => [row.subChatId, row.taskId]));
}

/** SQL that holds while the sub-chat exists and its transcript still equals `messages`. */
export function transcriptUnchanged(db: Db, subChatId: string, messages: unknown[]): SQL {
  const { message, seq } = subChatMessages;
  const stored = sql`(SELECT group_concat(${message}, ',' ORDER BY ${seq}) FROM ${subChatMessages} WHERE ${subChatMessages.subChatId} = ${subChatId})`;
  return sql`${exists(
    db
      .select({ one: sql`1` })
      .from(subChats)
      .where(eq(subChats.id, subChatId)),
  )} AND json('[' || coalesce(${stored}, '') || ']') IS json(${JSON.stringify(messages)})`;
}

/** Copies a transcript onto another existing sub-chat (fork). Must run in the caller's transaction. */
export function copyTranscript(db: Db, fromSubChatId: string, toSubChatId: string): void {
  db.insert(subChatMessages)
    .select(
      db
        .select({
          subChatId: sql<string>`${toSubChatId}`.as('sub_chat_id'),
          seq: subChatMessages.seq,
          message: subChatMessages.message,
        })
        .from(subChatMessages)
        .where(eq(subChatMessages.subChatId, fromSubChatId)),
    )
    .run();
}
