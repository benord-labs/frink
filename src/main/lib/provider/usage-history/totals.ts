import { hash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { z } from 'zod';
import { usageRecordSchema, type UsageProvider, type UsageRecord } from './transcripts';

/** One transcript's usage as totals, small enough to keep and add up for every chat ever run. */

/** A quarter of an hour: every time zone's offset is a multiple of it, so one slot always falls in
 * a single local hour and day. */
export const SLOT_MS = 15 * 60_000;
const ID_LENGTH = 8;
const INDEX_BATCH = 500;

export const transcriptUsageSchema = z.object({
  provider: z.enum(['claude', 'codex']),
  /** Null when it is not a conversation of its own, e.g. a Codex subagent run: tokens still count. */
  conversation: z.string().nullable(),
  /** Tokens by model, then by slot. A slot of 0 still marks the conversation active then. */
  tokens: z.record(z.string(), z.record(z.string(), z.number())),
  tools: z.array(z.string()),
  /** Short hashes of the messages counted here, joined. Each message is counted in one transcript. */
  ids: z.string(),
  /** The newest message counted here: a later read may find it again with more output. */
  last: usageRecordSchema.nullable(),
  /** Transcripts that already counted messages this one repeats. */
  copiedFrom: z.array(z.string()),
});
export type TranscriptUsage = z.infer<typeof transcriptUsageSchema>;

/** Message id to the transcript that counts it. */
export type MessageOwners = Map<string, string>;

export function emptyUsage(provider: UsageProvider, conversation: string | null): TranscriptUsage {
  return { provider, conversation, tokens: {}, tools: [], ids: '', last: null, copiedFrom: [] };
}

export function messageIds(usage: TranscriptUsage): string[] {
  return Array.from({ length: usage.ids.length / ID_LENGTH }, (_, i) =>
    usage.ids.slice(i * ID_LENGTH, (i + 1) * ID_LENGTH),
  );
}

/** Pauses between batches so a long history never holds up the rest of the app. */
export async function indexOwners(
  transcripts: ReadonlyMap<string, TranscriptUsage>,
): Promise<MessageOwners> {
  const owners: MessageOwners = new Map();
  let indexed = 0;
  for (const [path, usage] of transcripts) {
    for (const id of messageIds(usage)) owners.set(id, path);
    if (++indexed % INDEX_BATCH === 0) await setImmediate();
  }
  return owners;
}

function addTokens(usage: TranscriptUsage, record: UsageRecord, tokens: number): void {
  const slots = (usage.tokens[record.model] ??= {});
  const slot = Math.floor(record.timestampMs / SLOT_MS);
  slots[slot] = (slots[slot] ?? 0) + tokens;
}

const tokensOf = (record: UsageRecord): number => record.inputTokens + record.outputTokens;

/** Marks when each record was active and counts those that can't repeat. Returns the rest, each
 * message at its fullest. */
function addUnrepeated(usage: TranscriptUsage, records: UsageRecord[]): Map<string, UsageRecord> {
  const messages = new Map<string, UsageRecord>();
  for (const record of records) {
    const key = record.dedupeKey;
    addTokens(usage, record, key === null ? tokensOf(record) : 0);
    if (key !== null && (messages.get(key)?.outputTokens ?? -1) < record.outputTokens) {
      messages.set(key, record);
    }
  }
  return messages;
}

/** Adds newly read records to `usage`, the totals of the transcript at `path`. Claude repeats a
 * message on every content block and in copied histories: it counts once, at its fullest. */
export function addRecords(
  usage: TranscriptUsage,
  records: UsageRecord[],
  path: string,
  owners: MessageOwners,
): void {
  const reopened = usage.last;
  if (reopened) addTokens(usage, reopened, -tokensOf(reopened));
  const messages = addUnrepeated(usage, reopened ? [reopened, ...records] : records);
  const added: string[] = [];
  const copiedFrom = new Set(usage.copiedFrom);
  for (const [key, record] of messages) {
    if (key !== reopened?.dedupeKey) {
      const id = hash('sha1', key, 'base64url').slice(0, ID_LENGTH);
      const owner = owners.get(id);
      if (owner !== undefined) {
        if (owner !== path) copiedFrom.add(owner);
        continue;
      }
      owners.set(id, path);
      added.push(id);
    }
    addTokens(usage, record, tokensOf(record));
    usage.last = record;
  }
  usage.ids += added.join('');
  usage.copiedFrom = [...copiedFrom];
  usage.tools = [...new Set([...usage.tools, ...records.flatMap((record) => record.tools)])];
}
